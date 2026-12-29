const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const {EventEmitter} = require('node:events')
const {setTimeout:wait} = require('node:timers/promises')
const yaml = require('yaml')
const {download,install,resume} = require('../src/main/updater')

const limits = {check:300,pause:10,download:300}
const found = (downloadPromise = Promise.resolve([]))=>({updateInfo:{version:'2.0.0'},downloadPromise})
function fake(checkForUpdates) {
  const native = new EventEmitter()
  const updater = Object.assign(new EventEmitter(),{checkForUpdates,quits:0,quitAndInstall() { updater.quits++ }})
  return {native,updater}
}
const settings = (data = {})=>({data,saved:[],save() { this.saved.push(structuredClone(this.data)) }})

test('an update is ready only after macOS has checked its signature',async()=>{
  const {native,updater} = fake(async()=>found())
  let version
  const ready = download(updater,native,limits).then(value=>{ version = value })
  await wait(50)
  assert.equal(version,undefined)
  native.emit('update-downloaded')
  await ready
  assert.equal(version,'2.0.0')
  assert.deepEqual([updater.autoInstallOnAppQuit,updater.allowDowngrade,updater.allowPrerelease],[true,false,false])
})
test('a network that comes up late still finds the update',async()=>{
  let tries = 0
  const {native,updater} = fake(async()=>{
    if (++tries < 3) throw Error('ENOTFOUND')
    setTimeout(()=>native.emit('update-downloaded'),20)
    return found()
  })
  assert.equal(await download(updater,native,limits),'2.0.0')
  assert.equal(tries,3)
})
test('the current version goes on without an update, an answer, a finished download or a valid signature',async()=>{
  const never = new Promise(()=>{})
  for (const check of [async()=>null,async()=>({updateInfo:{version:'1.0.0'}}),async()=>{ throw Error('404') },()=>never,
    async()=>found(never),async()=>found(Promise.reject(Error('checksum'))),async()=>found()]) {
    const {native,updater} = fake(check)
    assert.equal(await download(updater,native,{...limits,check:60,download:60}),null)
  }
  const {native,updater} = fake(async()=>{
    setTimeout(()=>updater.emit('error',Error('Code signature did not pass validation')),20)
    return found()
  })
  assert.equal(await download(updater,native,{...limits,download:5000}),null)
})
test('the new version learns once what to start again',()=>{
  const {updater} = fake()
  const store = settings()
  install(updater,store,{version:'2.0.0',start:true,hidden:true},()=>assert.fail('restarted'),5000)
  assert.equal(updater.quits,1)
  assert.deepEqual(store.saved.at(-1).update,{version:'2.0.0',start:true,hidden:true})
  assert.deepEqual(resume(store,'2.0.0'),{start:true,hidden:true,failed:false})
  assert.equal(store.saved.at(-1).update,undefined)
  assert.deepEqual(resume(store,'2.0.0'),{start:false,hidden:false,failed:false})
})
test('a failed install starts the current version once more, which then leaves the update alone',async()=>{
  for (const fails of [updater=>updater.emit('error',Error('read-only')),()=>{}]) {
    const {updater} = fake()
    updater.on('error',()=>{})
    const store = settings()
    let restarts = 0
    install(updater,store,{version:'2.0.0',start:true,hidden:true},()=>{ restarts++ },40)
    fails(updater)
    // The timer of the install does not keep the app open by itself.
    await wait(120)
    assert.equal(restarts,1)
    assert.deepEqual(resume(store,'1.0.0'),{start:true,hidden:true,failed:true})
  }
})
test('installed apps ask the address that the publish workflow writes',()=>{
  const {publish} = yaml.parse(fs.readFileSync('electron-builder.yml','utf8'))
  const {updates,downloads} = JSON.parse(fs.readFileSync('spec/service.blastospec','utf8')).distribution
  assert.deepEqual(publish,{provider:'generic',url:'https://downloads.blasto.dev/node-desktop'})
  assert.equal(updates.feed,publish.url + '/latest-mac.yml')
  assert.equal(downloads.address,publish.url + '/')
  // Packages carry no node_modules, so the updater has to be inside the bundle.
  assert.doesNotMatch(fs.readFileSync('scripts/bundle-app.js','utf8'),/external:electron-updater/)
})
