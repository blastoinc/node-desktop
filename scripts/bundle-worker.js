// Puts the job worker and a Python of its own into build/worker, so the installed app runs jobs with nothing else
// from Blasto to install. electron-builder.yml copies the folder of each platform into the app's resources.
const fs = require('node:fs')
const path = require('node:path')
const {createHash} = require('node:crypto')
const {execFileSync} = require('node:child_process')
const vendor = path.join(__dirname,'../vendor/worker')
const manifest = require('../vendor/worker/worker.json')
// Git for Windows brings another tar, which takes C: for the name of a server.
const TAR = process.platform === 'win32' ? path.join(process.env.SystemRoot,'System32/tar.exe') : 'tar'

// Every download is pinned. To update one, take the address and SHA-256 from its publisher.
const runtime = (target,sha256)=>({sha256,url:'https://github.com/astral-sh/python-build-standalone/releases/download/20261215/' +
  'cpython-3.13.18%2B20261215-' + target + '-install_only_stripped.tar.gz'})
const wheel = (file,sha256)=>({sha256,url:'https://files.pythonhosted.org/packages/' + file})
const pycparser = wheel('b6/ae/315bbeee126a769cbde43cf4908acb4b40408d8bf8bbf334dd7368d8dadf/pycparser-3.12-py3-none-any.whl',
  'a076f3f489b39b43ed13563a1dafe42447445bec2e294154ec5c57fcdda4c85e')
const TARGETS = {
  'mac-arm64':{
    python:runtime('aarch64-apple-darwin','d48c41b0e03bb060c3a87e18b00e4b1947671fb0286fa6c9066e1637f40c82c8'),
    wheels:[pycparser,
      wheel('55/41/4c7042f317b9217502988f0873af87e16ad606dc20f84e546e3e6ce9764c/cffi-2.1.1-cp313-cp313-macosx_11_0_arm64.whl',
        '19ee6127ee34de7d83ce3d371ebc5ed91addbdcc39f9ab15ce4eb35a4e534971'),
      wheel('49/7f/8e4e67c45d820ac683a7c99e0542f2f2a30cc7431f1233bda41669edbd29/cryptography-51.0.1-cp311-abi3-macosx_11_0_arm64.whl',
        'bd30acaa76c9f3a0037cb2a9250558bf207b98b9fc97dc1322654986f8a789c2')]
  },
  // 48.0.1 is the last cryptography release built for Intel Macs. Its known problems are in X.509 path checks and
  // PKCS#7 decryption, which the worker does not use. test/bundled-worker.test.js checks that this stays true.
  'mac-x64':{
    python:runtime('x86_64-apple-darwin','f42a1c210e73a27dcbecb5bafc0ef6733b5d9f2606c73fc714ecef3e3428cfc0'),
    wheels:[pycparser,
      wheel('a7/46/2e5fdde8555706dd98139a910ca11be02809f3f605ce956f655d0214e100/cffi-2.1.1-cp313-cp313-macosx_10_15_x86_64.whl',
        '9d2055050ea716bd38b7f7f1579c275386646b4894c155a3e2f3cd62ed41b7c6'),
      wheel('1b/bc/ee4137cbbe105652c0ee4252792b78fc8e7afa4b8e61d9d5dc05a7f45731/cryptography-48.0.1-cp311-abi3-macosx_10_9_universal2.whl',
        '3e4a1a3232eef2e6c732827d5722db29a0cc8b27af2a4d865b094cf954be9ca1')]
  },
  'linux-x64':{
    python:runtime('x86_64-unknown-linux-gnu','ff74eb4cbfedf13968cb04545b4626bbcd1c05bf976f7dbaa625cb5143ef44b7'),
    wheels:[pycparser,
      wheel('95/95/86342356ff5953b3fb06f7ef7c5bee212d45e770abc7218d451b9148313c/cffi-2.1.1-cp313-cp313-manylinux2014_x86_64.manylinux_2_17_x86_64.whl',
        'a931079504ecc49efed7744c476a5c343a92fabf66dec2db95edb1b2fdc770e2'),
      wheel('58/f5/f32332f6ed7c4938c234a69c8a67bb6392fc9923374a7ebc05a405f96d4b/cryptography-51.0.1-cp311-abi3-manylinux2014_x86_64.manylinux_2_17_x86_64.whl',
        'aed7bd2c5880af4e8dca50e56433c2f796a024fd6320f6eec904e228fccecae9')]
  },
  'win-x64':{
    python:runtime('x86_64-pc-windows-msvc','8eeb270d51cc9cd544cb6c314719f170b251859b61016ec7915494d016ef5932'),
    wheels:[pycparser,
      wheel('60/a6/8b149b2c3f2e11aaa1618ef64500b45f50f22c57a977a4dff1aff1f91042/cffi-2.1.1-cp313-cp313-win_amd64.whl',
        '1aa5645c30469b09530c4ebca77ebf8f17618293c58f8549cb1a543a50236e7d'),
      wheel('18/83/bf4889a36372945397435ab22b9129de03c8c3c6ae5f511fdb160e97797f/cryptography-51.0.1-cp311-abi3-win_amd64.whl',
        '4cff43c6fde29acf0466adca952a9be5832e08fc4486d2e2bc500578b15c4854')]
  }
}
const PLATFORMS = {darwin:['mac-arm64','mac-x64'],linux:['linux-x64'],win32:['win-x64']}
// Python for Windows has a layout of its own.
const layout = target=>target.startsWith('win') ? {python:'python.exe',lib:'Lib',unused:WINDOWS_UNUSED}
  : {python:'bin/python3.13',lib:'lib/python3.13',unused:UNUSED}

