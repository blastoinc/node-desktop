const test = require('node:test')
const assert = require('node:assert/strict')
const {CoreClient,normalizeUrl} = require('../src/main/core-client')
const {config,keys,manifest,hostCommand,caddyfile} = require('../src/main/local-stack')
const {Runtime} = require('../src/main/node-runtime')

test('Core accepts hosted, self-hosted and local origins',()=>{
  for (const base of ['https://example.workers.dev','https://vps.example.org:8443/core',
    'http://localhost','https://localhost','https://core.localhost'])
    assert.equal(normalizeUrl(base+'/'),base)
  assert.throws(()=>normalizeUrl('http://localhost.example.org'))
})

test('local defaults, explicit opt-out and loopback bindings',()=>{
  const defaults = config({},{})
  assert.deepEqual(defaults,{worker:true,mode:'host',tls:false,port:8765,core:'http://localhost:8765'})
  assert.equal(config({worker:false},{}).worker,false)
  assert.equal(config({worker:true},{BLASTO_ENABLE_LOCAL_WORKER:'false'}).worker,false)
  assert.throws(()=>config({mode:'shell'},{}))
  const secure = config({tls:true,mode:'docker'},{})
  assert.equal(secure.mode,'docker')
  assert.equal(secure.core,'https://core.localhost')
  assert.deepEqual(manifest(secure).services.caddy.ports,['127.0.0.1:80:80','127.0.0.1:443:443'])
  assert.equal(manifest(defaults).services.core.environment.BLASTO_LOCAL_MODE,'true')
  const ai = {OPENAI_API_KEY:'a',ANTHROPIC_API_KEY:'b',XAI_API_KEY:'c',GEMINI_API_KEY:'d'}
  assert.deepEqual(keys({...ai,DOCKERHUB_TOKEN:'private',OTHER_API_KEY:'secret'}),ai)
})

test('Core and application services match the local Compose contract',()=>{
  const {services} = manifest(config({tls:true},{}))
  assert.deepEqual(services.core.ports,['127.0.0.1:8765:8765'])
  assert.equal(services.core.image,'blastoinc/core:${BLASTO_TAG:-latest}')
  const env = services.core.environment
  assert.equal(env.BLASTO_LOCAL_MODE,'true')
  for (const key of ['FOREMAN_SECRET_KEY','FOREMAN_NODE_TOKEN','LICENSE_ED25519_PUBLIC_KEY','ADMIN_PUBLIC_URL'])
    assert.ok(env[key].includes(key))
  for (const [i,name] of ['admin','bots','pulse','command-center','vibe'].entries()) {
    const app = services[name]
    assert.equal(app.image,'blastoinc/'+name+':${BLASTO_TAG:-latest}')
    assert.deepEqual(app.ports,['127.0.0.1:'+(8081+i)+':8080'])
    assert.equal(app.environment.CORE_URL,'http://core:8765')
    assert.equal(app.environment.CORE_PUBLIC_URL,'https://core.localhost')
    assert.equal(app.environment.ADMIN_PUBLIC_URL,env.ADMIN_PUBLIC_URL)
  }
  assert.deepEqual(services.caddy.profiles,['local-https','public'])
  assert.ok(caddyfile().includes('reverse_proxy /api/* core:8765'))
  assert.ok(caddyfile().includes('reverse_proxy command-center:8080'))
})

test('local workers share the Core command and token',()=>{
  const {worker} = manifest(config({mode:'docker'},{})).services
  assert.equal(worker.image,'blastoinc/core-worker:${BLASTO_TAG:-latest}')
  assert.deepEqual(worker.profiles,['worker'])
  assert.equal(worker.network_mode,'service:core')
  assert.deepEqual(worker.command,['worker','--control-plane','http://127.0.0.1:8765','--node-id','local','--execute'])
  for (const k of ['FOREMAN_NODE_TOKEN','FIREWORKS_API_KEY','AWS_BEARER_TOKEN_BEDROCK','OPENAI_API_KEY'])
    assert.equal(worker.environment[k],'${'+k+':-}')
  assert.deepEqual(hostCommand(9876),['blasto','worker','--control-plane','http://127.0.0.1:9876','--node-id','local','--execute'])
})

test('a successful heartbeat starts execution without a grant',async t=>{
  const runtime = new Runtime(()=>{},async()=>({}))
  t.after(()=>runtime.stop())
  let started = false
  await runtime.start({heartbeat:async()=>({ttl:60,lease_ids:[]})},{role:'worker',node_id:'local'},'token',
    {start(){started=true},stop(){}})
  assert.ok(started)
  assert.equal(runtime.status,'connected')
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
  delete detail.status
  detail.renewUrl='javascript:alert(1)'
  await assert.rejects(client.me('secret'),err=>err.code===detail.code && !err.renewUrl)
  await runtime.start({heartbeat:async()=>({})},{role:'worker'},'secret')
  assert.equal(runtime.billing,null)
})
