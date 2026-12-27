const fs = require('node:fs')
const path = require('node:path')

function executable(file) {
  try {
    fs.accessSync(file,fs.constants.X_OK)
    return fs.statSync(file).isFile()
  } catch { return false }
}
// The Blasto compiler is named blasto and has no worker, so only the full name counts.
function findWorker(searchPath) {
  return searchPath.split(':').map(dir=>path.join(dir,'blasto-node')).find(executable)
}
/**
 * The worker that ships inside the installed app, with a Python of its own. See scripts/bundle-worker.js.
 * -I ignores Python settings and files of the user and of the job folder. -B never writes into the app,
 * because that would break its signature.
 */
function bundledWorker(resources = process.resourcesPath) {
  const file = resources && path.join(resources,'worker/bin/python3.13')
  return file && executable(file) ? [file,'-I','-B','-m','blasto_node'] : undefined
}
// The bundled Python looks for certificates where macOS, Debian and SUSE keep them. Red Hat systems have another place.
function certificates(exists = fs.existsSync) {
  const redHat = '/etc/pki/tls/certs/ca-bundle.crt'
  return !exists('/etc/ssl/cert.pem') && exists(redHat) ? {SSL_CERT_FILE:redHat} : {}
}
module.exports = {findWorker,bundledWorker,certificates}
