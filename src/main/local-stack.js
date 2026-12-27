const fs = require('node:fs')
const path = require('node:path')
const {spawn} = require('node:child_process')
const {randomBytes,X509Certificate} = require('node:crypto')
const {setTimeout:wait} = require('node:timers/promises')
const {CoreClient} = require('./core-client')
const {bundledWorker} = require('./worker-command')

function config(input={},env=process.env) {
  const mode = input.mode ?? env.BLASTO_WORKER_MODE ?? 'host'
  const worker = input.worker ?? true
  const tls = input.tls ?? (env.BLASTO_LOCAL_TLS === 'true')
  if (!['host','docker'].includes(mode) || typeof worker !== 'boolean' || typeof tls !== 'boolean') throw Error('invalid')
  const port = Number(env.BLASTO_PORT || 8765)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('invalid')
  return {port,mode,tls,worker:worker && env.BLASTO_ENABLE_LOCAL_WORKER !== 'false',
    core:tls?'https://core.localhost':'http://localhost:'+port}
}

const aiKeys = ['ANTHROPIC','OPENAI','XAI','GEMINI','GOOGLE','OPENROUTER','MISTRAL',
  'TOGETHER','FIREWORKS','AZURE_OPENAI','GROQ','DEEPSEEK'].map(k=>k+'_API_KEY').concat('AWS_BEARER_TOKEN_BEDROCK')

function keys(env) {
  return Object.fromEntries(aiKeys.filter(k=>env[k] !== undefined).map(k=>[k,env[k]]))
}

// Where Windows and its programs are. Coding tools look for their shell and other tools there.
const WINDOWS_ENV = /^(SYSTEMDRIVE|WINDIR|COMSPEC|PATHEXT|OS|USERNAME|ALLUSERSPROFILE|PROGRAMDATA|(COMMON)?PROGRAMFILES(\(X86\))?|(COMMON)?PROGRAMW6432|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|CLAUDE_CODE_GIT_BASH_PATH)$/i

function systemEnv(env) {
  return Object.fromEntries(Object.entries(env).filter(([k])=>
    WINDOWS_ENV.test(k) || /^(PATH|HOME|USER|USERPROFILE|APPDATA|LOCALAPPDATA|SYSTEMROOT|TEMP|TMP|TMPDIR|XDG_CONFIG_HOME|XDG_RUNTIME_DIR|DBUS_SESSION_BUS_ADDRESS|DOCKER_CONFIG)$/i.test(k)))
}

function run(file,args,cwd,input='',env=process.env) {
  return new Promise((resolve,reject)=>{
    const child = spawn(file,args,{cwd,env,stdio:['pipe','ignore','ignore'],windowsHide:true,timeout:600000})
    child.on('error',reject)
    child.stdin.on('error',()=>{})
    child.stdin.end(input)
    child.on('close',code=>code===0 ? resolve() : reject(Error('stackFailed')))
  })
}

const compose = ['compose','-p','blasto-local','-f','compose.json']
const workerCommand = port=>['worker','--control-plane','http://127.0.0.1:'+port,'--node-id','local','--execute']

const hostCommand = (port,resources)=>[...bundledWorker(resources) || ['blasto-node'],...workerCommand(port)]

// Older Core images and host CLIs need the same token as the current worker.
const nodeTokens = token=>({BLASTO_NODE_TOKEN:token,FOREMAN_NODE_TOKEN:token})

