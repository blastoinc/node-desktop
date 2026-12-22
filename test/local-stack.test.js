const test = require('node:test')
const assert = require('node:assert/strict')
const {generateKeyPairSync,sign} = require('node:crypto')
const {CoreClient,normalizeUrl} = require('../src/main/core-client')
const {config,keys,manifest,authorize} = require('../src/main/local-stack')
const {Runtime} = require('../src/main/node-runtime')

test('Core accepts hosted, self-hosted and local origins',()=>{
  for (const base of ['https://example.workers.dev','https://vps.example.org:8443/core',
    'http://localhost','https://localhost','https://core.localhost'])
    assert.equal(normalizeUrl(base+'/'),base)
  assert.throws(()=>normalizeUrl('http://localhost.example.org'))
})

test('local defaults, explicit opt-out and loopback bindings',()=>{
  const defaults = config({},{})
  assert.deepEqual(defaults,{worker:true,mode:'host',tls:false,core:'http://localhost'})
  assert.equal(config({worker:false},{}).worker,false)
  assert.equal(config({worker:true},{BLASTO_ENABLE_LOCAL_WORKER:'false'}).worker,false)
  assert.throws(()=>config({mode:'shell'},{}))
  const secure = config({tls:true,mode:'docker'},{})
  assert.equal(secure.mode,'docker')
  assert.equal(secure.core,'https://core.localhost')
  assert.deepEqual(manifest(secure).services.gateway.ports,['127.0.0.1:443:443'])
  assert.equal(manifest(defaults).services.core.environment.BLASTO_LOCAL_MODE,'true')
  const ai = {OPENAI_API_KEY:'a',ANTHROPIC_API_KEY:'b',XAI_API_KEY:'c',GEMINI_API_KEY:'d'}
  assert.deepEqual(keys({...ai,DOCKERHUB_TOKEN:'private',OTHER_API_KEY:'secret'}),ai)
})

test('signed execution is bound to node, audience and expiry',()=>{
  const {privateKey,publicKey} = generateKeyPairSync('ed25519')
  const pem = publicKey.export({type:'spki',format:'pem'})
  const payload = Buffer.from(JSON.stringify({aud:'blasto-worker',status:'active',node_id:'n',exp:100}))
  const grant = {payload:payload.toString('base64url'),signature:sign(null,payload,privateKey).toString('base64url')}
  assert.equal(authorize(grant,'n',pem,90000),10000)
  assert.throws(()=>authorize(grant,'n',pem,100000))
  assert.throws(()=>authorize(grant,'other',pem,90000))
  assert.throws(()=>authorize({...grant,signature:'invalid'},'n',pem,90000))
  assert.throws(()=>authorize(null,'n',pem))
})

test('suspension takes priority over health and stops execution until retry',async t=>{
  const detail = {code:'LICENSE_SUSPENDED',status:'suspended_unpaid',renewUrl:'https://billing.example/pay'}
  const client = new CoreClient('http://localhost',async url=>url.endsWith('/health') ?
    Response.json({}) : Response.json(detail,{status:402}))
  await assert.rejects(client.discover(),{code:detail.code,renewUrl:detail.renewUrl})
  const runtime = new Runtime(()=>{},async()=>({}))
  t.after(()=>runtime.stop())
  let stopped = false
  await runtime.start(client,{role:'worker',node_id:'n'},'secret',{start:assert.fail,stop(){stopped=true}})
  assert.ok(stopped)
  assert.equal(runtime.status,'billingLocked')
  assert.equal(runtime.timer,undefined)
  assert.equal(runtime.billing.renewUrl,detail.renewUrl)
  detail.renewUrl='javascript:alert(1)'
  await assert.rejects(client.me('secret'),err=>err.code===detail.code && !err.renewUrl)
  await runtime.start({heartbeat:async()=>({})},{role:'worker'},'secret')
  assert.equal(runtime.billing,null)
})