// Parts of Python that the worker never loads. python3.13 has the interpreter built in and needs no libpython.
const LIBRARY = ['ensurepip','idlelib','lib2to3','pydoc_data','test','tkinter','turtledemo','turtle.py','venv',/^config-/]
const UNUSED = {
  '':['include','share'],
  lib:[/^(?!python3\.13$|libncursesw)/],
  'lib/python3.13':LIBRARY,
  'lib/python3.13/lib-dynload':[/^_(?:tkinter|xxtestfuzz|test)/,/^xx/],
  'lib/python3.13/site-packages':[/./],
  bin:[/^(?!python3\.13$)/]
}
const WINDOWS_UNUSED = {
  '':['include','libs','Scripts','tcl','pythonw.exe'],
  Lib:LIBRARY,
  DLLs:[/^_(?:tkinter|test|ctypes_test)/,/^t(?:cl|k)\d/],
  'Lib/site-packages':[/./]
}
function trim(root,unusedParts = UNUSED) {
  for (const [dir,names] of Object.entries(unusedParts))
    for (const name of fs.readdirSync(path.join(root,dir)))
      if (names.some(unused=>unused === name || unused instanceof RegExp && unused.test(name)))
        fs.rmSync(path.join(root,dir,name),{recursive:true})
}

function verified(data,sha256,name) {
  const actual = createHash('sha256').update(data).digest('hex')
  if (actual !== sha256) throw Error('Unexpected contents of ' + name + ': ' + actual)
  return data
}
async function download({url,sha256},dir) {
  const file = path.join(dir,decodeURIComponent(url.split('/').pop()))
  if (!fs.existsSync(file)) {
    let data
    for (let attempt = 1; !data; attempt++) {
      try {
        const reply = await fetch(url)
        if (!reply.ok) throw Error('HTTP ' + reply.status)
        data = Buffer.from(await reply.arrayBuffer())
      } catch (err) {
        if (attempt === 3) throw Error('Could not download ' + url + ': ' + err.message)
      }
    }
    fs.writeFileSync(file,verified(data,sha256,url))
  }
  verified(fs.readFileSync(file),sha256,file)
  return file
}

// Compiled files without sources beside them. The signature of the app skips them one by one, see signIgnore.
const FINISH = `
import compileall, pathlib, py_compile, shutil, sys, zipfile
root, lib, *wheels = sys.argv[1:]
packages = pathlib.Path(root, lib, "site-packages")
for wheel in wheels:
    zipfile.ZipFile(wheel).extractall(packages)
for cache in [*pathlib.Path(root).rglob("__pycache__")]:
    shutil.rmtree(cache)
if not compileall.compile_dir(root, quiet=1, legacy=True, stripdir=root,
                              invalidation_mode=py_compile.PycInvalidationMode.UNCHECKED_HASH):
    raise SystemExit("Could not compile " + root)
for source in [*pathlib.Path(root).rglob("*.py"), *pathlib.Path(root).rglob("*.py[iwx]")]:
    source.unlink()
`
async function bundle(target,out,python) {
  const {python:interpreter,wheels} = TARGETS[target]
  const {python:file,lib,unused} = layout(target)
  const root = path.join(out,target)
  const downloads = path.join(out,'downloads')
  fs.mkdirSync(downloads,{recursive:true})
  fs.rmSync(root,{recursive:true,force:true})
  fs.mkdirSync(root)
  execFileSync(TAR,['-xzf',await download(interpreter,downloads),'-C',root,'--strip-components','1'])
  trim(root,unused)
  const files = []
  for (const item of wheels) files.push(await download(item,downloads))
  const archive = path.join(vendor,'blasto-node.tar.gz')
  verified(fs.readFileSync(archive),manifest.sha256,archive)
  execFileSync(TAR,['-xzf',archive,'-C',path.join(root,lib,'site-packages')])
  execFileSync(python || path.join(root,file),['-I','-B','-c',FINISH,root,lib,...files],{stdio:'inherit'})
  return root
}
async function main(platform = process.platform) {
  const out = path.resolve('build/worker')
  const own = {darwin:'mac',linux:'linux',win32:'win'}[process.platform] + '-' + process.arch
  // This computer can run only its own Python. The bytecode is the same for every target.
  const targets = [...PLATFORMS[platform]].sort((a,b)=>(b === own) - (a === own))
  let python
  for (const target of targets) {
    const root = await bundle(target,out,python)
    python ??= path.join(root,layout(target).python)
    console.log('Bundled worker ' + manifest.version + ' in ' + root)
  }
}
if (require.main === module) main(...process.argv.slice(2)).catch(err=>{
  console.error(err.message)
  process.exitCode = 1
})
module.exports = {TARGETS,PLATFORMS,WINDOWS_UNUSED,trim,verified}
