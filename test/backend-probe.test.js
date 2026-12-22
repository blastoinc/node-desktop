const test = require('node:test')
const assert = require('node:assert/strict')
const {probe} = require('../src/main/backend-probe')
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
test('errors clear advertisements',async()=>{
  for (const reply of [()=>Response.error(),()=>{throw Error()},()=>Response.json({models:[{name:'..'}]}),()=>new Response('invalid')]) {
    const result = await probe('ollama','http://localhost',reply)
    assert.deepEqual(result.models,[])
    assert.equal(result.reachable,false)
  }
})