function manifest({tls,core,worker,port}) {
  const image = name=>'blastoinc/'+name+':${BLASTO_TAG:-latest}'
  const pass = names=>Object.fromEntries(names.map(k=>[k,'${'+k+':-}']))
  const secretKey = '${CORE_SECRET_KEY:?Missing local secret}'
  const apiToken = '${CORE_API_TOKEN:-${FOREMAN_API_TOKEN:-}}'
  const tokens = nodeTokens('${BLASTO_NODE_TOKEN:-}')
  const common = {BLASTO_LOCAL_MODE:'true',ADMIN_PUBLIC_URL:'${ADMIN_PUBLIC_URL:-https://admin.blasto.dev}'}
  const domain = tls?'core.localhost':'localhost'
  const services = {
    core:{image:image('core'),ports:['127.0.0.1:'+port+':8765'],environment:{
      ...common,BLASTO_PUBLIC_URL:core,BLASTO_ENABLE_LOCAL_WORKER:String(worker),
      CORE_SECRET_KEY:secretKey,FOREMAN_SECRET_KEY:secretKey,
      CORE_API_TOKEN:apiToken,FOREMAN_API_TOKEN:apiToken,...tokens,
      LICENSE_OFFLINE_GRACE_HOURS:'${LICENSE_OFFLINE_GRACE_HOURS:-72}',
      ...pass(['BLASTO_LICENSE_KEY','LICENSE_ED25519_PUBLIC_KEY','LICENSE_TENANT_ID'])
    }},
    worker:{image:image('core-worker'),profiles:['worker'],network_mode:'service:core',depends_on:['core'],
      command:workerCommand(8765),environment:{BLASTO_LOCAL_MODE:'true',...tokens,...pass(aiKeys)}},
    caddy:{image:'caddy:2',profiles:['local-https','public'],ports:['127.0.0.1:80:80','127.0.0.1:443:443'],
      environment:{BLASTO_DOMAIN:domain,TLS_POLICY:'local'},volumes:['./Caddyfile:/etc/caddy/Caddyfile:ro']},
    postgres:{image:'postgres:17',profiles:['postgres'],environment:pass(['POSTGRES_PASSWORD'])},
    minio:{image:'minio/minio',profiles:['minio'],command:'server /data',environment:pass(['MINIO_ROOT_PASSWORD'])}
  }
  const apps = ['admin','bots','pulse','command-center','vibe']
  apps.forEach((name,i)=>{
    services[name] = {image:image(name),depends_on:['core'],ports:['127.0.0.1:'+(8081+i)+':8080'],
      environment:{...common,PORT:'8080',CORE_URL:'http://core:8765',CORE_PUBLIC_URL:core,BLASTO_DOMAIN:domain}}
  })
  const volumes = {}
  for (const [name,service] of Object.entries(services)) {
    const postgres = name==='postgres'
    if (!postgres && name!=='minio') service.restart = 'unless-stopped'
    volumes[name+'-data'] = {}
    service.volumes = [...(service.volumes || []),name+'-data:'+(postgres?'/var/lib/postgresql/data':'/data')]
  }
  return {services,volumes}
}

function caddyfile() {
  return 'https://core.localhost {\n  tls internal\n  reverse_proxy /api/* core:8765\n  reverse_proxy command-center:8080\n}\n'
}

async function trust(dir,confirm) {
  const file = path.join(dir,'candidate.crt')
  await run('docker',[...compose,'--profile','local-https','cp',
    'caddy:/data/caddy/pki/authorities/local/root.crt',file],dir)
  const cert = new X509Certificate(fs.readFileSync(file))
  if (!cert.ca || !cert.verify(cert.publicKey) || !await confirm(cert.fingerprint256)) throw Error('invalid')
  fs.writeFileSync(file,cert.toString())
  if (process.platform === 'darwin') {
    await run('security',['add-trusted-cert','-r','trustRoot','-k',path.join(require('node:os').homedir(),'Library/Keychains/login.keychain-db'),file],dir)
  } else if (process.platform === 'win32') {
    await run('certutil',['-user','-addstore','Root',file],dir)
  } else {
    await run('pkexec',['/usr/bin/install','-m','644',file,'/usr/local/share/ca-certificates/blasto-local.crt'],dir)
    await run('pkexec',['/usr/sbin/update-ca-certificates'],dir)
  }
  fs.renameSync(file,path.join(dir,'root.crt'))
}

// Use the stack CA only for this origin. Keep normal hostname verification.
function localRequest(dir,url,options) {
  if (new URL(url).origin !== 'https://core.localhost' || !fs.existsSync(path.join(dir,'root.crt'))) return fetch(url,options)
  return new Promise((resolve,reject)=>{
    const {method,headers,signal,body} = options
    const req = require('node:https').request(url,{method,headers,signal,family:4,
      lookup:(_host,_opts,cb)=>cb(null,'127.0.0.1',4),ca:fs.readFileSync(path.join(dir,'root.crt'))},res=>{
      resolve({ok:res.statusCode>=200 && res.statusCode<300,status:res.statusCode,
        headers:{get:name=>res.headers[name.toLowerCase()],getSetCookie:()=>[].concat(res.headers['set-cookie']||[])},
        json:async()=>JSON.parse(await require('node:stream/consumers').text(res))})
    })
    req.on('error',reject)
    req.end(body)
  })
}

const secret = ()=>randomBytes(32).toString('hex')

function stackSettings(previous) {
  const eol = previous.includes('\r\n') ? '\r\n' : '\n'
  const lines = previous.split(/\r?\n/)
  if (lines.at(-1)==='') lines.pop()

  // Keep credentials in place for later .env references. Name priority wins over file order.
  function migrate(names) {
    const values = new Map()
    let first
    lines.forEach((line,i)=>{
      const name = names.find(k=>line?.startsWith(k+'='))
      if (!name) return
      first ??= i
      values.set(name,line.slice(name.length+1))
      lines[i] = null
    })
    const source = names.find(name=>values.has(name))
    let value = values.get(source) ?? secret()
    if (names[0]==='BLASTO_NODE_TOKEN' && /^[a-f0-9]{64}$/.test(value)) value = 'local.'+value
    lines[first ?? lines.length] = names[0]+'='+value
    return value
  }

  const key = migrate(['CORE_SECRET_KEY','FOREMAN_SECRET_KEY','BLASTO_SECRET'])
  const token = migrate(['BLASTO_NODE_TOKEN','FOREMAN_NODE_TOKEN'])
  if (!/^local\.[a-f0-9]{64}$/.test(token) || !/^[a-f0-9]{64}$/.test(key)) throw Error('stackFailed')

  const settings = lines.filter(line=>line!==null)
  for (const name of ['POSTGRES_PASSWORD','MINIO_ROOT_PASSWORD']) {
    if (!settings.some(line=>line.startsWith(name+'='))) settings.push(name+'='+secret())
  }
  return {contents:settings.join(eol)+eol,token}
}

