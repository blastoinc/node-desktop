// Runs one job with the worker inside the packaged app, against a small stand-in for Core. The app starts its worker
// with the same code. A stand-in for a coding tool changes a file, and the worker must report that change.
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const {execFileSync,spawnSync} = require('node:child_process')
const {setTimeout:wait} = require('node:timers/promises')
const {worker} = require('../src/main/worker-process')
const {bundledWorker} = require('../src/main/worker-command')
const TOKEN = 'smoke-token'
const NODE = 'smoke'
const windows = process.platform === 'win32'

function apps(dist) {
  const mac = [['mac-arm64','arm64'],['mac','x64']].map(([dir,arch])=>
    ({dir,arch,resources:path.resolve(dist,dir,'Blasto Node.app/Contents/Resources')}))
  if (windows) return [{dir:'win-unpacked',arch:'x64',resources:path.resolve(dist,'win-unpacked/resources')}]
  return process.platform === 'darwin' ? mac : [{dir:'linux-unpacked',arch:'x64',resources:path.resolve(dist,'linux-unpacked/resources')}]
}
// Hands out one job and collects its result.
async function core() {
  const seen = {requests:[],result:null}
  let handed = false
  const config = {providers:{codex:{type:'codex'}},max_jobs:1}
  const task = {id:'smoke',task_id:'smoke',lease_id:'lease-1',kind:'code',provider:'codex',prompt:'Create hello.txt'}
  const replies = {
    'GET /api/config':()=>({config,config_version:1}),
    'POST /api/nodes/register':()=>({config_version:1}),
    [`POST /api/nodes/${NODE}/heartbeat`]:({lease_ids:held})=>({ttl:6,config_version:1,paused:false,lease_ids:held || []}),
    [`POST /api/nodes/${NODE}/claim`]:()=>{
      if (handed) return {task:null}
      handed = true
      return {lease_id:'lease-1',task}
    },
    'POST /api/nodes/secrets':()=>({env:{}}),
    'POST /api/state/checkpoints':()=>({}),
    [`POST /api/nodes/${NODE}/complete`]:data=>{ seen.result = data; return {} }
  }
  const server = http.createServer(async(req,res)=>{
    let body = ''
    for await (const chunk of req) body += chunk
    const name = req.method + ' ' + req.url.split('?')[0]
    seen.requests.push(name)
    const allowed = req.headers.authorization === 'Bearer ' + TOKEN
    const reply = allowed && replies[name]?.(body ? JSON.parse(body) : {})
    res.writeHead(reply ? 200 : allowed ? 404 : 401,{'Content-Type':'application/json'})
    res.end(JSON.stringify(reply || {}))
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  return Object.assign(seen,{url:'http://127.0.0.1:' + server.address().port,close(){ server.closeAllConnections(); server.close() }})
}
function files(dir) {
  return fs.readdirSync(dir,{recursive:true}).sort().join('\n')
}
// npm installs coding tools on Windows as a batch file that starts Node.js. The worker must start the script behind it.
const SHIM = `@ECHO off\r
SETLOCAL\r
SET dp0=%~dp0\r
SET "_prog=node"\r
endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\codex.js" %*\r
`
const SCRIPT = `let prompt = ''
process.stdin.on('data',part=>prompt += part).on('end',()=>{
  if (!prompt.includes('Create hello.txt')) process.exit(1)
  require('node:fs').writeFileSync('hello.txt','hello')
  console.log('Done')
})
`
function installTool(bin) {
  if (!windows) return fs.writeFileSync(path.join(bin,'codex'),'#!/bin/sh\necho hello > hello.txt\necho Done\n',{mode:0o755})
  fs.writeFileSync(path.join(bin,'codex.cmd'),SHIM)
  fs.writeFileSync(path.join(bin,'codex.js'),SCRIPT)
}
async function check(resources) {
  const command = bundledWorker(resources)
  if (!command) throw Error('The app has no worker')
  const [python,...flags] = command
  // The worker must trust the certificates of the operating system.
  execFileSync(python,[...flags.slice(0,2),'-c','import urllib.request; urllib.request.urlopen("https://pypi.org/simple/pip/",timeout=30)'],{stdio:'inherit'})
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'blasto-node-worker-')))
  const workspace = path.join(home,'workspace')
  const bin = path.join(home,'bin')
  fs.mkdirSync(workspace)
  fs.mkdirSync(bin)
  installTool(bin)
  const git = (...args)=>execFileSync('git',['-C',workspace,'-c','user.name=Smoke','-c','user.email=smoke@example.org',...args])
  git('init','--quiet')
  git('commit','--quiet','--allow-empty','-m','Start')
  const before = files(resources)
  const fake = await core()
  const problems = []
  const env = windows ? {...process.env,USERPROFILE:home,APPDATA:path.join(home,'AppData'),PATH:bin + ';' + process.env.PATH}
    : {HOME:home,PATH:bin + ':/usr/bin:/bin'}
  if (windows) delete env.Path
  const executor = worker({core:fake.url,node_id:NODE,workspace,providers:['codex']},TOKEN,()=>problems.push(executor.problem),
    env,resources)
  try {
    executor.start()
    const end = Date.now() + 90000
    while (!fake.result && !executor.problem && Date.now() < end) await wait(250)
    const {status,patch} = fake.result || {}
    if (status !== 'review' || !patch?.includes('hello.txt'))
      throw Error('The job did not finish: ' + JSON.stringify({problems,result:fake.result,requests:[...new Set(fake.requests)]}) + '\n' +
        fs.readFileSync(path.join(workspace,'.blasto-node/worker.log'),'utf8'))
    if (files(resources) !== before) throw Error('The worker changed files of the app')
  } finally {
    executor.stop()
    // The worker gets time to end its jobs before its folder goes away.
    await wait(3000)
    fake.close()
    fs.rmSync(home,{recursive:true,force:true,maxRetries:10,retryDelay:200})
  }
}
async function main(dist = 'dist') {
  for (const {dir,arch,resources} of apps(dist)) {
    // Apple silicon needs Rosetta for the Intel app.
    if (arch !== process.arch && spawnSync('arch',['-x86_64','/usr/bin/true']).status !== 0) {
      console.log('::warning::Skipped ' + dir + ', because this computer cannot run ' + arch + ' programs')
      continue
    }
    await check(resources).catch(err=>{ throw Error(dir + ': ' + err.message) })
    console.log(dir + ': the worker in the app finished a job')
  }
}
if (require.main === module) main(...process.argv.slice(2)).catch(err=>{
  console.error(err.message)
  process.exitCode = 1
})
module.exports = check
