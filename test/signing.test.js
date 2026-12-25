const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {createHash} = require('node:crypto')
const {execFileSync} = require('node:child_process')
const yaml = require('yaml')
const check = require('../scripts/check-signing')
const prepare = require('../scripts/prepare-macos-signing')
const {signPackages, signChecksums, publicKeyName} = require('../scripts/sign-linux')
const windows = require('../scripts/windows-signing')

const id = '00000000-0000-0000-0000-000000000000'
const complete = {
  darwin:{MACOS_CERTIFICATE_P12:'cert',MACOS_CERTIFICATE_PASSWORD:'secret',
    APPLE_API_KEY_P8:'-----BEGIN PRIVATE KEY-----\nkey\n-----END PRIVATE KEY-----',
    APPLE_API_KEY_ID:'ABCDE12345',APPLE_API_ISSUER_ID:id,APPLE_TEAM_ID:'ABCDE12345'},
  linux:{LINUX_GPG_PRIVATE_KEY:'-----BEGIN PGP PRIVATE KEY BLOCK-----',LINUX_GPG_PASSPHRASE:'secret',LINUX_GPG_FINGERPRINT:'A'.repeat(40)},
  win32:{AZURE_SIGNING_ENDPOINT:'https://eus.codesigning.azure.net',AZURE_SIGNING_ACCOUNT:'account',AZURE_CERTIFICATE_PROFILE:'profile',
    AZURE_CLIENT_ID:id,AZURE_TENANT_ID:id,AZURE_SUBSCRIPTION_ID:id}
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
  check('win32',{...complete.win32,AZURE_SIGNER_NAME:'Publisher'})
  check('win32',complete.win32)
  assert.throws(()=>check('win32',{...complete.win32,AZURE_SIGNING_ENDPOINT:'http://private.example'}),error=>
    error.message.includes('Invalid format: AZURE_SIGNING_ENDPOINT.') && !error.message.includes('private.example'))
})

test('macOS signing maps uniform secrets onto electron-builder without printing them',t=>{
  const dir = temp(t)
  const mapped = prepare(complete.darwin, dir)
  assert.equal(mapped.CSC_LINK,'cert')
  assert.equal(mapped.CSC_KEY_PASSWORD,'secret')
  assert.equal(mapped.APPLE_API_KEY_ID,'ABCDE12345')
  assert.equal(mapped.APPLE_API_ISSUER,id)
  assert.equal(mapped.APPLE_TEAM_ID,'ABCDE12345')
  assert.equal(fs.readFileSync(mapped.APPLE_API_KEY,'utf8').includes('BEGIN PRIVATE KEY'),true)
})

