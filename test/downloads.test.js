const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {execFileSync} = require('node:child_process')
const {createHash} = require('node:crypto')
const {site,latest,feeds,addCopies,checkRelease,checkLinks} = require('../scripts/publish-downloads')
const {bridge} = require('../scripts/bridge-old-updates')
const {signChecksums} = require('../scripts/sign-linux')

const version = '1.2.3'
const copies = latest(version)
const names = Object.values(copies)
const zip = 'Blasto-Node-1.2.3-arm64.zip'
const [dmg,,exe,appImage,deb] = names
const sha512 = text=>createHash('sha512').update(text).digest('base64')
// Like electron-builder writes it.
const describe = (...files)=>`version: ${version}\nfiles:\n` + files.map(([name,text = name])=>
  `  - url: ${name}\n    sha512: ${sha512(text)}\n    size: ${text.length}\n`).join('') +
  `path: ${files[0][0]}\nsha512: ${sha512(files[0][0])}\nreleaseDate: '2026-12-27T23:26:14.844Z'\n`

// A signed release like the one Desktop release saves in the draft.
function fixture(t,{withCopies = true} = {}) {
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
  // Notarization changed the disk image after its entry was written.
  fs.writeFileSync(path.join(dir,'latest-mac.yml'),describe([zip],[dmg,'before']))
  fs.writeFileSync(path.join(dir,'latest.yml'),describe([exe]))
  fs.writeFileSync(path.join(dir,'latest-linux.yml'),describe([appImage],[deb]))
  if (withCopies) addCopies(dir,version)
  const sign = ()=>signChecksums(dir,env)
  // The package job exports the public key first, so the list covers it. Here the first run does.
  sign()
  sign()
  return {root,dir,sign,key:env.LINUX_GPG_FINGERPRINT}
}
const linux = {skip:process.platform !== 'linux'}

test('a release holds a signed copy of each package under the name of its download link',linux,t=>{
  const {dir,key} = fixture(t)
  checkRelease(dir,version,key)
  const sums = fs.readFileSync(path.join(dir,'SHA256SUMS'),'utf8')
  for (const [name,source] of Object.entries(copies)) {
    assert.equal(fs.readFileSync(path.join(dir,name),'utf8'),source)
    assert.ok(sums.includes('  ' + name + '\n'),name)
  }
})
test('copies need a finished build of that version',t=>{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'copies-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  assert.throws(()=>addCopies(dir,version),/has no Blasto-Node-1\.2\.3-arm64\.dmg/)
  assert.throws(()=>addCopies(dir,'../1.2.3'),/Enter a version/)
})
test('publishing refuses a draft that was signed before the copies existed',linux,t=>{
  const {dir,key} = fixture(t,{withCopies:false})
  assert.throws(()=>checkRelease(dir,version,key),/signed without Blasto-Node-mac-arm64\.dmg.*Build and sign a new version/)
  // Adding the files afterwards does not help, because the signature does not cover them.
  addCopies(dir,version)
  assert.throws(()=>checkRelease(dir,version,key),/signed without/)
})
test('publishing refuses a wrong key, a changed file, an extra file and a missing package',linux,t=>{
  const {dir,sign,key} = fixture(t)
  const check = ()=>checkRelease(dir,version,key)
  assert.throws(()=>checkRelease(dir,version,'A'.repeat(40)),/Unexpected signing key/)
  assert.throws(()=>checkRelease(dir,version,''),/LINUX_GPG_FINGERPRINT/)
  assert.throws(()=>checkRelease(dir,'../1.2.3',key),/Enter a version/)

  fs.writeFileSync(path.join(dir,exe),'rebuilt')
  assert.throws(check,/Checksum differs for Blasto-Node-1\.2\.3-x64\.exe/)
  sign()
  assert.throws(check,/Blasto-Node-windows-x64\.exe is not a copy of Blasto-Node-1\.2\.3-x64\.exe/)
  fs.writeFileSync(path.join(dir,exe),exe)
  sign()
  check()

  fs.writeFileSync(path.join(dir,'extra.exe'),'extra')
  assert.throws(check,/SHA256SUMS does not list extra\.exe/)
  fs.rmSync(path.join(dir,'extra.exe'))
  fs.appendFileSync(path.join(dir,'SHA256SUMS'),'0'.repeat(64) + '  other\n')
  assert.throws(check,/signature|gpg/i)
  sign()
  fs.rmSync(path.join(dir,deb))
  assert.throws(check,/Checksum differs for Blasto-Node-1\.2\.3-amd64\.deb/)
  sign()
  assert.throws(check,/has no Blasto-Node-1\.2\.3-amd64\.deb/)
})
test('publishing refuses update files that installed apps could not use',linux,t=>{
  const {dir,sign,key} = fixture(t)
  for (const [name,text,problem] of [
    ['latest-mac.yml',describe([zip]).replace('version: 1.2.3','version: 1.2.4'),/does not describe version 1\.2\.3/],
    ['latest-mac.yml',describe([zip,'other']),/wrong checksum for Blasto-Node-1\.2\.3-arm64\.zip/],
    ['latest.yml',describe([exe,'unsigned']),/latest\.yml has the wrong checksum/],
    ['latest.yml',describe(['Blasto-Node-1.2.2-x64.exe']),/names Blasto-Node-1\.2\.2-x64\.exe, which is not in the release/],
    ['latest-linux.yml','version: 1.2.3\n',/does not describe version/]]) {
    const before = fs.readFileSync(path.join(dir,name))
    fs.writeFileSync(path.join(dir,name),text)
    sign()
    assert.throws(()=>checkRelease(dir,version,key),problem)
    fs.writeFileSync(path.join(dir,name),before)
  }
  sign()
  checkRelease(dir,version,key)
})

