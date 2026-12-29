const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {createHash} = require('node:crypto')
const {spawnSync} = require('node:child_process')
const {publicKeyName, verifyFiles} = require('./sign-linux')

const bucket = 'blasto-downloads'
const site = 'https://downloads.blasto.dev'
const folder = 'node-desktop'
// Blasto Vibe links to these names, so a new version needs no change there. Never rename one.
const latest = version => ({
  'Blasto-Node-mac-arm64.dmg':`Blasto-Node-${version}-arm64.dmg`,
  'Blasto-Node-mac-x64.dmg':`Blasto-Node-${version}-x64.dmg`,
  'Blasto-Node-windows-x64.exe':`Blasto-Node-${version}-x64.exe`,
  'Blasto-Node-linux-x64.AppImage':`Blasto-Node-${version}-x86_64.AppImage`,
  'Blasto-Node-linux-x64.deb':`Blasto-Node-${version}-amd64.deb`
})

// Installed apps read the file of their system to find an update.
const feeds = ['latest-mac.yml','latest.yml','latest-linux.yml']

// GitHub's Linux runners include the AWS CLI. R2 accepts it, and a key that reaches only this bucket works
// only through that interface.
function aws(...args) {
  const {status,error,stderr} = spawnSync('aws',['s3api',...args,'--bucket',bucket],{encoding:'utf8',stdio:['ignore','ignore','pipe'],
    env:{...process.env,AWS_DEFAULT_REGION:'auto',AWS_REQUEST_CHECKSUM_CALCULATION:'when_required',
      AWS_RESPONSE_CHECKSUM_VALIDATION:'when_required'}})
  if (error) throw error
  return {ok:status === 0,problem:stderr}
}
function put(run,key,file,cache,...options) {
  const {ok,problem} = run('put-object','--key',key,'--body',file,'--cache-control',cache,
    '--content-type','application/octet-stream',...options)
  if (!ok) throw Error('Could not upload ' + key + '\n' + problem)
  console.log('Uploaded ' + key)
}
// The checksums are the last file of a version, so finding them means that the version is complete.
const checksums = ['SHA256SUMS','SHA256SUMS.asc']
function published(run,key) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'published-'))
  const file = path.join(dir,'SHA256SUMS')
  try {
    const {ok,problem} = run('get-object','--key',key,file)
    if (ok) return fs.readFileSync(file,'utf8')
    if (problem.includes('(NoSuchKey)')) return null
    throw Error('Could not read ' + key + '\n' + problem)
  } finally { fs.rmSync(dir,{recursive:true,force:true}) }
}

function checkRelease(dir,version,fingerprint) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('Enter a version such as 1.0.0')
  if (!fingerprint) throw Error('Missing: LINUX_GPG_FINGERPRINT.')
  const sums = path.join(dir,'SHA256SUMS')
  verifyFiles([sums],path.join(dir,publicKeyName),fingerprint.trim().toUpperCase())
  const listed = fs.readFileSync(sums,'utf8').trim().split('\n').map(line=>line.split('  '))
  for (const [digest,name] of listed)
    if (path.basename(name) !== name || createHash('sha256').update(fs.readFileSync(path.join(dir,name))).digest('hex') !== digest)
      throw Error('Checksum differs for ' + name)
  const names = listed.map(([,name])=>name)
  for (const name of [...Object.values(latest(version)),...feeds])
    if (!names.includes(name)) throw Error('The release has no ' + name)
  return names.filter(name=>!name.endsWith('.yml'))
}
// Points an update file at the folder of its version. Installed apps find it next to the version folders.
function updateFeed(dir,version,feed) {
  const text = fs.readFileSync(path.join(dir,feed),'utf8')
  const files = [...text.matchAll(/^ *- url: (\S+)\s+sha512: (?:>-\s+)?(\S+)/gm)]
  if (!files.length || !text.split('\n').includes('version: ' + version)) throw Error(`${feed} does not describe version ${version}`)
  for (const [,name,sha512] of files)
    // Notarization changes a disk image after its entry is written. Updates use the ZIP.
    if (!name.endsWith('.dmg') && createHash('sha512').update(fs.readFileSync(path.join(dir,name))).digest('base64') !== sha512)
      throw Error(`${feed} has the wrong checksum for ${name}`)
  return text.replace(/^( *(?:- url|path): )(?=\S+$)/gm,`$1v${version}/`)
}

function publish(dir,version,fingerprint,run = aws) {
  const names = checkRelease(dir,version,fingerprint)
  const updates = feeds.map(feed=>[feed,updateFeed(dir,version,feed)])
  const base = `${folder}/v${version}/`
  const existing = published(run,base + 'SHA256SUMS')
  if (existing === null)
    for (const name of [...names,'SHA256SUMS.asc','SHA256SUMS'])
      put(run,base + name,path.join(dir,name),'public, max-age=31536000, immutable')
  else if (existing !== fs.readFileSync(path.join(dir,'SHA256SUMS'),'utf8'))
    throw Error(`Version ${version} is already published with other files. Release a new version instead.`)
  for (const [name,source] of Object.entries(latest(version)))
    // A download keeps the name of its version, which is the name in the checksums.
    put(run,`${folder}/latest/${name}`,path.join(dir,source),'no-cache','--content-disposition',`attachment; filename="${source}"`)
  for (const name of checksums) put(run,`${folder}/latest/${name}`,path.join(dir,name),'no-cache')
  // These offer the version to installed apps, so they come last.
  const work = fs.mkdtempSync(path.join(os.tmpdir(),'feed-'))
  try {
    for (const [feed,update] of updates) {
      fs.writeFileSync(path.join(work,feed),update)
      put(run,`${folder}/${feed}`,path.join(work,feed),'no-cache')
    }
  } finally { fs.rmSync(work,{recursive:true,force:true}) }
}

// Asks the public address for each file, as a customer's browser would.
async function checkLinks(dir,version,request = fetch) {
  for (const [name,source] of [...Object.entries(latest(version)),...checksums.map(name=>[name,name])]) {
    const url = `${site}/${folder}/latest/${name}`
    let answer
    try { answer = await request(url,{method:'HEAD',redirect:'error',headers:{'accept-encoding':'identity'}}) }
    catch { throw Error(`${site} does not answer. Connect it to the ${bucket} bucket as a custom domain.`) }
    const size = Number(answer.headers.get('content-length'))
    if (!answer.ok || size !== fs.statSync(path.join(dir,source)).size) throw Error(`${url} does not serve ${source}`)
    console.log('Available at ' + url)
  }
}
module.exports = {latest,publish,updateFeed,checkLinks}

if (require.main === module) {
  const [dir,version] = process.argv.slice(2)
  ;(async()=>{
    publish(dir,version,process.env.LINUX_GPG_FINGERPRINT)
    await checkLinks(dir,version)
  })().catch(error=>{
    console.error(error.message)
    process.exitCode = 1
  })
}
