const fs = require('node:fs')
const path = require('node:path')
const {execFile,spawn} = require('node:child_process')
const {createHash} = require('node:crypto')
const {setTimeout:wait} = require('node:timers/promises')
const run = require('node:util').promisify(execFile)
const {signed} = require('./release-signature')
const {restartUnit} = require('./service-installer')

const LIMITS = {check:30000,pause:5000,download:300000,restart:60000}
// The Windows installer keeps its entry in the registry under this ID, which electron-builder makes from the appId.
const WINDOWS_ID = 'e9b932f0-5cf4-51c9-b8ac-31a4871a5ff4'
const DOWNLOADS = 'https://github.com/blastoinc/node-desktop/releases/latest'
// electron-updater adds a random ID of the installation to every request unless this header is set. The same value for
// everyone identifies nobody.
const HEADERS = {'x-user-staging-id':'00000000-0000-0000-0000-000000000000'}
const [PKEXEC,APT] = ['/usr/bin/pkexec','/usr/bin/apt-get']
// Waits until this app has ended, so that both versions never use the settings at the same time.
const AFTER = 'while kill -0 "$0" 2>/dev/null; do sleep 0.1; done; exec "$@"'

/**
 * How this copy gets a new version. `file` is the end of its package name, and macOS has none because it checks updates
 * itself. With `admin` the system asks for an administrator. Answers null when people have to install new versions.
 */
async function method({platform = process.platform,env = process.env,exe = process.execPath,
  resources = process.resourcesPath,exists = fs.existsSync,query = run} = {}) {
  if (platform === 'darwin') return {updater:'MacUpdater'}
  if (platform === 'win32') {
    if (!exists(path.join(path.dirname(exe),'Uninstall Blasto Node.exe'))) return null
    // The installer writes this for an installation that all users share.
    const admin = await query('reg',['query','HKLM\\Software\\' + WINDOWS_ID,'/v','InstallLocation','/reg:64']).then(()=>true,()=>false)
    return {updater:'NsisUpdater',file:'x64.exe',admin}
  }
  // An app that was started from another AppImage inherits that app's variables.
  if (env.APPIMAGE && env.APPDIR && exe.startsWith(env.APPDIR + '/')) {
    try { fs.accessSync(path.dirname(env.APPIMAGE),fs.constants.W_OK) } catch { return null }
    return {updater:'AppImageUpdater',file:'x86_64.AppImage',appImage:env.APPIMAGE}
  }
  if (path.dirname(exe) !== '/opt/Blasto Node' || ![path.join(resources,'package-type'),PKEXEC,APT].every(file=>exists(file))) return null
  return {updater:'DebUpdater',file:'amd64.deb',admin:true}
}
function limit(promise,ms) {
  let timer
  const late = new Promise((_resolve,reject)=>{ timer = setTimeout(()=>reject(Error('timeout')),ms) })
  return Promise.race([promise,late]).finally(()=>clearTimeout(timer))
}
// The network can come up a little later than the login.
async function check(updater,{check:ms,pause}) {
  const end = Date.now() + ms
  for (;;) {
    try {
      return await limit(updater.checkForUpdates().then(found=>{
        // An answer that comes too late still downloads for the next start.
        found?.downloadPromise?.catch(()=>{})
        return found
      }),end - Date.now())
    } catch (err) {
      if (Date.now() + pause >= end) throw err
      await wait(pause)
    }
  }
}
/**
 * Accepts a package only when the signed checksums of its version list it. The name comes from this app, so an older
 * package cannot pass as a new version.
 */
async function verify(file,version,end,{get,key,resources = process.resourcesPath}) {
  const {protocol = 'https',host = 'github.com',owner,repo} = Object.fromEntries(
    [...fs.readFileSync(path.join(resources,'app-update.yml'),'utf8').matchAll(/^(\w+): (\S+)$/gm)].map(([,name,value])=>[name,value]))
  const [sums,signature] = await Promise.all(['SHA256SUMS','SHA256SUMS.asc'].map(async name=>{
    const answer = await get(`${protocol}://${host}/${owner}/${repo}/releases/download/v${version}/${name}`)
    if (!answer.ok) throw Error('No ' + name)
    return Buffer.from(await answer.arrayBuffer())
  }))
  const hash = createHash('sha256')
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk)
  const line = `${hash.digest('hex')}  Blasto-Node-${version}-${end}`
  if (!signed(sums,signature.toString(),key) || !sums.toString().split('\n').includes(line)) throw Error('Unsigned update')
}
// The app keeps its file name, because the login service and shortcuts point at it. The running version does not notice.
async function replace(file,appImage) {
  const next = appImage + '.new'
  try {
    await fs.promises.copyFile(file,next)
    await fs.promises.chmod(next,0o755)
    await fs.promises.rename(next,appImage)
    await fs.promises.rm(file,{force:true})
  } catch (err) {
    await fs.promises.rm(next,{force:true})
    throw err
  }
}
/**
 * Downloads a newer version and checks its signature. Answers its number and file, or null when this is the newest one.
 * Fails when GitHub cannot be reached or the package is not genuine. A download that takes longer goes on for the next
 * start. An AppImage is already replaced at this point.
 */
