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
  store.update({...store.current,labels:['gpu']},'secret-node')
  assert.equal(store.token(),'secret-node')
  store.select('worker')
  assert.equal(store.token(),undefined)
  store.update({...store.current,workspace:dir},'secret-worker')
  const restored = new Store(dir,crypto)
  assert.equal(restored.current.workspace,dir)
  assert.equal(restored.token(),secure?'secret-worker':undefined)
  restored.select('model_server')
  assert.deepEqual(restored.current.labels,['gpu'])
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
      worker:{role:'worker',node_id:'node-worker',core:'https://core.blasto.dev',workspace:dir,labels:[],providers:[],max_concurrency:1},
      model_server:{role:'model_server',node_id:'node-ai',core:'https://core.blasto.dev',backend:'ollama',endpoint:'http://127.0.0.1:11434',labels:[],providers:[],max_concurrency:1}
    },sealed:{}
  }))
  const store = new Store(dir)
  assert.equal(store.data.role,'model_server')
  store.select('file_server')
  assert.equal(store.current.role,'file_server')
  assert.equal(store.current.storage,'')
  assert.equal(store.token(),undefined)
})
