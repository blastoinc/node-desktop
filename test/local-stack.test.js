const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {CoreClient,normalizeUrl} = require('../src/main/core-client')
const {config,keys,manifest,stackSettings,savedToken,hostCommand,caddyfile} = require('../src/main/local-stack')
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

test('new stacks generate persistent credentials under the current names',()=>{
  const first = stackSettings('')
  assert.ok(/^CORE_SECRET_KEY=[a-f0-9]{64}$/m.test(first.contents))
  assert.ok(/^local\.[a-f0-9]{64}$/.test(first.token))
  assert.ok(first.contents.includes('BLASTO_NODE_TOKEN='+first.token+'\n'))
  assert.ok(!/^(FOREMAN_SECRET_KEY|FOREMAN_NODE_TOKEN|BLASTO_SECRET)=/m.test(first.contents))
  assert.ok(stackSettings(first.contents).contents===first.contents)
})

test('upgrades preserve the local secret and apply the node prefix exactly once',()=>{
  const key = 'a'.repeat(64)
  const raw = 'b'.repeat(64)
  const other = ['# stack','POSTGRES_PASSWORD=existing','MINIO_ROOT_PASSWORD=existing','FOREMAN_API_TOKEN=existing']
  for (const [secretName,tokenName,value] of [
    ['BLASTO_SECRET','BLASTO_NODE_TOKEN',raw],
    ['FOREMAN_SECRET_KEY','FOREMAN_NODE_TOKEN','local.'+raw],
    ['CORE_SECRET_KEY','BLASTO_NODE_TOKEN','local.'+raw]
  ]) {
    const previous = [secretName+'='+key,...other,tokenName+'='+value,''].join('\r\n')
    const migrated = stackSettings(previous)
    assert.equal(migrated.token,'local.'+raw)
    assert.equal(migrated.contents,['CORE_SECRET_KEY='+key,...other,'BLASTO_NODE_TOKEN=local.'+raw,''].join('\r\n'))
    assert.deepEqual(stackSettings(migrated.contents),migrated)
  }
})

test('current keys win over aliases regardless of order and invalid credentials fail closed',()=>{
  const current = ['CORE_SECRET_KEY='+'a'.repeat(64),'BLASTO_NODE_TOKEN=local.'+'b'.repeat(64)]
  const old = ['FOREMAN_SECRET_KEY='+'c'.repeat(64),'BLASTO_SECRET='+'d'.repeat(64),'FOREMAN_NODE_TOKEN=local.'+'e'.repeat(64)]
  assert.ok(stackSettings(old.join('\n')).contents.startsWith('CORE_SECRET_KEY='+'c'.repeat(64)+'\n'))
  for (const lines of [[...old,...current],[...current,...old]]) {
    const {contents} = stackSettings(lines.join('\n'))
    assert.deepEqual(contents.split('\n').filter(line=>/^(CORE_SECRET_KEY|BLASTO_NODE_TOKEN)=/.test(line)),current)
    assert.doesNotMatch(contents,/^(FOREMAN_SECRET_KEY|FOREMAN_NODE_TOKEN|BLASTO_SECRET)=/m)
  }
  for (const invalid of ['CORE_SECRET_KEY=','BLASTO_NODE_TOKEN=local.local.'+'b'.repeat(64)])
    assert.throws(()=>stackSettings([...old,invalid].join('\n')),/stackFailed/)
})

test('Core and application services match the local Compose contract',()=>{
  const {services} = manifest(config({tls:true},{}))
  assert.deepEqual(services.core.ports,['127.0.0.1:8765:8765'])
  assert.equal(services.core.image,'blastoinc/core:${BLASTO_TAG:-latest}')
  const env = services.core.environment
  assert.equal(env.BLASTO_LOCAL_MODE,'true')
  const auth = JSON.parse(fs.readFileSync(path.join(__dirname,'../spec/service.blastospec'),'utf8')).localStack.authorization
  assert.equal(env[auth.secretKey],'${CORE_SECRET_KEY:?Missing local secret}')
  assert.equal(env[auth.workerToken],'${BLASTO_NODE_TOKEN:-}')
  assert.equal(env[auth.apiToken],'${CORE_API_TOKEN:-${FOREMAN_API_TOKEN:-}}')
  assert.equal(env.FOREMAN_SECRET_KEY,env.CORE_SECRET_KEY)
  assert.equal(env.FOREMAN_NODE_TOKEN,env.BLASTO_NODE_TOKEN)
  assert.equal(env.FOREMAN_API_TOKEN,env.CORE_API_TOKEN)
  for (const key of ['LICENSE_ED25519_PUBLIC_KEY','ADMIN_PUBLIC_URL'])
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
  assert.equal(worker.environment.FOREMAN_NODE_TOKEN,worker.environment.BLASTO_NODE_TOKEN)
  for (const k of ['BLASTO_NODE_TOKEN','FIREWORKS_API_KEY','AWS_BEARER_TOKEN_BEDROCK','OPENAI_API_KEY'])
    assert.equal(worker.environment[k],'${'+k+':-}')
  assert.deepEqual(hostCommand(9876),['blasto-node','worker','--control-plane','http://127.0.0.1:9876','--node-id','local','--execute'])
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

test('the installed worker token can be read back after an account change',t=>{
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'blasto-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  assert.equal(savedToken(dir),undefined)
  const {contents,token} = stackSettings('EXTRA=1\r\n')
  fs.writeFileSync(path.join(dir,'.env'),contents)
  assert.equal(savedToken(dir),token)
  fs.writeFileSync(path.join(dir,'.env'),'BLASTO_NODE_TOKEN=other\n')
  assert.equal(savedToken(dir),undefined)
})
