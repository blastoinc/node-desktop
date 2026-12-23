const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {createHash} = require('node:crypto')
const {execFileSync} = require('node:child_process')
const yaml = require('yaml')
const check = require('../scripts/check-signing')
const {signPackages} = require('../scripts/sign-linux')
const windows = require('../scripts/windows-signing')

const id = '00000000-0000-0000-0000-000000000000'
const complete = {
  darwin:{CSC_LINK:'cert',CSC_KEY_PASSWORD:'secret',APPLE_ID:'a@example.org',APPLE_APP_SPECIFIC_PASSWORD:'secret',APPLE_TEAM_ID:'ABCDE12345'},
  linux:{LINUX_GPG_PRIVATE_KEY:'-----BEGIN PGP PRIVATE KEY BLOCK-----',LINUX_GPG_PASSPHRASE:'secret',LINUX_GPG_FINGERPRINT:'A'.repeat(40)},
  win32:{AZURE_SIGNING_ENDPOINT:'https://eus.codesigning.azure.net',AZURE_SIGNING_ACCOUNT:'account',AZURE_CERTIFICATE_PROFILE:'profile',
    AZURE_CLIENT_ID:id,AZURE_TENANT_ID:id,AZURE_SUBSCRIPTION_ID:id,AZURE_SIGNER_NAME:'Publisher'}
}
function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'sign-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  return dir
}

test('signing requires every credential and never prints values',()=>{
  for (const [platform,env] of Object.entries(complete)) {
    check(platform,env)
    for (const name of Object.keys(env))
      assert.throws(()=>check(platform,{...env,[name]:''}),error=>error.message.includes('Missing: ' + name + '.'))
  }
  assert.throws(()=>check('win32',{...complete.win32,AZURE_SIGNING_ENDPOINT:'http://private.example'}),error=>
    error.message.includes('Invalid format: AZURE_SIGNING_ENDPOINT.') && !error.message.includes('private.example'))
})

test('signing is off by default and separate from CI',()=>{
  const read = file=>yaml.parse(fs.readFileSync(file,'utf8'))
  const {on,jobs} = read('.github/workflows/release.yml')
  assert.deepEqual(Object.keys(on),['workflow_dispatch'])
  assert.equal(on.workflow_dispatch.inputs.sign.default,false)
  assert.equal(on.workflow_dispatch.inputs.draft_release.default,false)
  for (const step of jobs.package.steps)
    if (/secrets\.|vars\./.test(JSON.stringify(step))) assert.match(step.if,/^inputs\.sign && /)
  assert.doesNotMatch(fs.readFileSync('.github/workflows/ci.yml','utf8'),/secrets\.|vars\./)
  assert.equal(read('electron-builder.yml').forceCodeSigning,undefined)
  assert.equal(read('electron-builder.signed.yml').forceCodeSigning,true)
})

test('Linux signatures verify against the exported public key',{skip:process.platform !== 'linux'},t=>{
  const dir = temp(t)
  const home = path.join(dir,'home')
  fs.mkdirSync(home,{mode:0o700})
  const gpg = (...args)=>execFileSync('gpg',['--homedir',home,'--batch','--pinentry-mode','loopback','--passphrase','secret',...args],
    {encoding:'utf8',stdio:['ignore','pipe','ignore']})
  gpg('--quick-gen-key','Blasto Node test','ed25519','sign','1d')
  const env = {
    LINUX_GPG_PRIVATE_KEY:gpg('--armor','--export-secret-keys'),
    LINUX_GPG_PASSPHRASE:'secret',
    LINUX_GPG_FINGERPRINT:gpg('--with-colons','--list-keys').match(/^fpr:+([0-9A-F]+):/m)[1]
  }
  execFileSync('gpgconf',['--homedir',home,'--kill','all'])
  const file = path.join(dir,'Blasto-Node-1.0.0-amd64.deb')
  fs.writeFileSync(file,'package')
  const files = signPackages([file],dir,env)
  assert.deepEqual(files.map(f=>path.basename(f)),['Blasto-Node-1.0.0-amd64.deb.asc','Blasto-Node-signing-key.asc'])
  assert.doesNotMatch(fs.readFileSync(files[1],'utf8'),/PRIVATE KEY/)
  assert.throws(()=>signPackages([file],dir,{...env,LINUX_GPG_PASSPHRASE:'wrong'}))
  assert.throws(()=>signPackages([file],dir,{...env,LINUX_GPG_FINGERPRINT:'A'.repeat(40)}))
})

test('Windows build embeds signed copies and refreshes installer metadata',async t=>{
  const dir = temp(t)
  t.after(()=>delete process.env.WINDOWS_SIGNING_STAGE)
  const staged = path.join(dir,'signing')
  const file = path.join(dir,'Blasto-Node-1.0.0-x64.__uninstaller.exe')
  fs.writeFileSync(file,'unsigned')
  await assert.rejects(windows.sign({path:file},null,staged),/WINDOWS_SIGNING_STAGE/)
  process.env.WINDOWS_SIGNING_STAGE='embed'
  await assert.rejects(windows.sign({path:file},null,staged),/ENOENT/)
  process.env.WINDOWS_SIGNING_STAGE='collect'
  await windows.sign({path:file},null,staged)
  await windows.sign({path:path.join(dir,'Blasto Node.exe')},null,staged)
  assert.deepEqual(fs.readdirSync(staged),[path.basename(file)])
  fs.writeFileSync(path.join(staged,path.basename(file)),'signed')
  process.env.WINDOWS_SIGNING_STAGE='embed'
  await windows.sign({path:file},null,staged)
  assert.equal(fs.readFileSync(file,'utf8'),'signed')

  const name = 'Blasto-Node-1.0.0-x64.exe'
  fs.writeFileSync(path.join(dir,name),'signed installer')
  fs.writeFileSync(path.join(dir,name + '.blockmap'),'stale')
  fs.writeFileSync(path.join(dir,'latest.yml'),`version: 1.0.0\nfiles:\n  - url: ${name}\n    sha512: old\n    size: 1\npath: ${name}\nsha512: old\nreleaseDate: '2026-01-01T00:00:00.000Z'\n`)
  windows.refresh(dir)
  const manifest = fs.readFileSync(path.join(dir,'latest.yml'),'utf8')
  const sha512 = createHash('sha512').update('signed installer').digest('base64')
  assert.deepEqual(yaml.parse(manifest),{version:'1.0.0',files:[{url:name,sha512,size:16}],path:name,sha512,releaseDate:'2026-01-01T00:00:00.000Z'})
  assert.match(manifest,/releaseDate: '/)
  assert.equal(fs.existsSync(path.join(dir,name + '.blockmap')),false)
})
