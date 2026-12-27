const fs = require('node:fs')
const path = require('node:path')
const {execFileSync} = require('node:child_process')
const banned = new RegExp(['blasto' + '333', 'fore' + 'man'].join('|'), 'i')

// Only the compatibility aliases for CORE_SECRET_KEY, BLASTO_NODE_TOKEN and CORE_API_TOKEN need exemptions.
const legacyCoreKeys = /\b(?:FOREMAN_SECRET_KEY|FOREMAN_NODE_TOKEN|FOREMAN_API_TOKEN)\b/g

function check(dir, syntax = true) {
  for (const entry of fs.readdirSync(dir, {withFileTypes:true})) {
    if (['.git','node_modules','dist','dist-app'].includes(entry.name) || entry.isSymbolicLink()) continue
    const file = path.join(dir, entry.name)
    if (file === path.join('build','worker')) continue
    if (entry.isDirectory()) check(file, syntax)
    else {
      const data = fs.readFileSync(file,'utf8')
      if (banned.test(file + '\n' + data.replace(legacyCoreKeys,''))) throw Error('Legacy branding in ' + file)
      if (syntax && /\.(json|blastospec)$/.test(file)) JSON.parse(data)
      if (syntax && file.endsWith('.js')) execFileSync(process.execPath,['--check',file],{stdio:'inherit'})
    }
  }
}
if (require.main === module) check('.')
module.exports = check
