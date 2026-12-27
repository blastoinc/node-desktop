const fs = require('node:fs')
const path = require('node:path')
const {homedir} = require('node:os')
const {spawn} = require('node:child_process')
const {keys,nodeTokens,systemEnv} = require('./local-stack')

// The worker needs file locks that Windows does not have.
const canRunJobs = process.platform !== 'win32'
const NETWORK = /^(HTTPS?_PROXY|NO_PROXY|SSL_CERT_FILE|SSL_CERT_DIR|LANG|LC_ALL|SHELL)$/i

// Closing descriptor 3 stops the worker, also when this app crashes or is killed. The worker first gets
// time to stop its agents, because they run in process groups of their own.
const SUPERVISOR = '(cat <&3 >/dev/null; kill -INT $$; n=0; while [ $n -lt 15 ] && kill -0 $$; do sleep 1; n=$((n+1)); done; ' +
  'kill -KILL $$) 2>/dev/null & exec "$@" 3<&-'

// Apps opened from the desktop get a short PATH that leaves out the usual places for command-line tools.
function workerPath(env = process.env,home = homedir()) {
  const usual = [path.join(home,'.local/bin'),'/opt/homebrew/bin','/usr/local/bin',path.join(home,'.bun/bin'),path.join(home,'.npm-global/bin')]
  return [...new Set([...(env.PATH || '/usr/bin:/bin').split(':'),...usual])].filter(path.isAbsolute).join(':')
}
// The Blasto compiler is named blasto and has no worker, so only the full name counts.
function findWorker(searchPath) {
  for (const dir of searchPath.split(':')) {
    const file = path.join(dir,'blasto-node')
    try {
      fs.accessSync(file,fs.constants.X_OK)
      if (fs.statSync(file).isFile()) return file
    } catch {}
  }
}
function workerEnv(p,token,env = process.env,home = homedir()) {
  return {
    ...systemEnv(env),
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
function worker(p,token,changed,env = process.env) {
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
    current?.stdio[3].end()
  }
  function start() {
    if (child) return report(null)
    if (occupied.has(p.workspace)) return
    const full = workerEnv(p,token,env)
    const file = findWorker(full.PATH)
    if (!file) return report('workerMissing')
    let log
    try {
      const dir = path.join(p.workspace,'.blasto-node')
      fs.mkdirSync(dir,{recursive:true,mode:0o700})
      log = fs.openSync(path.join(dir,'worker.log'),'w',0o600)
    } catch { return report('workerStopped') }
    const proc = child = spawn('/bin/sh',['-c',SUPERVISOR,'blasto-node',file,...workerArgs(p)],
      {cwd:p.workspace,detached:true,env:full,stdio:['ignore',log,log,'pipe']})
    occupied.add(p.workspace)
    fs.closeSync(log)
    proc.stdio[3]?.on('error',()=>{})
    let done = false
    const ended = ()=>{
      if (done) return
      done = true
      occupied.delete(p.workspace)
      // Only the supervisor is left in this process group.
      if (proc.pid) try { process.kill(-proc.pid,'SIGKILL') } catch {}
      if (child !== proc) return
      child = null
      report('workerStopped')
    }
    proc.once('error',ended)
    proc.once('exit',ended)
  }
  return executor
}
module.exports = {canRunJobs,worker,workerArgs,workerEnv,workerPath,findWorker,SUPERVISOR}
