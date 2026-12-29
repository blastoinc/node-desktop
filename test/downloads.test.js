const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {execFileSync} = require('node:child_process')
const {createHash} = require('node:crypto')
const yaml = require('yaml')
const {latest,publish,checkLinks} = require('../scripts/publish-downloads')
const {signChecksums} = require('../scripts/sign-linux')

const version = '1.2.3'
const names = ['Blasto-Node-1.2.3-arm64.dmg','Blasto-Node-1.2.3-x64.dmg','Blasto-Node-1.2.3-x64.exe',
  'Blasto-Node-1.2.3-x86_64.AppImage','Blasto-Node-1.2.3-amd64.deb']
const zip = 'Blasto-Node-1.2.3-arm64.zip'
const [,,exe,appImage,deb] = names
const feeds = ['latest-mac.yml','latest.yml','latest-linux.yml']
const sha512 = text=>createHash('sha512').update(text).digest('base64')
// Like electron-builder writes it. Notarization changed the disk image afterwards.
const update = yaml.stringify({version,files:[{url:zip,sha512:sha512(zip),size:zip.length},{url:names[0],sha512:sha512('before'),size:6}],
  path:zip,sha512:sha512(zip),releaseDate:'2026-12-27T23:26:14.844Z'},{lineWidth:0})

const entry = name=>({url:name,sha512:sha512(name),size:name.length})
const describe = (...files)=>yaml.stringify({version,files:files.map(entry),path:files[0],sha512:sha512(files[0])},{lineWidth:0})

// A signed release like the one Desktop release saves, and a bucket kept in memory.
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'downloads-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const home = path.join(root,'home'), dir = path.join(root,'release')
  fs.mkdirSync(home,{mode:0o700})
  fs.mkdirSync(dir)
  const gpg = (...args)=>execFileSync('gpg',['--homedir',home,'--batch','--pinentry-mode','loopback','--passphrase','secret',...args],
    {encoding:'utf8',stdio:['ignore','pipe','ignore']})
  gpg('--quick-gen-key','Blasto Node test','ed25519','sign','1d')
  const env = {LINUX_GPG_PRIVATE_KEY:gpg('--armor','--export-secret-keys'),LINUX_GPG_PASSPHRASE:'secret',
    LINUX_GPG_FINGERPRINT:gpg('--with-colons','--list-keys').match(/^fpr:+([0-9A-F]+):/m)[1]}
  execFileSync('gpgconf',['--homedir',home,'--kill','all'])
  for (const name of [...names,zip,zip + '.blockmap']) fs.writeFileSync(path.join(dir,name),name)
  fs.writeFileSync(path.join(dir,'latest-mac.yml'),update)
  fs.writeFileSync(path.join(dir,'latest.yml'),describe(exe))
  fs.writeFileSync(path.join(dir,'latest-linux.yml'),describe(appImage,deb))
  signChecksums(dir,env)
  const objects = new Map(), uploads = []
  const run = (action,...args) => {
    const key = args[args.indexOf('--key') + 1]
    if (action === 'get-object') {
      if (!objects.has(key)) return {ok:false,problem:'An error occurred (NoSuchKey) when calling the GetObject operation'}
      fs.writeFileSync(args.at(-1),objects.get(key).body)
      return {ok:true}
    }
    uploads.push(key)
    objects.set(key,{body:fs.readFileSync(args[args.indexOf('--body') + 1],'utf8'),cache:args[args.indexOf('--cache-control') + 1],args})
    return {ok:true}
  }
  return {dir,env,objects,uploads,run,key:env.LINUX_GPG_FINGERPRINT}
}