// The installed worker keeps its own token, so an account change can bring it back.
function savedToken(dir) {
  try { return fs.readFileSync(path.join(dir,'.env'),'utf8').match(/^BLASTO_NODE_TOKEN=(local\.[a-f0-9]{64})\r?$/m)?.[1] }
  catch { return undefined }
}

async function install(dir,c,confirm) {
  fs.mkdirSync(dir,{recursive:true,mode:0o700})
  const file = path.join(dir,'.env')
  const previous = fs.existsSync(file)?fs.readFileSync(file,'utf8'):''
  const {contents,token} = stackSettings(previous)
  if (contents !== previous) {
    const temp = file+'.'+secret()
    fs.writeFileSync(temp,contents,{flag:'wx',mode:0o600})
    fs.renameSync(temp,file)
  }
  fs.writeFileSync(path.join(dir,'compose.json'),JSON.stringify(manifest(c),null,2))
  fs.writeFileSync(path.join(dir,'Caddyfile'),caddyfile())
  const {DOCKERHUB_USERNAME:user,DOCKERHUB_TOKEN:password} = process.env
  if (user && password) await run('docker',['login','--username',user,'--password-stdin'],dir,password+'\n')
  const env = {...process.env,COMPOSE_PROFILES:'',...nodeTokens(token)}
  delete env.CORE_SECRET_KEY
  delete env.FOREMAN_SECRET_KEY
  await run('docker',[...compose,'--profile','worker','--profile','public','stop','worker','caddy'],dir,'',env)
  await run('docker',[...compose,...(c.tls?['--profile','local-https']:[]),'up','-d','--wait','--remove-orphans'],dir,'',env)
  if (c.tls) await trust(dir,confirm)
  const client = new CoreClient(c.core,localRequest.bind(null,dir))
  for (let i=0;i<60;i++) {
    try { await client.discover(); return {client,token} }
    catch (err) {
      if (['LICENSE_SUSPENDED','machine_already_claimed','FREE_PREMIUM_LIMIT'].includes(err.code) || i===59) throw err
      await wait(1000)
    }
  }
}


function executor(dir,p,token,onExit) {
  let child,timer
  const docker = p.localMode === 'docker'
  let name
  function stop() {
    clearTimeout(timer)
    if (!child) return
    const current = child
    child = null
    if (docker) {
      const container = name
      run('docker',['kill',container],dir).catch(()=>run('docker',['rm','-f',container],dir).catch(()=>{}))
    }
    if (!docker && current.pid) {
      if (process.platform === 'win32') {
        run('taskkill',['/pid',String(current.pid),'/t','/f'],dir).catch(()=>current.kill())
        return
      }
      try { process.kill(-current.pid,'SIGKILL'); return } catch {}
    }
    current.kill('SIGKILL')
  }
  function start() {
    clearTimeout(timer)
    timer = setTimeout(()=>{ stop(); onExit() },45000)
    if (child) return
    const env = {...keys(process.env),...nodeTokens(token),BLASTO_LOCAL_MODE:'true'}
    name = 'blasto-local-'+randomBytes(6).toString('hex')
    const [file,...args] = docker ? ['docker',...compose,'--profile','worker','run','--rm','--no-deps','--name',name,
      '-v',p.workspace+':/workspace','worker'] : hostCommand(p.localPort || 8765)
    if (docker && process.env.BLASTO_TAG) env.BLASTO_TAG = process.env.BLASTO_TAG
    const proc = child = spawn(file,args,{
      cwd:docker?dir:p.workspace,detached:!docker && process.platform!=='win32',env:{...systemEnv(process.env),...env},stdio:'ignore',windowsHide:true})
    const ended = ()=>{
      if (child !== proc) return
      child = null
      clearTimeout(timer)
      onExit()
    }
    proc.once('error',ended)
    proc.once('exit',ended)
  }
  return {start,stop}
}
module.exports = {config,keys,nodeTokens,systemEnv,manifest,stackSettings,savedToken,install,localRequest,executor,hostCommand,caddyfile}
