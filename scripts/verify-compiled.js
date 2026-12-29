const fs = require('node:fs')
const path = require('node:path')
const {isBuiltin} = require('node:module')
const compiled = ['main.js','preload/index.js','renderer/app.js','renderer/index.html','renderer/styles.css','renderer/theme.js','renderer/markdown.js','renderer/fonts/Outfit.ttf','renderer/fonts/Geist.woff2','renderer/fonts/GeistMono.woff2'].map(file=>'dist-app/' + file)
const packaged = [...compiled,'LICENSE','package.json']
const raw = /(?:^|\/)(?:src|tests?|spec|scripts)\/|\.(?:ts|tsx|py|map)$/i

// Both readers return a map from the packaged path to a function that reads the file.
function readDir(dir,prefix = 'dist-app/',files = new Map()) {
  for (const entry of fs.readdirSync(dir,{withFileTypes:true})) {
    const file = path.join(dir,entry.name)
    if (entry.isDirectory()) readDir(file,prefix + entry.name + '/',files)
    else files.set(prefix + entry.name,()=>fs.readFileSync(file))
  }
  return files
}
// ASAR layout: four little-endian uint32 values, the JSON header, then the file data.
// The second value is the header size and the fourth is the JSON length.
function readAsar(file) {
  const data = fs.readFileSync(file)
  const start = 8 + data.readUInt32LE(4)
  const files = new Map()
  const walk = (node,prefix)=>{
    for (const [name,entry] of Object.entries(node.files)) {
      if (entry.files) walk(entry,prefix + name + '/')
      else files.set(prefix + name,()=>{
        if (entry.link || entry.unpacked) throw Error('Not stored in the archive: ' + prefix + name)
        const offset = start + Number(entry.offset)
        return data.subarray(offset,offset + entry.size)
      })
    }
  }
  walk(JSON.parse(data.toString('utf8',16,16 + data.readUInt32LE(12))),'')
  return files
}

function check(files,expected) {
  const problems = expected.filter(name=>!files.has(name)).map(name=>'Missing: ' + name)
  for (const [name,read] of files) {
    if (raw.test(name)) problems.push('Raw source: ' + name)
    else if (!compiled.includes(name) && !['LICENSE','package.json'].includes(name) && !/^assets\/[^/]+\.png$/.test(name) && !/^dist-app\/renderer\/fonts\/[^/]+\.(?:ttf|woff2)$/.test(name))
      problems.push('Unexpected file: ' + name)
    const text = read().toString('utf8')
    if (text.includes('sourceMappingURL')) problems.push('Source map reference: ' + name)
    // Packages do not include node_modules, so anything else left external would fail at startup.
    if (name.startsWith('dist-app/') && name.endsWith('.js'))
      for (const [,id] of text.matchAll(/\brequire\(["'`]([^"'`]+)["'`]\)/g))
        if (id !== 'electron' && !isBuiltin(id)) problems.push('Unbundled dependency: ' + id + ' in ' + name)
    if (name === 'package.json' && JSON.parse(text).main !== 'dist-app/main.js') problems.push('package.json does not start dist-app/main.js')
  }
  if (problems.length) throw Error(problems.join('\n'))
}

// Every package also carries the job worker with a Python of its own.
function checkWorker(resources) {
  const dir = path.join(resources,'worker')
  const windows = /[\\/]win(?:-\w+)?-unpacked[\\/]/.test(resources + path.sep)
  const lib = windows ? 'Lib/' : 'lib/python3.13/'
  const files = fs.existsSync(dir) ? [...readDir(dir,'worker/').keys()] : []
  const needed = [...windows ? ['python.exe','python313.dll','LICENSE.txt'] : ['bin/python3.13',lib + 'LICENSE.txt'],
    ...['os.pyc','site-packages/blasto_node/cli.pyc','site-packages/blasto_node/LICENSE'].map(name=>lib + name)]
  const problems = needed.filter(name=>!files.includes('worker/' + name)).map(name=>'Missing: worker/' + name)
  problems.push(...files.filter(name=>/\.(?:py|pyi|map)$/i.test(name)).map(name=>'Raw source: ' + name))
  if (problems.length) throw Error(problems.join('\n'))
}

function findAsars(target) {
  if (!fs.statSync(target).isDirectory()) return [target]
  return fs.readdirSync(target,{withFileTypes:true}).flatMap(entry=>{
    const file = path.join(target,entry.name)
    return entry.isDirectory() ? findAsars(file) : entry.name === 'app.asar' ? [file] : []
  })
}
function verify(mode,target) {
  if (mode === '--dir' && target) {
    check(readDir(target),compiled)
    return [target]
  }
  if (mode !== '--asar') throw Error('Usage: verify-compiled.js --dir <dist-app> | --asar [app.asar or folder, default dist]')
  const archives = findAsars(target || 'dist')
  if (!archives.length) throw Error('No app.asar found in ' + (target || 'dist'))
  for (const file of archives) {
    try { check(readAsar(file),packaged); checkWorker(path.dirname(file)) } catch (err) { throw Error(file + '\n' + err.message) }
  }
  return archives
}

if (require.main === module) {
  try {
    for (const target of verify(...process.argv.slice(2))) console.log('Compiled output only: ' + target)
  } catch (err) {
    console.error(err.message)
    process.exitCode = 1
  }
}
module.exports = Object.assign(verify,{readAsar})
