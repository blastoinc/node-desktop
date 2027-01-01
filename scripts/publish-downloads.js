// Checks a signed release before the workflow publishes it, and its public links afterwards. docs/DESKTOP_RELEASE.md
// explains the steps.
const fs = require('node:fs')
const path = require('node:path')
const {createHash} = require('node:crypto')
const {setTimeout:wait} = require('node:timers/promises')
const {publicKeyName, verifyFiles} = require('./sign-linux')

const site = 'https://github.com/blastoinc/node-desktop/releases'
// Each release also holds its packages under these names. blasto.dev and Blasto Vibe link to them, so a new version
// needs no change there. Never rename one.
const latest = version => ({
  'Blasto-Node-mac-arm64.dmg':`Blasto-Node-${version}-arm64.dmg`,
  'Blasto-Node-mac-x64.dmg':`Blasto-Node-${version}-x64.dmg`,
  'Blasto-Node-windows-x64.exe':`Blasto-Node-${version}-x64.exe`,
  'Blasto-Node-linux-x64.AppImage':`Blasto-Node-${version}-x86_64.AppImage`,
  'Blasto-Node-linux-x64.deb':`Blasto-Node-${version}-amd64.deb`
})
// Installed apps read the file of their system to find an update.
const feeds = ['latest-mac.yml','latest.yml','latest-linux.yml']
const checksums = ['SHA256SUMS','SHA256SUMS.asc']
const digest = (file,algorithm = 'sha256',encoding = 'hex')=>createHash(algorithm).update(fs.readFileSync(file)).digest(encoding)

function requireVersion(version) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('Enter a version such as 1.0.0')
}
// Runs before the checksums are signed, because they have to cover the copies too.
function addCopies(dir,version) {
  requireVersion(version)
  for (const [name,source] of Object.entries(latest(version))) {
    if (!fs.existsSync(path.join(dir,source))) throw Error('The release has no ' + source)
    fs.copyFileSync(path.join(dir,source),path.join(dir,name))
  }
}
function checkFeed(dir,version,feed) {
  const text = fs.readFileSync(path.join(dir,feed),'utf8')
  const files = [...text.matchAll(/^ *- url: (\S+)\s+sha512: (?:>-\s+)?(\S+)/gm)]
  if (!files.length || !text.split('\n').includes('version: ' + version)) throw Error(`${feed} does not describe version ${version}`)
  for (const [,name,sha512] of files) {
    if (path.basename(name) !== name || !fs.existsSync(path.join(dir,name))) throw Error(`${feed} names ${name}, which is not in the release`)
    // Notarization changes a disk image after its entry is written. Updates use the ZIP.
    if (!name.endsWith('.dmg') && digest(path.join(dir,name),'sha512','base64') !== sha512)
      throw Error(`${feed} has the wrong checksum for ${name}`)
  }
}
/** Refuses a release unless the release key signed every file in it, the copies match and the update files are right. */
function checkRelease(dir,version,fingerprint) {
  requireVersion(version)
  if (!fingerprint) throw Error('Missing: LINUX_GPG_FINGERPRINT.')
  const sums = path.join(dir,'SHA256SUMS')
  verifyFiles([sums],path.join(dir,publicKeyName),fingerprint.trim().toUpperCase())
  const listed = new Map(fs.readFileSync(sums,'utf8').trim().split('\n').map(line=>line.split('  ').reverse()))
  for (const [name,hash] of listed)
    if (path.basename(name) !== name || !fs.existsSync(path.join(dir,name)) || digest(path.join(dir,name)) !== hash)
      throw Error('Checksum differs for ' + name)
  for (const name of [...Object.values(latest(version)),...feeds])
    if (!listed.has(name)) throw Error('The release has no ' + name)
  for (const [name,source] of Object.entries(latest(version))) {
    if (!listed.has(name)) throw Error(`This release was signed without ${name}, which the download links need. ` +
      'Build and sign a new version with Desktop release. A signed release is never changed.')
    if (listed.get(name) !== listed.get(source)) throw Error(`${name} is not a copy of ${source}`)
  }
  for (const name of fs.readdirSync(dir))
    if (!listed.has(name) && !checksums.includes(name)) throw Error('SHA256SUMS does not list ' + name)
  for (const feed of feeds) checkFeed(dir,version,feed)
}

/** Asks the public address for each file without signing in, as a customer's browser would. */
async function checkLinks(dir,version,{request = fetch,tries = 6,pause = 10000} = {}) {
  const check = async name=>{
    const file = path.join(dir,name), url = `${site}/latest/download/${name}`
    // The small files say which version is current, so their contents have to match.
    const small = !(name in latest(version))
    const answer = await request(url,{method:small ? 'GET' : 'HEAD',headers:{'accept-encoding':'identity'}})
    if (!answer.ok) throw Error(`${url} answers ${answer.status}`)
    const same = small ? Buffer.from(await answer.arrayBuffer()).equals(fs.readFileSync(file))
      : Number(answer.headers.get('content-length')) === fs.statSync(file).size
    if (!same) throw Error(`${url} does not serve version ${version}`)
    console.log('Available at ' + url)
  }
  for (const name of [...Object.keys(latest(version)),...checksums,...feeds])
    for (let left = tries;;) {
      try { await check(name); break }
      catch (err) {
        // GitHub can take a moment to move its latest links.
        if (!--left) throw Error(err.message + '. The release is published, but this download does not work. ' +
          'Check that the repository is public and that this release is marked as the latest one.')
        await wait(pause)
      }
    }
}
module.exports = {site,latest,feeds,addCopies,checkRelease,checkLinks}

if (require.main === module) {
  const [command,dir,version] = process.argv.slice(2)
  const run = {copies:addCopies,verify:()=>checkRelease(dir,version,process.env.LINUX_GPG_FINGERPRINT),links:()=>checkLinks(dir,version)}[command]
  ;(async()=>{
    if (!run || !version) throw Error('Usage: node scripts/publish-downloads.js copies|verify|links <dir> <version>')
    await run(dir,version)
  })().catch(error=>{
    console.error(error.message)
    process.exitCode = 1
  })
}
