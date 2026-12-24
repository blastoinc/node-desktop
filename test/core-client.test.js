const test = require('node:test')
const assert = require('node:assert/strict')
const {CoreClient,normalizeUrl} = require('../src/main/core-client')
const {mint} = require('../src/main/auth')
test('normalizes base paths and rejects credential leaks',()=>{
  assert.equal(normalizeUrl(' https://EXAMPLE.com/core/// '),'https://example.com/core')
  assert.equal(normalizeUrl('http://127.0.0.1:3000/'),'http://127.0.0.1:3000')
  for (const url of ['file:///tmp','http://remote.test','https://x?a','https://a:b@example.org']) assert.throws(()=>normalizeUrl(url))
})
test('discovery tolerates missing capabilities and extra health fields',async()=>{
  const c = new CoreClient('https://example.org',async url=>url.endsWith('/health')?
    Response.json({future:true}):new Response('',{status:404}))
  assert.deepEqual((await c.discover()).health,{future:true})
})
for (const role of ['worker','model_server','file_server']) test('account to revoke for '+role,async()=>{
  const calls = []
  const c = new CoreClient('https://example.org',async(url,options)=>{
    calls.push([new URL(url).pathname,options.method,options.headers.Authorization,options.body && JSON.parse(options.body)])
    assert.equal(options.redirect,'error')
    return Response.json({authenticated:true,token:'join',token_id:'id',control_plane:'https://example.org'})
  })
  const token = await mint(c,'account',role)
  const p = {node_id:'n',role,labels:['lab'],max_concurrency:2,providers:['local'],workspace:'/tmp',storage:'/files',
    backend:'ollama',endpoint:'http://localhost:11434',models:['a'],active_requests:0}
  await c.register(token,p)
  await c.heartbeat(token,'n',{cpu_percent:10})
  await c.revoke('account','n')
  assert.deepEqual(calls[0],['/api/auth/me','GET','Bearer account',undefined])
  assert.deepEqual(calls[1],['/api/nodes/tokens','POST','Bearer account',{role}])
  assert.deepEqual(calls[2].slice(0,3),['/api/nodes/register','POST','Bearer join'])
  const body = calls[2][3]
  assert.equal(body.role,role)
  assert.equal(body.max_concurrency,2)
  if (role==='worker') {
    assert.deepEqual(body.providers,p.providers)
    assert.equal(body.workspace,p.workspace)
    assert.ok(!body.backend)
    assert.ok(!body.storage)
  } else if (role==='file_server') {
    assert.equal(body.storage,p.storage)
    assert.equal(body.workspace,p.storage)
    assert.ok(!body.backend)
    assert.ok(!body.providers)
  } else {
    assert.equal(body.endpoint_url,p.endpoint)
    assert.deepEqual(body.models,p.models)
    assert.ok(!body.workspace)
    assert.ok(!body.storage)
  }
  assert.deepEqual(calls[3],['/api/nodes/n/heartbeat','POST','Bearer join',{cpu_percent:10}])
  assert.deepEqual(calls[4],['/api/nodes/n/revoke','POST','Bearer account',{}])
})