async function download(updater,how,native,release,limits = LIMITS) {
  // Only macOS checks the signature before it installs an update on quit.
  updater.autoInstallOnAppQuit = !how.file
  updater.requestHeaders = HEADERS
  updater.allowPrerelease = false
  updater.allowDowngrade = false
  // Without a listener an error event would end the app.
  updater.on('error',()=>{})
  const found = await check(updater,limits)
  if (!found?.downloadPromise) return null
  const {version} = found.updateInfo
  const accepted = how.file ? found.downloadPromise.then(async([file])=>{
    await verify(file,version,how.file,release)
    if (how.appImage) await replace(file,how.appImage)
  }) : new Promise((resolve,reject)=>{
    native.once('update-downloaded',resolve)
    updater.once('error',reject)
  })
  const [[file]] = await limit(Promise.all([found.downloadPromise,accepted]),limits.download)
  return {version,file}
}
/** Restarts into the version that macOS downloaded. If that fails, `again` has to start the current version once more. */
function install(updater,store,update,again,ms = LIMITS.restart) {
  store.data.update = update
  store.save()
  let failed = false
  const fail = ()=>{
    if (failed) return
    failed = true
    again()
  }
  setTimeout(fail,ms).unref()
  updater.once('error',fail)
  updater.quitAndInstall()
}
function launch(command,args,start = spawn) {
  return new Promise((resolve,reject)=>{
    const child = start(command,args,{detached:true,stdio:'ignore'})
    child.once('error',reject)
    child.once('spawn',()=>{ child.unref(); resolve() })
  })
}
// Fails when the person refuses, while the installer itself would leave the app closed.
function elevate(file,query) {
  const shell = path.join(process.env.SystemRoot || 'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe')
  return query(shell,['-NoProfile','-NonInteractive','-Command',
    "Start-Process -FilePath $env:BLASTO_UPDATE -ArgumentList '--updated','/S','--force-run' -Verb RunAs -ErrorAction Stop"],
  {windowsHide:true,env:{...process.env,BLASTO_UPDATE:file}})
}
/**
 * Installs a checked version on Windows or Linux and restarts into it. Answers false when that is not possible, and the
 * current version goes on.
 */
async function restart(app,store,how,file,update,{query = run,start = spawn,unit = restartUnit} = {}) {
  store.data.update = update
  store.save()
  later(app)
  try {
    if (how.updater === 'NsisUpdater') {
      // The installer waits for the app to quit and opens the new version.
      if (how.admin) await elevate(file,query)
      else await launch(file,['--updated','/S','--force-run'],start)
    } else {
      if (how.admin) await query(PKEXEC,[APT,'install','-y',file])
      if (await unit().catch(()=>false)) return true
      await launch('/bin/sh',['-c',AFTER,String(process.pid),how.appImage || process.execPath],start)
    }
  } catch {
    resume(store)
    return false
  }
  app.quit()
  return true
}
let waiting
/**
 * Installs a checked version when the app quits. Only Windows needs this, and only without an administrator. It replaces
 * the version that waited before, so quitting never starts two installers.
 */
function later(app,how,file,start = spawn) {
  if (waiting) app.off('quit',waiting)
  waiting = how?.updater === 'NsisUpdater' && !how.admin ? ()=>{ launch(file,['--updated','/S'],start).catch(()=>{}) } : null
  if (waiting) app.once('quit',waiting)
}
/**
 * Reads what the last install left behind. The new version opens without the arguments of the old one, so this tells it
 * whether to start the connections and hide its window. After a failed install the current version skips the update once,
 * so it cannot loop.
 */
function resume(store,current) {
  const {update} = store.data
  if (!update) return {start:false,hidden:false,failed:false}
  delete store.data.update
  store.save()
  return {start:!!update.start,hidden:!!update.hidden,failed:update.version !== current}
}
module.exports = {method,download,install,restart,later,resume,WINDOWS_ID,DOWNLOADS,HEADERS}
