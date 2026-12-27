const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {createHash} = require('node:crypto')
const {gunzipSync} = require('node:zlib')
const yaml = require('yaml')
const {TARGETS,PLATFORMS,WINDOWS_UNUSED,trim,verified} = require('../scripts/bundle-worker')
const {bundledWorker,certificates} = require('../src/main/worker-command')
const {worker} = require('../src/main/worker-process')
const {hostCommand} = require('../src/main/local-stack')
const manifest = require('../vendor/worker/worker.json')
const archive = fs.readFileSync('vendor/worker/blasto-node.tar.gz')
const windows = process.platform === 'win32'

function temp(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'bundled-')))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:10,retryDelay:200}))
  return dir
}
function install(resources,script) {
  const file = path.join(resources,'worker/bin/python3.13')
  fs.mkdirSync(path.dirname(file),{recursive:true})
  fs.writeFileSync(file,script,{mode:0o755})
  return file
}

test('the vendored worker matches its record and holds compiled files only',()=>{
  assert.equal(createHash('sha256').update(archive).digest('hex'),manifest.sha256)
  assert.match(manifest.commit,/^[a-f0-9]{40}$/)
  const contents = gunzipSync(archive).toString('latin1')
  assert.ok(contents.includes('blasto_node/cli.pyc'))
  assert.doesNotMatch(contents,/blasto_node\/[\w/]+\.py\0/)
  // Intel Macs get cryptography 48.0.1, which has known problems in these parts only.
  assert.doesNotMatch(contents,/x509|pkcs7/i)
  // The bundle ships cryptography and what it needs. Another dependency needs another pinned wheel.
  assert.deepEqual(manifest.dependencies,['cryptography>=41'])
})
test('every download is pinned and fits the Python of the vendored worker',()=>{
  for (const {python,wheels} of Object.values(TARGETS)) {
    for (const {url,sha256} of [python,...wheels]) {
      assert.match(url,/^https:\/\/(?:github\.com\/astral-sh\/python-build-standalone|files\.pythonhosted\.org\/packages)\//)
      assert.match(sha256,/^[a-f0-9]{64}$/)
    }
    assert.ok(python.url.includes('/cpython-' + manifest.python + '.'))
    assert.deepEqual(wheels.map(({url})=>url.split('/').pop().split('-')[0]),['pycparser','cffi','cryptography'])
  }
  assert.throws(()=>verified(Buffer.from('changed'),manifest.sha256,'file'),/Unexpected contents of file/)
})
test('each package copies its own worker',()=>{
  const {mac,linux,win} = yaml.parse(fs.readFileSync('electron-builder.yml','utf8'))
  const copied = (name,{target,extraResources})=>{
    const from = extraResources.find(({to})=>to === 'worker').from
    return [...new Set(target.flatMap(({arch})=>arch))].map(arch=>from.replace('${arch}',arch))
  }
  assert.deepEqual(copied('mac',mac),PLATFORMS.darwin.map(name=>'build/worker/' + name))
  assert.deepEqual(copied('linux',linux),PLATFORMS.linux.map(name=>'build/worker/' + name))
  assert.deepEqual(copied('win',win),PLATFORMS.win32.map(name=>'build/worker/' + name))
  assert.ok(mac.signIgnore.some(rule=>new RegExp(rule).test('/worker/lib/os.pyc') && !new RegExp(rule).test('/worker/lib/_ssl.so')))
})
function trimmed(t,keep,drop,unused) {
  const root = temp(t)
  for (const file of [...keep,...drop]) {
    fs.mkdirSync(path.join(root,path.dirname(file)),{recursive:true})
    fs.writeFileSync(path.join(root,file),'')
  }
  trim(root,unused)
  const left = fs.readdirSync(root,{recursive:true,withFileTypes:true}).filter(entry=>entry.isFile())
    .map(entry=>path.relative(root,path.join(entry.parentPath,entry.name)).split(path.sep).join('/'))
  assert.deepEqual(left.sort(),keep.sort())
}
test('trimming keeps the interpreter and its libraries',t=>{
  const keep = ['bin/python3.13','lib/libncursesw.so.6','lib/python3.13/os.py','lib/python3.13/LICENSE.txt','lib/python3.13/json/__init__.py',
    'lib/python3.13/lib-dynload/zlib.so']
  const drop = ['bin/pip','bin/python3','include/Python.h','share/man/python.1','lib/libpython3.13.dylib','lib/tk9.0/tk.tcl','lib/python3.13/test/a.py',
    'lib/python3.13/turtle.py','lib/python3.13/config-3.13-darwin/Makefile','lib/python3.13/lib-dynload/_tkinter.so','lib/python3.13/lib-dynload/xxsubtype.so',
    'lib/python3.13/site-packages/pip/__init__.py']
  trimmed(t,keep,drop)
  trimmed(t,['python.exe','python3.dll','python313.dll','vcruntime140.dll','LICENSE.txt','DLLs/_ssl.pyd','DLLs/_ctypes.pyd','DLLs/libssl-3-x64.dll',
    'Lib/os.py','Lib/json/__init__.py'],['pythonw.exe','include/Python.h','libs/python313.lib','Scripts/pip.exe','tcl/tcl8.6/a.tcl','DLLs/_testcapi.pyd',
    'DLLs/_ctypes_test.pyd','DLLs/tcl86t.dll','DLLs/_tkinter.pyd','Lib/venv/scripts/nt/venvlauncher.exe','Lib/site-packages/pip/a.exe'],WINDOWS_UNUSED)
})
test('the worker finds the certificates of Red Hat systems',()=>{
  const redHat = '/etc/pki/tls/certs/ca-bundle.crt'
  assert.deepEqual(certificates(file=>file === redHat),{SSL_CERT_FILE:redHat})
  assert.deepEqual(certificates(()=>true),{})
  assert.deepEqual(certificates(()=>false),{})
})
test('an installed app uses its own worker and never one on PATH',{skip:windows},async t=>{
  const home = temp(t)
  const resources = path.join(home,'resources')
  assert.equal(bundledWorker(undefined),undefined)
  assert.equal(bundledWorker(resources),undefined)
  assert.equal(hostCommand(9876,resources)[0],'blasto-node')
  const python = install(resources,'#!/bin/sh\necho "$*" > started\nexec sleep 60\n')
  const flags = ['-I','-B','-m','blasto_node','worker','--control-plane']
  assert.deepEqual(hostCommand(9876,resources).slice(0,7),[python,...flags])
  const bin = path.join(home,'bin')
  fs.mkdirSync(bin)
  fs.writeFileSync(path.join(bin,'blasto-node'),'#!/bin/sh\necho wrong > started\n',{mode:0o755})
  const p = {core:'https://core.example.org',node_id:'node-1',workspace:path.join(home,'work')}
  fs.mkdirSync(p.workspace)
  const executor = worker(p,'secret',()=>{},{PATH:bin + ':/usr/bin:/bin',HOME:home},resources)
  executor.start()
  const started = path.join(p.workspace,'started')
  for (let i = 0; i < 100 && !(fs.existsSync(started) && fs.readFileSync(started,'utf8')); i++) await new Promise(resolve=>setTimeout(resolve,50))
  assert.equal(fs.readFileSync(started,'utf8').trim(),[...flags,p.core,'--node-id','node-1','--execute'].join(' '))
  executor.stop()
  // The worker ends before its folder is removed.
  await new Promise(resolve=>setTimeout(resolve,500))
})
