const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {createHash,generateKeyPairSync} = require('node:crypto')
const {EventEmitter} = require('node:events')
const {setTimeout:wait} = require('node:timers/promises')
const {method,download,install,restart,later,resume,WINDOWS_ID,HEADERS} = require('../src/main/updater')
const {signed} = require('../src/main/release-signature')
const {sign} = require('../scripts/smoke-update')

const limits = {check:300,pause:10,download:300}
const found = (downloadPromise = Promise.resolve([]))=>({updateInfo:{version:'2.0.0'},downloadPromise})
function fake(checkForUpdates) {
  const native = new EventEmitter()
  const updater = Object.assign(new EventEmitter(),{checkForUpdates,quits:0,quitAndInstall() { updater.quits++ }})
  return {native,updater}
}
const mac = {updater:'MacUpdater'}
const settings = (data = {})=>({data,saved:[],save() { this.saved.push(structuredClone(this.data)) }})

test('an update is ready only after macOS has checked its signature',async()=>{
  const {native,updater} = fake(async()=>found())
  let version
  const ready = download(updater,mac,native,null,limits).then(value=>{ version = value?.version })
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
  assert.equal((await download(updater,mac,native,null,limits))?.version,'2.0.0')
  assert.equal(tries,3)
})
test('every request carries the same ID for everyone, so it identifies nobody',async()=>{
  let sent
  const {native,updater} = fake(async()=>{ sent = updater.requestHeaders; return null })
  await download(updater,mac,native,null,limits)
  // electron-updater sets this header itself, with a random ID of the installation. A header set here replaces it.
  assert.deepEqual(sent,{'x-user-staging-id':'00000000-0000-0000-0000-000000000000'})
  assert.equal(sent,HEADERS)
})
test('the newest version has nothing to install',async()=>{
  for (const check of [async()=>null,async()=>({updateInfo:{version:'1.0.0'}})]) {
    const {native,updater} = fake(check)
    assert.equal(await download(updater,mac,native,null,limits),null)
  }
})
test('no answer, an unfinished download and an invalid signature are failures, not an update',async()=>{
  const never = new Promise(()=>{})
  for (const check of [async()=>{ throw Error('404') },()=>never,async()=>found(never),
    async()=>found(Promise.reject(Error('checksum'))),async()=>found()]) {
    const {native,updater} = fake(check)
    await assert.rejects(download(updater,mac,native,null,{...limits,check:60,download:60}))
  }
  const {native,updater} = fake(async()=>{
    setTimeout(()=>updater.emit('error',Error('Code signature did not pass validation')),20)
    return found()
  })
  await assert.rejects(download(updater,mac,native,null,{...limits,download:5000}),/Code signature/)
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

const release = path.join(__dirname,'fixtures/release-1.0.0')
test('the app accepts the published signature of a real release and nothing else',()=>{
  const sums = fs.readFileSync(path.join(release,'SHA256SUMS')), signature = fs.readFileSync(path.join(release,'SHA256SUMS.asc'),'utf8')
  assert.equal(signed(sums,signature),true)
  assert.equal(signed(Buffer.concat([sums,Buffer.from('x')]),signature),false)
  assert.equal(signed(sums,sign(sums,generateKeyPairSync('rsa',{modulusLength:4096}).privateKey)),false)
  for (const text of ['','not armored','\n\nAAAA\n=']) assert.equal(signed(sums,text),false)
})

const {publicKey,privateKey} = generateKeyPairSync('rsa',{modulusLength:4096})
const key = publicKey.export({type:'spki',format:'der'}).toString('base64')
const other = generateKeyPairSync('rsa',{modulusLength:4096}).privateKey
const line = (text,name)=>createHash('sha256').update(text).digest('hex') + '  ' + name + '\n'
// A finished download of version 2.0.0 and the signed list next to it.
function offer(t,how,{list = line('new','Blasto-Node-2.0.0-' + how.file),signer = privateKey,status = 200} = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'update-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const file = path.join(dir,'pending'), asked = []
  fs.writeFileSync(file,'new')
  fs.writeFileSync(path.join(dir,'app-update.yml'),'provider: github\nowner: blastoinc\nrepo: node-desktop\nupdaterCacheDirName: node-desktop-updater\n')
  const files = {SHA256SUMS:list,'SHA256SUMS.asc':sign(list,signer)}
  const get = async url=>{ asked.push(url); return new Response(files[url.split('/').at(-1)],{status}) }
  const {updater,native} = fake(async()=>found(Promise.resolve([file])))
  return {dir,file,asked,updater,start:()=>download(updater,how,native,{get,key,resources:dir},{...limits,download:5000})}
}
const windows = {updater:'NsisUpdater',file:'x64.exe',admin:false}
test('Windows and Linux accept only the package that the signed list names for that version',async t=>{
  const good = offer(t,windows)
  assert.deepEqual(await good.start(),{version:'2.0.0',file:good.file})
  assert.deepEqual(good.asked,['SHA256SUMS','SHA256SUMS.asc'].map(name=>'https://github.com/blastoinc/node-desktop/releases/download/v2.0.0/' + name))
  // The updater would install the file on quit without this check.
  assert.equal(good.updater.autoInstallOnAppQuit,false)
  for (const bad of [{signer:other},{status:404},{list:line('changed','Blasto-Node-2.0.0-x64.exe')},
    // An older package with a genuine signature, and the package of another system.
    {list:line('new','Blasto-Node-1.0.0-x64.exe')},{list:line('new','Blasto-Node-2.0.0-amd64.deb')}])
    await assert.rejects(offer(t,windows,bad).start(),/Unsigned update|No SHA256SUMS/)
})
test('an AppImage keeps its name and stays as it is without a valid signature',async t=>{
  for (const [signer,text] of [[privateKey,'new'],[other,'old']]) {
    const how = {updater:'AppImageUpdater',file:'x86_64.AppImage'}
    const {dir,start} = offer(t,how,{signer})
    how.appImage = path.join(dir,'Blasto-Node-1.0.0-x86_64.AppImage')
    fs.writeFileSync(how.appImage,'old')
    if (text === 'new') assert.equal((await start()).version,'2.0.0')
    else await assert.rejects(start(),/Unsigned update/)
    assert.equal(fs.readFileSync(how.appImage,'utf8'),text)
    assert.equal(fs.existsSync(how.appImage + '.new'),false)
    if (text === 'new' && process.platform !== 'win32') assert.equal(fs.statSync(how.appImage).mode & 0o777,0o755)
  }
})
test('each kind of installation gets its own way to update',async t=>{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'method-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const appImage = path.join(dir,'Blasto.AppImage')
  assert.deepEqual(await method({platform:'darwin'}),mac)

  const asked = []
  const query = result=>async(...args)=>{ asked.push(args.flat().join(' ')); if (!result) throw Error('1') }
  assert.deepEqual(await method({platform:'win32',exe:'a/Blasto Node.exe',exists:()=>true,query:query(false)}),windows)
  assert.equal((await method({platform:'win32',exe:'a/Blasto Node.exe',exists:()=>true,query:query(true)})).admin,true)
  assert.match(asked[0],new RegExp('^reg query HKLM.Software.' + WINDOWS_ID))
  assert.equal(await method({platform:'win32',exe:'a/Blasto Node.exe',exists:()=>false}),null)

  const env = {APPIMAGE:appImage,APPDIR:'/tmp/.mount_a'}
  const linux = {platform:'linux',env,resources:'/r',exists:()=>true}
  assert.deepEqual(await method({...linux,exe:'/tmp/.mount_a/node-desktop'}),{updater:'AppImageUpdater',file:'x86_64.AppImage',appImage})
  assert.equal(await method({...linux,exe:'/tmp/.mount_a/node-desktop',env:{...env,APPIMAGE:'/no/such/folder/a.AppImage'}}),null)
  // The variables can come from another app that started this one.
  const deb = {updater:'DebUpdater',file:'amd64.deb',admin:true}
  assert.deepEqual(await method({...linux,exe:'/opt/Blasto Node/node-desktop'}),deb)
  assert.equal(await method({...linux,exe:'/opt/Blasto Node/node-desktop',exists:file=>file !== '/usr/bin/pkexec'}),null)
  assert.equal(await method({...linux,exe:'/home/a/linux-unpacked/node-desktop'}),null)
})
// Stands in for the app and for the programs that an install starts.
function system({refuse = false,unit = false} = {}) {
  const calls = []
  const app = Object.assign(new EventEmitter(),{quit() { calls.push('quit') }})
  const start = (command,args)=>{
    calls.push([command,...args].join(' '))
    const child = Object.assign(new EventEmitter(),{unref() {}})
    setImmediate(()=>refuse ? child.emit('error',Error('EACCES')) : child.emit('spawn'))
    return child
  }
  const query = async(command,args)=>{ calls.push([path.basename(command),...args].join(' ')); if (refuse) throw Error('126') }
  return {app,calls,tools:{start,query,unit:async()=>unit}}
}
const update = {version:'2.0.0',start:true,hidden:true}
test('Windows and Linux restart into the new version, and a refused install changes nothing',async()=>{
  const appImage = {updater:'AppImageUpdater',file:'x86_64.AppImage',appImage:'/home/a/Blasto.AppImage'}
  const deb = {updater:'DebUpdater',file:'amd64.deb',admin:true}
  for (const [how,expected] of [[windows,/^new --updated \/S --force-run$/],[{...windows,admin:true},/-Verb RunAs/],
    [appImage,/kill -0 .* \/home\/a\/Blasto\.AppImage$/s],[deb,/^pkexec \/usr\/bin\/apt-get install -y new$/]]) {
    const store = settings(), {app,calls,tools} = system()
    assert.equal(await restart(app,store,how,'new',update,tools),true)
    assert.match(calls[0],expected)
    assert.equal(calls.at(-1),'quit')
    assert.deepEqual(store.data.update,update)

    const refused = system({refuse:true})
    assert.equal(await restart(refused.app,store,how,'new',update,refused.tools),false)
    assert.equal(refused.calls.includes('quit'),false)
    assert.equal(store.data.update,undefined)
  }
  // systemd ends and starts the app of the login service by itself.
  const {app,calls,tools} = system({unit:true})
  assert.equal(await restart(app,settings(),appImage,'new',update,tools),true)
  assert.deepEqual(calls,[])
})
test('Later installs on quit only where nobody has to allow it',()=>{
  for (const [how,expected] of [[windows,['new --updated /S']],[{...windows,admin:true},[]],[mac,[]],[{updater:'AppImageUpdater'},[]],
    [{updater:'DebUpdater',admin:true},[]]]) {
    const {app,calls,tools} = system()
    later(app,how,'new',tools.start)
    assert.deepEqual(calls,[])
    app.emit('quit')
    assert.deepEqual(calls,expected)
  }
})
test('a second check replaces the version that waited, so quitting starts one installer',async()=>{
  const {app,calls,tools} = system()
  later(app,windows,'first',tools.start)
  later(app,windows,'second',tools.start)
  app.emit('quit')
  assert.deepEqual(calls,['second --updated /S'])

  const now = system()
  later(now.app,windows,'waiting',now.tools.start)
  assert.equal(await restart(now.app,settings(),windows,'new',update,now.tools),true)
  now.app.emit('quit')
  assert.deepEqual(now.calls,['new --updated /S --force-run','quit'])
})
test('installed apps ask the GitHub releases that the publish workflow marks as latest',()=>{
  const yaml = require('yaml')
  const {publish} = yaml.parse(fs.readFileSync('electron-builder.yml','utf8'))
  const {updates,downloads} = JSON.parse(fs.readFileSync('spec/service.blastospec','utf8')).distribution
  assert.deepEqual(publish,{provider:'github',owner:'blastoinc',repo:'node-desktop'})
  assert.deepEqual(updates.feeds,['latest-mac.yml','latest.yml','latest-linux.yml'])
  assert.deepEqual(updates.requestId,HEADERS)
  assert.equal(downloads.address,`https://github.com/${publish.owner}/${publish.repo}/releases/latest/download/`)
  // Packages carry no node_modules, so the updater has to be inside the bundle.
  assert.doesNotMatch(fs.readFileSync('scripts/bundle-app.js','utf8'),/external:electron-updater/)
})
test('the app looks for its Windows installation where the installer registers it',()=>{
  const yaml = require('yaml')
  const {UUID} = require('builder-util-runtime')
  const {appId,nsis} = yaml.parse(fs.readFileSync('electron-builder.yml','utf8'))
  assert.equal(nsis.guid,undefined)
  assert.equal(UUID.v5(appId,UUID.parse('50e065bc-3134-11e6-9bab-38c9862bdaf3')),WINDOWS_ID)
})