test('the public links must serve the published files',async t=>{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'links-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  for (const name of [...Object.keys(copies),'SHA256SUMS','SHA256SUMS.asc',...feeds]) fs.writeFileSync(path.join(dir,name),name)
  const asked = []
  const answer = async(url,{method})=>{
    asked.push(method + ' ' + url)
    const name = path.posix.basename(url)
    return new Response(method === 'HEAD' ? null : name,{headers:{'content-length':String(name.length)}})
  }
  await checkLinks(dir,version,{request:answer})
  assert.equal(asked[0],'HEAD https://github.com/blastoinc/node-desktop/releases/latest/download/Blasto-Node-mac-arm64.dmg')
  assert.equal(asked.length,10)
  assert.ok(asked.includes('GET https://github.com/blastoinc/node-desktop/releases/latest/download/latest-mac.yml'))
  // GitHub can take a moment to move the links.
  let tries = 0
  await checkLinks(dir,version,{pause:0,request:(...args)=>++tries === 1 ? new Response(null,{status:404}) : answer(...args)})
  const fast = {tries:2,pause:0}
  await assert.rejects(checkLinks(dir,version,{...fast,request:async()=>new Response(null,{status:404})}),/answers 404.*repository is public/)
  await assert.rejects(checkLinks(dir,version,{...fast,request:async()=>{ throw Error('ENOTFOUND') }}),/ENOTFOUND/)
  // The links still lead to the version before.
  await assert.rejects(checkLinks(dir,version,{...fast,request:async(url,options)=>options.method === 'HEAD' ? answer(url,options) : new Response('older')}),
    /SHA256SUMS does not serve version 1\.2\.3/)
  await assert.rejects(checkLinks(dir,version,{...fast,request:async()=>new Response(null,{headers:{'content-length':'1'}})}),/does not serve version/)
})

test('versions 1.0.x find a GitHub release through the old address',linux,t=>{
  const {root,dir,key} = fixture(t), out = path.join(root,'bridge')
  bridge(dir,version,out,key)
  assert.deepEqual(fs.readdirSync(out,{recursive:true}).sort(),[...feeds,'v1.2.3',path.join('v1.2.3','SHA256SUMS'),path.join('v1.2.3','SHA256SUMS.asc')].sort())
  const release = `${site}/download/v1.2.3/`
  for (const [feed,files] of [['latest-mac.yml',[zip,dmg]],['latest.yml',[exe]],['latest-linux.yml',[appImage,deb]]]) {
    const text = fs.readFileSync(path.join(out,feed),'utf8')
    const found = [...text.matchAll(/^ *(?:- url|path): (\S+)$/gm)].map(([,url])=>url)
    assert.deepEqual(found,[...files,files[0]].map(name=>release + name))
    // This is how electron-updater resolves each name against the address of the installed app.
    assert.equal(new URL(found[0],'https://downloads.blasto.dev/node-desktop/').href,release + files[0])
    assert.equal(text.replaceAll(release,''),fs.readFileSync(path.join(dir,feed),'utf8'))
  }
  // Installed apps check the package with the list and its signature from the old address.
  for (const name of ['SHA256SUMS','SHA256SUMS.asc'])
    assert.deepEqual(fs.readFileSync(path.join(out,'v1.2.3',name)),fs.readFileSync(path.join(dir,name)))
  fs.writeFileSync(path.join(dir,exe),'changed')
  assert.throws(()=>bridge(dir,version,path.join(root,'other'),key),/Checksum differs/)
  assert.equal(fs.existsSync(path.join(root,'other')),false)
})

test('the linked names match the spec and only a started workflow publishes',()=>{
  const {downloads} = JSON.parse(fs.readFileSync('spec/service.blastospec','utf8')).distribution
  assert.deepEqual(downloads.latest,Object.keys(copies))
  assert.equal(downloads.address,site + '/latest/download/')
  const read = name=>fs.readFileSync(`.github/workflows/${name}.yml`,'utf8')
  const workflow = read('publish-download')
  assert.match(workflow,/^on:\n  workflow_dispatch:\n(?: {4,}.*\n)+\S/m)
  assert.match(workflow,/^permissions:\n(?:  #.*\n)?  contents: write\n\S/m)
  // The checks come first, then the release becomes public, then the links are tried.
  const steps = ['--jq .private','gh release download','publish-downloads.js verify','gh release edit','publish-downloads.js links'].map(text=>workflow.indexOf(text))
  assert.ok(steps.every((at,i)=>at > (steps[i - 1] ?? 0)),String(steps))
  assert.match(workflow,/--draft=false --prerelease=false --latest/)
  assert.doesNotMatch(workflow + read('release'),/\baws\b|R2_|secrets\.\w*TOKEN/)
  const release = read('release')
  assert.ok(release.indexOf('publish-downloads.js copies') < release.indexOf('sign-linux'),'copies come before the signature')
})
