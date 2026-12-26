const test = require('node:test')
const assert = require('node:assert/strict')
const {probe,detectRole} = require('../src/main/backend-probe')
for (const backend of ['ollama','vllm','llamacpp','openai_compatible']) test(backend,async()=>{
  let path
  const result = await probe(backend,'http://localhost:8000/v1/',async url=>{
    path = new URL(url).pathname
    return Response.json({models:[{name:'a'},{model:'b'}],data:[{id:'c/d'}],active_requests:1})
  })
  assert.equal(path,backend==='ollama'?'/api/tags':'/v1/models')
  assert.deepEqual(result.models,backend==='ollama'?['a','b']:['c/d'])
  assert.equal(result.active_requests,1)
  assert.ok(result.reachable)
})
test('role detection prefers a reachable local model server',async()=>{
  const original = global.fetch
  global.fetch = async url => String(url).includes(':11434')
    ? Response.json({models:[{name:'llama'}]})
    : new Response('',{status:404})
  try {
    const found = await detectRole()
    assert.equal(found.role,'model_server')
    assert.equal(found.backend,'ollama')
    assert.deepEqual(found.models,['llama'])
  } finally { global.fetch = original }
})
test('role detection falls back to a compute worker',async()=>{
  const original = global.fetch
  global.fetch = async () => { throw Error('offline') }
  try {
    assert.deepEqual(await detectRole(),{role:'worker'})
  } finally { global.fetch = original }
})
test('errors clear advertisements',async()=>{
  for (const reply of [()=>Response.error(),()=>{throw Error()},()=>Response.json({models:[{name:'..'}]}),()=>new Response('invalid')]) {
    const result = await probe('ollama','http://localhost',reply)
    assert.deepEqual(result.models,[])
    assert.equal(result.reachable,false)
  }
})
