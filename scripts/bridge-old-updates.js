// Versions 1.0.x look for updates at https://downloads.blasto.dev/node-desktop/. This writes the files that lead them to
// one GitHub Release. docs/DESKTOP_RELEASE.md explains when and where to upload them by hand.
const fs = require('node:fs')
const path = require('node:path')
const {feeds,site,checkRelease} = require('./publish-downloads')

// The updater resolves each address against the old one, so a full address wins.
function bridge(dir,version,out,fingerprint) {
  checkRelease(dir,version,fingerprint)
  fs.mkdirSync(path.join(out,'v' + version),{recursive:true})
  for (const feed of feeds)
    fs.writeFileSync(path.join(out,feed),fs.readFileSync(path.join(dir,feed),'utf8')
      .replace(/^( *(?:- url|path): )(?=\S+$)/gm,`$1${site}/download/v${version}/`))
  // Installed Windows and Linux apps read the signed checksums from the old address as well.
  for (const name of ['SHA256SUMS','SHA256SUMS.asc']) fs.copyFileSync(path.join(dir,name),path.join(out,'v' + version,name))
}
module.exports = {bridge}

if (require.main === module) {
  try {
    const [dir,version,out] = process.argv.slice(2)
    if (!out) throw Error('Usage: node scripts/bridge-old-updates.js <release dir> <version> <out dir>')
    bridge(dir,version,out,process.env.LINUX_GPG_FINGERPRINT)
    console.log('Wrote five files to ' + out)
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
