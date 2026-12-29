const fs = require('node:fs')
const path = require('node:path')
const {homedir} = require('node:os')
const {spawn} = require('node:child_process')
const {keys,nodeTokens,systemEnv} = require('./local-stack')
const {bundledWorker,certificates,findWorker} = require('./worker-command')

const windows = process.platform === 'win32'
// The Codex desktop app, now named ChatGPT, keeps its command inside the app.
const CODEX_APP = 'Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS'
const NETWORK = /^(HTTPS?_PROXY|NO_PROXY|SSL_CERT_FILE|SSL_CERT_DIR|LANG|LC_ALL|SHELL)$/i

// macOS and Linux. Closing descriptor 3 stops the worker, also when this app crashes or is killed. The worker first gets
// time to stop its agents, because they run in process groups of their own.
const SUPERVISOR = '(cat <&3 >/dev/null; kill -INT $$; n=0; while [ $n -lt 15 ] && kill -0 $$; do sleep 1; n=$((n+1)); done; ' +
  'kill -KILL $$) 2>/dev/null & exec "$@" 3<&-'

// Apps opened from the desktop get a short PATH that leaves out the usual places for command-line tools.
// On Windows an app also keeps the PATH from before a tool was installed.
function workerPath(env = process.env,home = homedir()) {
  // Windows names the variable Path.
  const value = name=>env[name] ?? Object.entries(env).find(([key])=>windows && key.toUpperCase() === name)?.[1]
  const own = [path.join(home,'.local/bin'),path.join(home,'.bun/bin')]
  const usual = windows ? [...own,path.join(value('APPDATA') || path.join(home,'AppData/Roaming'),'npm'),
    ...['nodejs','Git/cmd'].map(dir=>path.join(value('PROGRAMFILES') || 'C:/Program Files',dir))]
    : [own[0],'/opt/homebrew/bin','/usr/local/bin',own[1],path.join(home,'.npm-global/bin')]
  const apps = process.platform === 'darwin' ? ['/Applications',path.join(home,'Applications')]
    .flatMap(dir=>['ChatGPT.app','Codex.app'].map(app=>path.join(dir,app,CODEX_APP))) : []
  const system = windows ? path.join(value('SYSTEMROOT') || 'C:/Windows','System32') : '/usr/bin:/bin'
  return [...new Set([...(value('PATH') || system).split(path.delimiter),...usual,...apps])].filter(path.isAbsolute).join(path.delimiter)
}
function workerEnv(p,token,env = process.env,home = homedir()) {
  return {
    ...Object.fromEntries(Object.entries(systemEnv(env)).filter(([name])=>name.toUpperCase() !== 'PATH')),
    ...Object.fromEntries(Object.entries(env).filter(([name])=>NETWORK.test(name))),
    ...keys(env),...nodeTokens(token),
    PATH:workerPath(env,home),
    ...(p.providers?.length ? {CORE_PROVIDERS:p.providers.join(',')} : {}),
    ...(p.core.startsWith('http://') ? {BLASTO_LOCAL_MODE:'true'} : {})
  }
}
function workerArgs(p) {
  return ['worker','--control-plane',p.core,'--node-id',p.node_id,'--execute']
}
// A worker that is stopping still uses its folder, so the next one waits for the heartbeat after that.
const occupied = new Set()
/**
 * Runs the jobs of one connection in a worker of its own. The worker renews its own leases, so a failed heartbeat of
 * this app does not stop it. Each accepted heartbeat calls start, which brings back a worker that ended.
 */
function worker(p,token,changed,env = process.env,resources = process.resourcesPath) {
  let child
  const executor = {standalone:true,problem:null,start,stop}
  function report(problem) {
    if (executor.problem === problem) return
    executor.problem = problem
    changed()
  }
  function stop() {
    const current = child
    child = null
    current?.stdio[windows ? 0 : 3].end()
  }
  function start() {
    if (child) return report(null)
    if (occupied.has(p.workspace)) return
    const full = {...certificates(),...workerEnv(p,token,env)}
    // Source runs have no worker of their own and use a blasto-node command.
    const command = bundledWorker(resources) || [findWorker(full.PATH)]
    if (!command[0]) return report('workerMissing')
    let log
    try {
      const dir = path.join(p.workspace,'.blasto-node')
      fs.mkdirSync(dir,{recursive:true,mode:0o700})
      log = fs.openSync(path.join(dir,'worker.log'),'w',0o600)
    } catch { return report('workerStopped') }
    // Windows has no signals or process groups. There the worker watches its stdin and ends its own agents.
    const proc = child = windows ? spawn(command[0],[...command.slice(1),...workerArgs(p),'--supervised'],
      {cwd:p.workspace,windowsHide:true,env:full,stdio:['pipe',log,log]})
      : spawn('/bin/sh',['-c',SUPERVISOR,'blasto-node',...command,...workerArgs(p)],
        {cwd:p.workspace,detached:true,env:full,stdio:['ignore',log,log,'pipe']})
    occupied.add(p.workspace)
    fs.closeSync(log)
    proc.stdio[windows ? 0 : 3]?.on('error',()=>{})
    let done = false
    const ended = ()=>{
      if (done) return
      done = true
      occupied.delete(p.workspace)
      // Only the supervisor is left in this process group.
      if (proc.pid && !windows) try { process.kill(-proc.pid,'SIGKILL') } catch {}
      if (child !== proc) return
      child = null
      report('workerStopped')
    }
    proc.once('error',ended)
    proc.once('exit',ended)
  }
  return executor
}
module.exports = {worker,workerArgs,workerEnv,workerPath,SUPERVISOR}
