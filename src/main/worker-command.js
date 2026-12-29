const fs = require('node:fs')
const path = require('node:path')
const {workerPython} = require('./paths')

function executable(file) {
  try {
    fs.accessSync(file,fs.constants.X_OK)
    return fs.statSync(file).isFile()
  } catch { return false }
}
// The Blasto compiler is named blasto and has no worker, so only the full name counts.
function findWorker(searchPath) {
  const name = process.platform === 'win32' ? 'blasto-node.exe' : 'blasto-node'
  return searchPath.split(path.delimiter).map(dir=>path.join(dir,name)).find(executable)
}
// The command behind each coding tool in the provider list. Other providers are services without a command.
const TOOLS = {codex:'codex',claude:'claude',grok:'grok',gemini_cli:'gemini'}
/** Tells for each coding tool whether a job can find it. */
function installedTools(searchPath) {
  const endings = process.platform === 'win32' ? ['.exe','.cmd'] : ['']
  const found = command=>searchPath.split(path.delimiter).some(dir=>endings.some(end=>executable(path.join(dir,command + end))))
  return Object.fromEntries(Object.entries(TOOLS).map(([name,command])=>[name,found(command)]))
}
/**
 * The worker that ships inside the installed app, with a Python of its own. See scripts/bundle-worker.js.
 * -I ignores Python settings and files of the user and of the job folder. -B never writes into the app,
 * because that would break its signature. Windows needs -X utf8 to use the same text encoding as the other systems.
 */
function bundledWorker(resources) {
  const file = workerPython(resources)
  return file && executable(file) ? [file,'-I','-B',...process.platform === 'win32' ? ['-X','utf8'] : [],'-m','blasto_node'] : undefined
}
// The bundled Python looks for certificates where macOS, Debian and SUSE keep them. Red Hat systems have another place.
function certificates(exists = fs.existsSync) {
  const redHat = '/etc/pki/tls/certs/ca-bundle.crt'
  return !exists('/etc/ssl/cert.pem') && exists(redHat) ? {SSL_CERT_FILE:redHat} : {}
}
module.exports = {findWorker,installedTools,bundledWorker,certificates}
