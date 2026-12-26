const test = require('node:test')
const assert = require('node:assert/strict')
const {Store} = require('../src/main/store')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
for (const secure of [true,false]) test('profiles remain separate, secure='+secure,t=>{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'blasto-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const crypto = {isEncryptionAvailable:()=>secure,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()}
  const store = new Store(dir,crypto)
  assert.equal(store.data.theme_preference,'system')
  assert.equal(store.current.core,'')
  assert.equal(store.data.lastBlastoUrl,'')
  store.update({...store.current,backend:'vllm'},'secret-node')
  assert.equal(store.token(),'secret-node')
  store.select('worker')
  assert.equal(store.token(),undefined)
  store.update({...store.current,workspace:dir},'secret-worker')
  const restored = new Store(dir,crypto)
  assert.equal(restored.current.workspace,dir)
  assert.equal(restored.token(),secure?'secret-worker':undefined)
  restored.select('model_server')
  assert.equal(restored.current.backend,'vllm')
  assert.equal(restored.token(),secure?'secret-node':undefined)
  restored.select('file_server')
  assert.equal(restored.current.role,'file_server')
  restored.update({...restored.current,storage:dir},'secret-files')
  const files = new Store(dir,crypto)
  files.select('file_server')
  assert.equal(files.current.storage,dir)
  assert.equal(files.token(),secure?'secret-files':undefined)
  assert.doesNotMatch(fs.readFileSync(store.file,'utf8'),/secret-/)
  assert.throws(()=>restored.select('other'))
})
test('older settings gain an unused file server profile',t=>{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'blasto-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  fs.writeFileSync(path.join(dir,'settings.json'),JSON.stringify({
    language:'en',theme:'light',role:'model_server',installed:false,auto:false,
    profiles:{
      worker:{role:'worker',node_id:'node-worker',core:'https://core.blasto.dev',workspace:dir,providers:[]},
      model_server:{role:'model_server',node_id:'node-ai',core:'https://core.blasto.dev',backend:'ollama',endpoint:'http://127.0.0.1:11434',providers:[]}
    },sealed:{}
  }))
  const store = new Store(dir)
  assert.equal(store.data.role,'model_server')
  assert.equal(store.data.theme_preference,'light')
  assert.equal(store.data.theme,undefined)
  assert.equal(store.current.core,'')
  store.select('worker')
  assert.equal(store.current.core,'')
  store.select('file_server')
  assert.equal(store.current.role,'file_server')
  assert.equal(store.current.storage,'')
  assert.equal(store.token(),undefined)
})
test('load removes leftover labels and max_concurrency from settings.json',t=>{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'blasto-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const file = path.join(dir,'settings.json')
  fs.writeFileSync(file,JSON.stringify({
    language:'en',theme_preference:'system',role:'worker',installed:false,auto:false,
    profiles:{
      worker:{role:'worker',node_id:'node-worker',core:'https://core.blasto.dev',workspace:dir,labels:['gpu'],providers:['local'],max_concurrency:4},
      model_server:{role:'model_server',node_id:'node-ai',core:'https://core.blasto.dev',backend:'ollama',endpoint:'http://127.0.0.1:11434',labels:[],providers:[],max_concurrency:1},
      file_server:{role:'file_server',node_id:'node-files',core:'https://core.blasto.dev',storage:dir,labels:['disk'],providers:[],max_concurrency:2}
    },sealed:{}
  }))
  const store = new Store(dir)
  for (const role of ['worker','model_server','file_server']) {
    assert.equal(store.data.profiles[role].labels,undefined)
    assert.equal(store.data.profiles[role].max_concurrency,undefined)
  }
  const saved = JSON.parse(fs.readFileSync(file,'utf8'))
  assert.doesNotMatch(JSON.stringify(saved),/"labels"|"max_concurrency"/)
  assert.equal(saved.profiles.worker.workspace,dir)
  assert.deepEqual(saved.profiles.worker.providers,['local'])
  const again = new Store(dir)
  assert.equal(again.current.workspace,dir)
  assert.doesNotMatch(fs.readFileSync(file,'utf8'),/"labels"|"max_concurrency"/)
  store.update({...store.current,labels:['keep'],max_concurrency:8,workspace:dir},null)
  assert.equal(store.current.labels,undefined)
  assert.equal(store.current.max_concurrency,undefined)
  assert.doesNotMatch(fs.readFileSync(file,'utf8'),/"labels"|"max_concurrency"/)
})
test('older settings start with no bound node account',t=>{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'blasto-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  fs.writeFileSync(path.join(dir,'settings.json'),JSON.stringify({
    language:'en',theme_preference:'system',role:'worker',installed:false,auto:false,
    profiles:{worker:{role:'worker',node_id:'node-worker',core:'https://core.example',workspace:dir,providers:['local']}},
    sealed:{}
  }))
  const store = new Store(dir)
  assert.equal(store.data.nodeAccountId,'')
})
test('a token can be read for any role without selecting it',t=>{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'blasto-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const crypto = {isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()}
  const store = new Store(dir,crypto)
  store.select('worker')
  store.update({...store.current,core:'http://localhost:8765',node_id:'local'},'local-token')
  store.select('model_server')
  const reopened = new Store(dir,crypto)
  assert.equal(reopened.token(),undefined)
  assert.equal(reopened.token('worker'),'local-token')
  assert.equal(reopened.data.role,'model_server')
  reopened.data.profiles.worker.core = 'https://core.example'
  assert.equal(new Store(dir,crypto).token('worker'),'local-token')
  assert.equal(reopened.token('worker'),undefined)
})
