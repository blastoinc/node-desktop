const fs = require('node:fs')
const path = require('node:path')
const {createHash} = require('node:crypto')

// The Azure action signs files between workflow steps, but electron-builder creates these two
// and embeds them in the installer within a single build. The first build collects them for
// signing. The second build swaps in the signed copies.
const embedded = /(^elevate|\.__uninstaller)\.exe$/

exports.sign = async ({path:file}, _packager, dir = path.join('dist','signing')) => {
  const name = path.basename(file)
  if (!embedded.test(name)) return
  const copy = path.join(dir,name)
  const stage = process.env.WINDOWS_SIGNING_STAGE
  if (stage === 'collect') {
    fs.mkdirSync(dir,{recursive:true})
    fs.copyFileSync(file,copy)
  } else if (stage === 'embed') fs.copyFileSync(copy,file)
  else throw Error('Set WINDOWS_SIGNING_STAGE to collect or embed')
}

// Signing changes the installer after electron-builder has hashed it.
exports.refresh = (dir = 'dist') => {
  const {parseDocument} = require('yaml')
  const manifest = path.join(dir,'latest.yml')
  const latest = parseDocument(fs.readFileSync(manifest,'utf8'))
  const name = latest.get('path')
  const data = fs.readFileSync(path.join(dir,name))
  const sha512 = createHash('sha512').update(data).digest('base64')
  latest.set('sha512',sha512)
  latest.setIn(['files',0,'sha512'],sha512)
  latest.setIn(['files',0,'size'],data.length)
  fs.writeFileSync(manifest,latest.toString({lineWidth:0}))
  fs.rmSync(path.join(dir,name + '.blockmap'),{force:true})
}

if (require.main === module) exports.refresh()
