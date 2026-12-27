const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const yaml = require('yaml')
const verify = require('../scripts/verify-compiled')
const paths = require('../src/main/paths')

const app = {
  'main.js':'const e=require("electron"),f=require("node:fs");',
  'preload/index.js':'const e=require("electron");',
  'renderer/app.js':'(()=>{})();','renderer/index.html':'<!doctype html>','renderer/styles.css':'body{margin:0}',
  'renderer/theme.js':'','renderer/markdown.js':'','renderer/fonts/Outfit.ttf':'font','renderer/fonts/Geist.woff2':'font','renderer/fonts/GeistMono.woff2':'font'
}
const packaged = {
  ...Object.fromEntries(Object.entries(app).map(([name,text])=>['dist-app/' + name,text])),
  'assets/icon-256.png':'png',LICENSE:'license','package.json':'{"main":"dist-app/main.js"}'
}
const worker = resources=>Object.fromEntries(['bin/python3.13','lib/python3.13/os.pyc','lib/python3.13/LICENSE.txt',
  'lib/python3.13/site-packages/blasto_node/cli.pyc','lib/python3.13/site-packages/blasto_node/LICENSE'].map(name=>[resources + '/worker/' + name,'']))
function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'compiled-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  return dir
}
function write(dir,files) {
  for (const [name,text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir,name)),{recursive:true})
    fs.writeFileSync(path.join(dir,name),text)
  }
}
function asar(files) {
  const header = {files:{}}
  let offset = 0
  for (const [name,text] of Object.entries(files)) {
    const parts = name.split('/')
    const last = parts.pop()
    let node = header
    for (const part of parts) node = node.files[part] ??= {files:{}}
    node.files[last] = {size:Buffer.byteLength(text),offset:String(offset)}
    offset += Buffer.byteLength(text)
  }
  const json = Buffer.from(JSON.stringify(header))
  const padded = Math.ceil(json.length / 4) * 4
  const head = Buffer.alloc(16 + padded)
  ;[4,padded + 8,padded + 4,json.length].forEach((value,i)=>head.writeUInt32LE(value,i * 4))
  json.copy(head,16)
  return Buffer.concat([head,Buffer.from(Object.values(files).join(''))])
}

test('compiled folder rejects source, maps, missing files and external packages',t=>{
  const run = files=>{
    const dir = temp(t)
    write(dir,files)
    return verify('--dir',dir)
  }
  run(app)
  assert.throws(()=>run({...app,'src/main.js':''}),/Raw source: dist-app\/src\/main\.js/)
  assert.throws(()=>run({...app,'main.js.map':'{}'}),/Raw source/)
  assert.throws(()=>run({...app,'renderer/app.js':'//# sourceMappingURL=app.js.map'}),/Source map reference/)
  assert.throws(()=>run({...app,'main.js':'require("electron-updater")'}),/Unbundled dependency: electron-updater/)
  const {'main.js':_,...missing} = app
  assert.throws(()=>run(missing),/Missing: dist-app\/main\.js/)
})

test('every packaged archive contains only compiled output',t=>{
  const dir = temp(t)
  assert.throws(()=>verify('--asar',dir),/No app\.asar/)
  write(dir,{'mac/app.asar':asar(packaged),'mac-arm64/app.asar':asar(packaged),...worker('mac'),...worker('mac-arm64')})
  assert.equal(verify('--asar',dir).length,2)
  for (const name of ['src/main/index.js','test/a.js','spec/service.blastospec','scripts/a.js','a.py','a.ts'])
    assert.throws(()=>{
      write(dir,{'mac/app.asar':asar({...packaged,[name]:''})})
      verify('--asar',dir)
    },/Raw source/)
  write(dir,{'mac/app.asar':asar({...packaged,'node_modules/a/index.js':''})})
  assert.throws(()=>verify('--asar',dir),/Unexpected file/)
  write(dir,{'mac/app.asar':asar({...packaged,'package.json':'{"main":"src/main/index.js"}'})})
  assert.throws(()=>verify('--asar',path.join(dir,'mac/app.asar')),/does not start/)
})

test('every package carries the compiled worker',t=>{
  const dir = temp(t)
  write(dir,{'linux-unpacked/resources/app.asar':asar(packaged),'win-unpacked/resources/app.asar':asar(packaged)})
  assert.throws(()=>verify('--asar',path.join(dir,'linux-unpacked')),/Missing: worker\/bin\/python3\.13/)
  assert.throws(()=>verify('--asar',path.join(dir,'win-unpacked')),/Missing: worker\/python\.exe/)
  write(dir,{...worker('linux-unpacked/resources'),...Object.fromEntries(['python.exe','python313.dll','LICENSE.txt','Lib/os.pyc',
    'Lib/site-packages/blasto_node/cli.pyc','Lib/site-packages/blasto_node/LICENSE'].map(name=>['win-unpacked/resources/worker/' + name,'']))})
  assert.equal(verify('--asar',dir).length,2)
  write(dir,{'linux-unpacked/resources/worker/lib/python3.13/site-packages/blasto_node/cli.py':''})
  assert.throws(()=>verify('--asar',dir),/Raw source: worker\/.*cli\.py/)
  write(dir,{'win-unpacked/resources/worker/Lib/site-packages/blasto_node/cli.py':''})
  assert.throws(()=>verify('--asar',path.join(dir,'win-unpacked')),/Raw source: worker\/.*cli\.py/)
})

test('packaging uses the bundle while development uses source',()=>{
  const read = file=>yaml.parse(fs.readFileSync(file,'utf8'))
  const base = read('electron-builder.yml')
  const signed = read('electron-builder.signed.yml')
  assert.equal(base.extraMetadata.main,'dist-app/main.js')
  assert.deepEqual(base.files.filter(file=>!file.startsWith('!')),['dist-app/**/*','LICENSE','assets/*.png','package.json'])
  assert.equal(signed.extends,'electron-builder.yml')
  assert.equal(signed.files,undefined)
  assert.equal(signed.extraMetadata,undefined)
  const {main,scripts} = require('../package.json')
  assert.equal(main,'src/main/index.js')
  assert.match(scripts.build,/node scripts\/bundle-app\.js && node scripts\/bundle-worker\.js && electron-builder/)
  assert.equal(scripts['build:signed'],'node scripts/build-signed.js')
  assert.match(fs.readFileSync('scripts/build-signed.js','utf8'),/bundle-app\.js[^]*bundle-worker\.js/)
  assert.match(fs.readFileSync('scripts/build-signed.js','utf8'),/electron-builder/)
  for (const file of [paths.page,paths.preload,paths.asset('tray-icon.png'),paths.asset('icon-256.png')]) assert.ok(fs.existsSync(file),file)
  for (const workflow of ['ci','release']) {
    const steps = read('.github/workflows/' + workflow + '.yml').jobs.package.steps
    const check = steps.findIndex(step=>step.run === 'node scripts/verify-compiled.js --asar dist')
    assert.ok(check > 0 && check < steps.findIndex(step=>step.uses?.startsWith('actions/upload-artifact@')))
  }
})
