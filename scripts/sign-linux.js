const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {execFileSync} = require('node:child_process')
const check = require('./check-signing')
const {signed} = require('../src/main/release-signature')

const publicKeyName = 'blasto-release-key.asc'

function withKeyring(run) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(),'gpg-'))
  const gpg = (args, input = '') => execFileSync('gpg',['--homedir',home,'--batch','--no-tty',...args],
    {input,encoding:'utf8',stdio:['pipe','pipe','inherit']})
  try { return run(gpg) }
  finally {
    try { execFileSync('gpgconf',['--homedir',home,'--kill','all'],{stdio:'ignore'}) } catch {}
    fs.rmSync(home,{recursive:true,force:true})
  }
}

function fingerprintOf(env) {
  return env.LINUX_GPG_FINGERPRINT.trim().toUpperCase()
}

function signFiles(files, env) {
  const fingerprint = fingerprintOf(env)
  withKeyring(gpg => {
    gpg(['--import'],env.LINUX_GPG_PRIVATE_KEY)
    for (const file of files)
      gpg(['--pinentry-mode','loopback','--passphrase-fd','0','--yes','--local-user',fingerprint,
        '--armor','--output',file + '.asc','--detach-sign',file],env.LINUX_GPG_PASSPHRASE + '\n')
  })
}

function verifyFiles(files, publicKey, fingerprint) {
  withKeyring(gpg => {
    gpg(['--import',publicKey])
    for (const file of files) {
      const status = gpg(['--status-fd','1','--verify',file + '.asc',file])
      const valid = status.split('\n').find(line => line.startsWith('[GNUPG:] VALIDSIG '))
      if (valid?.trim().split(' ').pop() !== fingerprint)
        throw Error('Unexpected signing key for ' + path.basename(file))
    }
  })
}

function exportPublicKey(outDir, env) {
  const fingerprint = fingerprintOf(env)
  const publicKey = path.join(outDir, publicKeyName)
  withKeyring(gpg => {
    gpg(['--import'],env.LINUX_GPG_PRIVATE_KEY)
    gpg(['--yes','--armor','--output',publicKey,'--export',fingerprint])
  })
  if (!fs.existsSync(publicKey) || /PRIVATE KEY/.test(fs.readFileSync(publicKey,'utf8')))
    throw Error('Could not export ' + publicKeyName)
  return publicKey
}

function signPackages(files, outDir, env = process.env) {
  check('linux', env)
  const fingerprint = fingerprintOf(env)
  signFiles(files, env)
  const publicKey = exportPublicKey(outDir, env)
  verifyFiles(files, publicKey, fingerprint)
  return [...files.map(file => file + '.asc'), publicKey]
}

function writeChecksums(dir) {
  const names = fs.readdirSync(dir).filter(name =>
    name !== 'SHA256SUMS' && name !== 'SHA256SUMS.asc' && fs.statSync(path.join(dir,name)).isFile()
  ).sort()
  if (!names.length) throw Error('No release files to checksum')
  const {createHash} = require('node:crypto')
  const lines = names.map(name => {
    const digest = createHash('sha256').update(fs.readFileSync(path.join(dir,name))).digest('hex')
    return digest + '  ' + name
  })
  const sums = path.join(dir,'SHA256SUMS')
  fs.writeFileSync(sums, lines.join('\n') + '\n')
  return sums
}

function signChecksums(dir, env = process.env) {
  check('linux', env)
  const fingerprint = fingerprintOf(env)
  const sums = writeChecksums(dir)
  signFiles([sums], env)
  const publicKey = path.join(dir, publicKeyName)
  if (!fs.existsSync(publicKey)) exportPublicKey(dir, env)
  verifyFiles([sums], publicKey, fingerprint)
  return [sums, sums + '.asc', publicKey]
}

exports.publicKeyName = publicKeyName
exports.verifyFiles = verifyFiles
exports.signPackages = signPackages
exports.signChecksums = signChecksums
exports.writeChecksums = writeChecksums
exports.afterAllArtifactBuild = ({artifactPaths, outDir}) => {
  if (process.platform !== 'linux') return []
  const files = artifactPaths.filter(file => /\.(AppImage|deb)$/.test(file))
  if (!files.length) throw Error('No Linux packages to sign')
  return signPackages(files,outDir)
}

if (require.main === module) {
  try {
    const [command, dir] = process.argv.slice(2)
    if (command !== 'checksums' || !dir) throw Error('Usage: node scripts/sign-linux.js checksums <dir>')
    const [sums, signature] = signChecksums(dir)
    if (!signed(fs.readFileSync(sums), fs.readFileSync(signature,'utf8')))
      throw Error('Installed apps do not accept this signing key. See docs/CODE_SIGNING.md.')
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
