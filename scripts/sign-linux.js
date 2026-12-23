const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {execFileSync} = require('node:child_process')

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

function signPackages(files, outDir, env = process.env) {
  const fingerprint = env.LINUX_GPG_FINGERPRINT.trim().toUpperCase()
  const publicKey = path.join(outDir,'Blasto-Node-signing-key.asc')
  withKeyring(gpg => {
    gpg(['--import'],env.LINUX_GPG_PRIVATE_KEY)
    for (const file of files)
      gpg(['--pinentry-mode','loopback','--passphrase-fd','0','--yes','--local-user',fingerprint,
        '--armor','--output',file + '.asc','--detach-sign',file],env.LINUX_GPG_PASSPHRASE + '\n')
    gpg(['--yes','--armor','--output',publicKey,'--export',fingerprint])
  })
  // Verify from a clean keyring with only the published key, as a customer would.
  withKeyring(gpg => {
    gpg(['--import',publicKey])
    for (const file of files) {
      const status = gpg(['--status-fd','1','--verify',file + '.asc',file])
      const valid = status.split('\n').find(line => line.startsWith('[GNUPG:] VALIDSIG '))
      if (valid?.trim().split(' ').pop() !== fingerprint)
        throw Error('Unexpected signing key for ' + path.basename(file))
    }
  })
  return [...files.map(file => file + '.asc'),publicKey]
}

exports.signPackages = signPackages
exports.afterAllArtifactBuild = ({artifactPaths, outDir}) => {
  if (process.platform !== 'linux') return []
  const files = artifactPaths.filter(file => /\.(AppImage|deb)$/.test(file))
  if (!files.length) throw Error('No Linux packages to sign')
  return signPackages(files,outDir)
}