test('release signing fails closed and CI stays unsigned',()=>{
  const read = file=>yaml.parse(fs.readFileSync(file,'utf8'))
  const release = fs.readFileSync('.github/workflows/release.yml','utf8')
  const {on,jobs} = read('.github/workflows/release.yml')
  assert.deepEqual(Object.keys(on).sort(),['push','workflow_dispatch'])
  assert.deepEqual(on.push.tags,['v*'])
  assert.equal(on.workflow_dispatch.inputs.sign,undefined)
  assert.equal(on.workflow_dispatch.inputs.draft_release.default,false)
  assert.match(release,/node scripts\/check-signing\.js/)
  assert.match(release,/MACOS_CERTIFICATE_P12/)
  assert.match(release,/MACOS_CERTIFICATE_PASSWORD/)
  assert.match(release,/APPLE_API_KEY_P8/)
  assert.match(release,/vars\.APPLE_API_KEY_ID/)
  assert.match(release,/vars\.APPLE_API_ISSUER_ID/)
  assert.match(release,/vars\.APPLE_TEAM_ID/)
  assert.match(release,/LINUX_GPG_PRIVATE_KEY/)
  assert.match(release,/LINUX_GPG_PASSPHRASE/)
  assert.match(release,/LINUX_GPG_FINGERPRINT/)
  assert.match(release,/vars\.AZURE_CLIENT_ID/)
  assert.match(release,/vars\.AZURE_TENANT_ID/)
  assert.match(release,/vars\.AZURE_SUBSCRIPTION_ID/)
  assert.match(release,/vars\.AZURE_SIGNING_ENDPOINT/)
  assert.match(release,/vars\.AZURE_SIGNING_ACCOUNT/)
  assert.match(release,/vars\.AZURE_CERTIFICATE_PROFILE/)
  assert.match(release,/secrets\.AZURE_SIGNER_NAME/)
  assert.match(release,/SHA256SUMS\.asc/)
  assert.match(release,/blasto-release-key\.asc/)
  assert.match(release,/scripts\/verify-macos\.sh/)
  assert.match(release,/timestamp-rfc3161: http:\/\/timestamp\.acs\.microsoft\.com/)
  assert.match(release,/file-digest: SHA256/)
  assert.match(release,/timestamp-digest: SHA256/)
  assert.doesNotMatch(release,/MAC_CERTIFICATE|MAC_PASSWORD|APPLE_APP_SPECIFIC_PASSWORD|CSC_LINK/)
  assert.doesNotMatch(release,/environment:/)
  assert.doesNotMatch(release,/secrets\.AZURE_CLIENT_ID|secrets\.AZURE_TENANT_ID|secrets\.AZURE_SUBSCRIPTION_ID/)
  assert.doesNotMatch(release,/secrets\.AZURE_SIGNING_ENDPOINT|secrets\.AZURE_SIGNING_ACCOUNT|secrets\.AZURE_CERTIFICATE_PROFILE/)
  assert.doesNotMatch(release,/secrets\.APPLE_API_KEY_ID|secrets\.APPLE_API_ISSUER_ID|secrets\.APPLE_TEAM_ID/)
  assert.doesNotMatch(release,/npm run build\n/)
  assert.equal(jobs.package.steps.some(step=>step.run === 'npm run build'),false)
  assert.doesNotMatch(fs.readFileSync('.github/workflows/ci.yml','utf8'),/secrets\.|vars\./)
  assert.equal(read('electron-builder.yml').forceCodeSigning,undefined)
  assert.equal(read('electron-builder.signed.yml').forceCodeSigning,true)
  assert.equal(read('electron-builder.yml').mac.hardenedRuntime,true)
  assert.equal(read('electron-builder.signed.yml').mac.notarize,true)
  assert.equal(read('electron-builder.yml').dmg,undefined)
  assert.equal(read('electron-builder.signed.yml').dmg.sign,true)
  const macos = fs.readFileSync('scripts/verify-macos.sh','utf8')
  assert.match(macos,/codesign --verify --deep --strict/)
  assert.match(macos,/xcrun stapler validate "\$app"/)
  assert.match(macos,/xcrun stapler validate "\$dmg"/)
  assert.match(macos,/spctl --assess/)
  const windowsVerify = fs.readFileSync('scripts/verify-windows.ps1','utf8')
  assert.match(windowsVerify,/Status -ne 'Valid'/)
  assert.match(windowsVerify,/TimeStamperCertificate/)
  assert.match(windowsVerify,/AZURE_SIGNER_NAME/)
  assert.match(fs.readFileSync('scripts/notarize-macos.js','utf8'),/stapler', 'staple'/)
  assert.match(fs.readFileSync('scripts/build-signed.js','utf8'),/notarize-macos\.js/)
  assert.equal(JSON.parse(fs.readFileSync('spec/service.blastospec','utf8')).signing.docs,'docs/CODE_SIGNING.md')
  assert.match(fs.readFileSync('docs/CODE_SIGNING.md','utf8'),/APPLE_TEAM_ID/)
  assert.doesNotMatch(fs.readFileSync('docs/CODE_SIGNING.md','utf8'),/\u2014/)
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
  assert.deepEqual(files.map(f=>path.basename(f)),['Blasto-Node-1.0.0-amd64.deb.asc',publicKeyName])
  assert.equal(publicKeyName,'blasto-release-key.asc')
  assert.doesNotMatch(fs.readFileSync(files[1],'utf8'),/PRIVATE KEY/)
  const checksums = signChecksums(dir,env)
  assert.deepEqual(checksums.map(f=>path.basename(f)),['SHA256SUMS','SHA256SUMS.asc',publicKeyName])
  assert.match(fs.readFileSync(checksums[0],'utf8'),/Blasto-Node-1\.0\.0-amd64\.deb/)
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
