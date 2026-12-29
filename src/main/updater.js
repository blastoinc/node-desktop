const {setTimeout:wait} = require('node:timers/promises')

const LIMITS = {check:30000,pause:5000,download:300000,restart:60000}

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
        // An answer that comes too late still downloads for the next quit.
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
 * Downloads a newer version and waits until macOS has checked its signature. Answers its number, or null when there is
 * nothing to install now. A download that takes longer goes on, and macOS installs it when the app quits.
 */
async function download(updater,native,limits = LIMITS) {
  updater.autoInstallOnAppQuit = true
  updater.allowPrerelease = false
  updater.allowDowngrade = false
  // Without a listener an error event would end the app.
  updater.on('error',()=>{})
  try {
    const found = await check(updater,limits)
    if (!found?.downloadPromise) return null
    const unpacked = new Promise((resolve,reject)=>{
      native.once('update-downloaded',resolve)
      updater.once('error',reject)
    })
    await limit(Promise.all([found.downloadPromise,unpacked]),limits.download)
    return found.updateInfo.version
  } catch { return null }
}
/** Restarts into the downloaded version. If that fails, `again` has to start the current version once more. */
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
/**
 * Reads what the last install left behind. macOS opens the new version without arguments, so this tells it whether to
 * start the connections and hide its window. After a failed install the current version skips the update once, so it
 * cannot loop.
 */
function resume(store,current) {
  const {update} = store.data
  if (!update) return {start:false,hidden:false,failed:false}
  delete store.data.update
  store.save()
  return {start:!!update.start,hidden:!!update.hidden,failed:update.version !== current}
}
module.exports = {download,install,resume}
