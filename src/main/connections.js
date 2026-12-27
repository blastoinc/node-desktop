const fs = require('node:fs')
const path = require('node:path')

// Follows links, also when the last part of the path does not exist yet.
function resolved(folder) {
  const parent = path.dirname(folder)
  try { return fs.realpathSync(folder) }
  catch { return parent === folder ? folder : path.join(resolved(parent),path.basename(folder)) }
}
// Case does not tell folders apart on the default macOS and Windows disks.
function real(folder) {
  const full = resolved(path.resolve(folder))
  return process.platform === 'linux' ? full : full.toLowerCase()
}
function inside(parent,child) {
  const relative = path.relative(parent,child)
  return relative === '' || relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)
}
// Two connections that share a folder would overwrite each other's clones and job files.
function overlaps(a,b) {
  if (!a || !b) return false
  const [one,two] = [real(a),real(b)]
  return inside(one,two) || inside(two,one)
}
function folderOf(p) {
  return p.role === 'worker' ? p.workspace : p.role === 'file_server' ? p.storage : ''
}
function folderTaken(folder,profiles) {
  return !!folder && profiles.some(p=>overlaps(folder,folderOf(p)))
}
function placeName(core) {
  try {
    const {host,pathname} = new URL(core)
    return host + pathname.replace(/\/+$/,'')
  } catch { return '' }
}
// A folder named after the Vibe's address, so each one starts with its own.
// Without room under Blasto, the person has to choose one.
function defaultFolder(home,core,profiles = []) {
  const name = placeName(core).replace(/[^A-Za-z0-9.-]+/g,'-').replace(/^[.-]+|[.-]+$/g,'')
  const base = path.join(home,'Blasto')
  if (!name || profiles.some(p=>folderOf(p) && inside(real(folderOf(p)),real(base)))) return ''
  for (let i = 1; ; i++) {
    const folder = path.join(base,i === 1 ? name : name + '-' + i)
    if (!folderTaken(folder,profiles)) return folder
  }
}
// One word for the tray when several connections run.
function overall(statuses) {
  return ['billingLocked','error','starting','connected'].find(status=>statuses.includes(status)) || 'stopped'
}
module.exports = {overlaps,folderOf,folderTaken,placeName,defaultFolder,overall}