const linux = {skip:process.platform !== 'linux'}
test('publishing uploads a version once and moves the names that Vibe links',linux,t=>{
  const {dir,env,objects,uploads,run,key} = fixture(t)
  publish(dir,version,key,run)
  assert.equal(objects.get('node-desktop/latest/Blasto-Node-mac-arm64.dmg').body,names[0])
  assert.equal(objects.get('node-desktop/latest/Blasto-Node-mac-arm64.dmg').cache,'no-cache')
  assert.ok(objects.get('node-desktop/latest/Blasto-Node-mac-arm64.dmg').args.includes(`attachment; filename="${names[0]}"`))
  assert.match(objects.get('node-desktop/v1.2.3/Blasto-Node-1.2.3-arm64.dmg').cache,/immutable/)
  // Installed apps find each file of the update from here.
  const feed = objects.get('node-desktop/latest-mac.yml'), {files,...rest} = yaml.parse(feed.body)
  assert.equal(feed.cache,'no-cache')
  assert.deepEqual(files.map(({url})=>url),['v1.2.3/' + zip,'v1.2.3/' + names[0]])
  assert.deepEqual([rest.version,rest.path,rest.sha512],[version,'v1.2.3/' + zip,sha512(zip)])
  for (const name of [zip,zip + '.blockmap']) assert.ok(objects.has('node-desktop/v1.2.3/' + name),name)
  for (const [name,files] of [['latest.yml',[exe]],['latest-linux.yml',[appImage,deb]]]) {
    const {path:first,files:listed} = yaml.parse(objects.get('node-desktop/' + name).body)
    assert.deepEqual([first,...listed.map(({url})=>url)],[files[0],...files].map(file=>'v1.2.3/' + file))
    for (const file of files) assert.ok(objects.has('node-desktop/v1.2.3/' + file),file)
  }
  // The checksums mark a complete version, the current links change only after it and the updates come last.
  assert.equal(uploads.indexOf('node-desktop/v1.2.3/SHA256SUMS'),uploads.length - 11)
  assert.deepEqual(uploads.slice(-3),feeds.map(name=>'node-desktop/' + name))
  assert.deepEqual([...objects.keys()].filter(name=>name.endsWith('.yml')),uploads.slice(-3))

  uploads.length = 0
  publish(dir,version,key,run)
  assert.deepEqual(uploads,[...Object.keys(latest(version)),'SHA256SUMS','SHA256SUMS.asc'].map(name=>'node-desktop/latest/' + name).concat(feeds.map(name=>'node-desktop/' + name)))

  uploads.length = 0
  fs.writeFileSync(path.join(dir,names[0]),'rebuilt')
  assert.throws(()=>publish(dir,version,key,run),/Checksum differs/)
  signChecksums(dir,env)
  assert.throws(()=>publish(dir,version,key,run),/already published with other files/)
  assert.deepEqual(uploads,[])
})

test('publishing stops on a wrong key, a missing package or a storage problem',linux,t=>{
  const {dir,env,uploads,run,key} = fixture(t)
  assert.throws(()=>publish(dir,version,'A'.repeat(40),run),/Unexpected signing key/)
  assert.throws(()=>publish(dir,version,'',run),/LINUX_GPG_FINGERPRINT/)
  assert.throws(()=>publish(dir,'../1.2.3',key,run),/Enter a version/)
  assert.throws(()=>publish(dir,version,key,()=>({ok:false,problem:'(AccessDenied)'})),/AccessDenied/)
  for (const [name,text,problem] of [['latest-mac.yml',update.replace('version: 1.2.3','version: 1.2.4'),/does not describe version 1\.2\.3/],
    ['latest-mac.yml',update.replaceAll(sha512(zip),sha512('other')),/wrong checksum for Blasto-Node-1\.2\.3-arm64\.zip/],
    ['latest.yml',describe(exe).replaceAll(sha512(exe),sha512('unsigned')),/latest\.yml has the wrong checksum/]]) {
    const before = fs.readFileSync(path.join(dir,name))
    fs.writeFileSync(path.join(dir,name),text)
    signChecksums(dir,env)
    assert.throws(()=>publish(dir,version,key,run),problem)
    fs.writeFileSync(path.join(dir,name),before)
  }
  fs.rmSync(path.join(dir,names[4]))
  signChecksums(dir,env)
  assert.throws(()=>publish(dir,version,key,run),/has no Blasto-Node-1\.2\.3-amd64\.deb/)
  assert.deepEqual(uploads,[])
})

test('the public links must serve the published files',async t=>{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'links-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  for (const name of [...names,'SHA256SUMS','SHA256SUMS.asc']) fs.writeFileSync(path.join(dir,name),name)
  const asked = []
  const answer = (url,extra = 0) => {
    asked.push(url)
    const name = path.posix.basename(url), source = latest(version)[name] || name
    return new Response(null,{headers:{'content-length':String(source.length + extra)}})
  }
  await checkLinks(dir,version,async url=>answer(url))
  assert.equal(asked[0],'https://downloads.blasto.dev/node-desktop/latest/Blasto-Node-mac-arm64.dmg')
  assert.equal(asked.length,7)
  await assert.rejects(checkLinks(dir,version,async url=>answer(url,1)),/does not serve/)
  await assert.rejects(checkLinks(dir,version,async()=>{ throw Error('ENOTFOUND') }),/custom domain/)
})

test('the linked names match the spec and only a started workflow publishes',()=>{
  const {downloads} = JSON.parse(fs.readFileSync('spec/service.blastospec','utf8')).distribution
  assert.deepEqual(downloads.latest,Object.keys(latest(version)).map(name=>'latest/' + name))
  const {on,permissions} = yaml.parse(fs.readFileSync('.github/workflows/publish-download.yml','utf8'))
  assert.deepEqual(Object.keys(on),['workflow_dispatch'])
  assert.deepEqual(permissions,{contents:'read'})
})
