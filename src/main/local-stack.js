const fs = require('node:fs')
const path = require('node:path')
const {spawn} = require('node:child_process')
const {randomBytes,createPublicKey,verify,X509Certificate} = require('node:crypto')
const {setTimeout:wait} = require('node:timers/promises')
const {CoreClient} = require('./core-client')

function config(input={},env=process.env) {
  const mode = input.mode ?? env.BLASTO_WORKER_MODE ?? 'host'
  const worker = input.worker ?? true
  const tls = input.tls ?? (env.BLASTO_LOCAL_TLS === 'true')
  if (!['host','docker'].includes(mode) || typeof worker !== 'boolean' || typeof tls !== 'boolean') throw Error('invalid')
  return {mode,tls,worker:worker && env.BLASTO_ENABLE_LOCAL_WORKER !== 'false',
    core:tls?'https://core.localhost':'http://localhost'}
}

function keys(env) {
  return Object.fromEntries(Object.entries(env).filter(([name])=>
    /^(ANTHROPIC|OPENAI|XAI|GEMINI|GOOGLE|GROQ|MISTRAL|COHERE|DEEPSEEK|OPENROUTER|AZURE_OPENAI|TOGETHER|PERPLEXITY)_API_KEY$/.test(name)))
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

function manifest({tls,core}) {
  return {services:{
    core:{image:'blastoinc/core:latest',environment:{
      BLASTO_LOCAL_MODE:String(!tls),BLASTO_PUBLIC_URL:core,BLASTO_SECRET:null,
      BLASTO_NODE_TOKEN:null,BLASTO_LICENSE_KEY:null
    },volumes:['core-data:/data']},
    console:{image:'blastoinc/command-center:latest',environment:{BLASTO_CORE_URL:core}},
    gateway:{image:'caddy:2',ports:[tls?'127.0.0.1:443:443':'127.0.0.1:80:80'],
      volumes:['./Caddyfile:/etc/caddy/Caddyfile:ro','certs:/data']}
  },volumes:{'core-data':{},certs:{}},networks:{default:{name:'blasto-local'}}}
}

async function trust(dir,confirm) {
  const file = path.join(dir,'candidate.crt')
  await run('docker',['compose','-p','blasto-local','-f','compose.json','cp',
    'gateway:/data/caddy/pki/authorities/local/root.crt',file],dir)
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
        json:async()=>JSON.parse(await require('node:stream/consumers').text(res))})
    })
    req.on('error',reject)
    req.end(body)
  })
}

async function install(dir,c,confirm) {
  fs.mkdirSync(dir,{recursive:true,mode:0o700})
  const file = path.join(dir,'.env')
  if (!fs.existsSync(file)) {
    const secret = ()=>randomBytes(32).toString('hex')
    fs.writeFileSync(file,'BLASTO_SECRET='+secret()+'\nBLASTO_NODE_TOKEN='+secret()+'\n',{flag:'wx',mode:0o600})
  }
  const secrets = fs.readFileSync(file,'utf8')
  const token = /^BLASTO_NODE_TOKEN=([a-f0-9]{64})$/m.exec(secrets)?.[1]
  const secret = /^BLASTO_SECRET=([a-f0-9]{64})$/m.exec(secrets)?.[1]
  if (!token || !secret) throw Error('stackFailed')
  fs.writeFileSync(path.join(dir,'compose.json'),JSON.stringify(manifest(c),null,2))
  fs.writeFileSync(path.join(dir,'Caddyfile'),c.core+' {\n'+(c.tls?'  tls internal\n':'')+
    '  reverse_proxy /api/* core:8080\n  reverse_proxy console:80\n}\n')
  const {DOCKERHUB_USERNAME:user,DOCKERHUB_TOKEN:password} = process.env
  if (user && password) await run('docker',['login','--username',user,'--password-stdin'],dir,password+'\n')
  await run('docker',['compose','-p','blasto-local','-f','compose.json','up','-d','--wait'],dir,'',
    {...process.env,BLASTO_SECRET:secret,BLASTO_NODE_TOKEN:token})
  if (c.tls) await trust(dir,confirm)
  const client = new CoreClient(c.core,localRequest.bind(null,dir))
  for (let i=0;i<60;i++) {
    try { await client.discover(); return {client,token} }
    catch (err) {
      if (err.code==='LICENSE_SUSPENDED' || i===59) throw err
      await wait(1000)
    }
  }
}


// Only managed executors require this additive heartbeat field.
function authorize(grant,id,pem,now=Date.now()) {
  const key = createPublicKey(pem)
  const payload = Buffer.from(grant.payload,'base64url')
  if (key.asymmetricKeyType !== 'ed25519' ||
      !verify(null,payload,key,Buffer.from(grant.signature,'base64url'))) throw Error('license')
  const claims = JSON.parse(payload.toString())
  if (claims.status !== 'active' || claims.node_id !== id || claims.aud !== 'blasto-worker' ||
      !Number.isSafeInteger(claims.exp) || claims.exp*1000 <= now) throw Error('license')
  return Math.min(45000,claims.exp*1000-now)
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
  function start(result) {
    const ttl = authorize(result.worker_grant,p.node_id,process.env.BLASTO_LICENSE_PUBLIC_KEY)
    clearTimeout(timer)
    timer = setTimeout(()=>{ stop(); onExit() },ttl)
    if (child) return
    const env = {...keys(process.env),BLASTO_NODE_TOKEN:token,BLASTO_NODE_ID:p.node_id,
      BLASTO_CORE_URL:docker?'http://core:8080':p.core,BLASTO_WORKSPACE:docker?'/workspace':p.workspace,
      BLASTO_LICENSE_PUBLIC_KEY:process.env.BLASTO_LICENSE_PUBLIC_KEY}
    if (!docker && p.core.startsWith('https:')) env.NODE_EXTRA_CA_CERTS = path.join(dir,'root.crt')
    name = 'blasto-'+p.node_id+'-'+randomBytes(6).toString('hex')
    const args = docker ? ['run','--rm','--init','--name',name,'--network','blasto-local',
      '-v',p.workspace+':/workspace',...Object.keys(env).flatMap(k=>['-e',k]),'blastoinc/worker:latest'] : []
    const system = Object.fromEntries(Object.entries(process.env).filter(([k])=>
      /^(PATH|HOME|USER|USERPROFILE|APPDATA|LOCALAPPDATA|SYSTEMROOT|TEMP|TMP|TMPDIR|XDG_CONFIG_HOME|XDG_RUNTIME_DIR|DBUS_SESSION_BUS_ADDRESS|DOCKER_CONFIG)$/i.test(k)))
    const proc = child = spawn(docker?'docker':'blasto-worker',args,{
      cwd:dir,detached:!docker && process.platform!=='win32',env:{...system,...env},stdio:'ignore',windowsHide:true})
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
module.exports = {config,keys,manifest,install,localRequest,executor,authorize}
