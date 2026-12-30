const test = require('node:test')
const assert = require('node:assert/strict')
const {CoreClient,normalizeUrl,normalizeBlastoUrl,linkCode} = require('../src/main/core-client')
const {mint} = require('../src/main/auth')
test('normalizes base paths and rejects credential leaks',()=>{
  assert.equal(normalizeUrl(' https://EXAMPLE.com/core/// '),'https://example.com/core')
  assert.equal(normalizeUrl('http://127.0.0.1:3000/'),'http://127.0.0.1:3000')
  for (const url of ['file:///tmp','http://remote.test','https://x?a','https://a:b@example.org']) assert.throws(()=>normalizeUrl(url))
})
test('bare Blasto hosts become HTTPS and loopback HTTP stays explicit',()=>{
  assert.equal(normalizeBlastoUrl('core.example.org'),'https://core.example.org')
  assert.equal(normalizeBlastoUrl(' https://core.example.org/base/// '),'https://core.example.org/base')
  assert.equal(normalizeBlastoUrl('http://localhost:8765'),'http://localhost:8765')
  assert.equal(normalizeBlastoUrl('http://127.0.0.1:8765'),'http://127.0.0.1:8765')
  assert.equal(normalizeBlastoUrl('core.example.org:8443'),'https://core.example.org:8443')
  assert.equal(normalizeBlastoUrl('localhost:8765'),'https://localhost:8765')
  assert.throws(()=>normalizeBlastoUrl(''))
  assert.throws(()=>normalizeBlastoUrl('http://core.example.org'))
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
  const p = {node_id:'n',role,providers:['local'],workspace:'/tmp',storage:'/files',
    backend:'ollama',endpoint:'http://localhost:11434',models:['a'],active_requests:0}
  await c.register(token,p)
  await c.heartbeat(token,'n',{cpu_percent:10})
  await c.revoke('account','n')
  assert.deepEqual(calls[0],['/api/auth/me','GET','Bearer account',undefined])
  assert.deepEqual(calls[1],['/api/nodes/tokens','POST','Bearer account',{role}])
  assert.deepEqual(calls[2].slice(0,3),['/api/nodes/register','POST','Bearer join'])
  const body = calls[2][3]
  assert.equal(body.role,role)
  assert.deepEqual(body.labels,[])
  assert.equal(body.max_concurrency,1)
  if (role==='worker') {
    assert.deepEqual(body.providers,p.providers)
    assert.equal(body.workspace,p.workspace)
    assert.ok(!body.backend)
    assert.ok(!body.storage)
  } else if (role==='file_server') {
    assert.equal(body.storage,p.storage)
    assert.equal(body.endpoint_url,'http://127.0.0.1:9001')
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
test('registration sends nothing that identifies the computer', async () => {
  let body
  const c = new CoreClient('https://example.org', async (_url, options) => {
    body = JSON.parse(options.body)
    return Response.json({ok:true})
  })
  await c.register('join', {node_id:'n', role:'worker', providers:['local'], workspace:'/tmp'})
  assert.deepEqual(Object.keys(body).sort(), ['capabilities','labels','max_concurrency','node_id','providers','role','workspace'])
  assert.deepEqual(Object.keys(body.capabilities).sort(), ['arch','max_concurrency','os'])
})
test('QR create and status use the canonical v1 routes', async () => {
  const calls = []
  const c = new CoreClient('https://core.example.org', async (url, options) => {
    calls.push([url, options.method, options.headers, options.body && JSON.parse(options.body)])
    if (url.endsWith('/api/auth/qr/create')) return Response.json({challengeId:'ch1',pollToken:'poll',expiresIn:90})
    return Response.json({status:'pending'})
  })
  assert.deepEqual(await c.qrCreate('approve'), {challengeId:'ch1',pollToken:'poll',expiresIn:90})
  assert.deepEqual(await c.qrStatus('ch1','poll'), {status:'pending'})
  assert.equal(calls[0][0], 'https://core.example.org/api/auth/qr/create')
  assert.equal(calls[0][1], 'POST')
  assert.deepEqual(calls[0][3], {mode:'approve'})
  assert.equal(calls[1][0], 'https://core.example.org/api/auth/qr/status?challengeId=ch1')
  assert.equal(calls[1][1], 'GET')
  assert.equal(calls[1][2]['X-QR-Poll-Token'], 'poll')
})
test('an approved QR code signs in with the Core cookie and a link code comes from the QR address', async () => {
  const c = new CoreClient('https://core.example.org', async () => Response.json(
    {status:'approved',email:'chris@example.org',tokens:{accessToken:'app-only',refreshToken:'r'}},
    {headers:{'set-cookie':'blasto_core=signed; HttpOnly; Secure'}}))
  assert.equal((await c.qrStatus('ch1','poll')).token, 'cookie:blasto_core=signed')
  assert.equal(linkCode({challengeId:'ch2',qrUri:'blasto://qr-login?v=1&core=https%3A%2F%2Fcore.example.org&mode=link&code=code-2'}), 'code-2')
  assert.equal(linkCode({code:'code-1'}), 'code-1')
  assert.equal(linkCode({qrUri:'https://core.example.org/?code=x'}), '')
  assert.equal(linkCode({}), '')
})
test('password login keeps a session cookie when Core returns no token', async () => {
  const c = new CoreClient('https://core.example.org', async (url, options) => {
    assert.equal(url, 'https://core.example.org/auth/login')
    assert.equal(options.method, 'POST')
    assert.deepEqual(JSON.parse(options.body), {username:'chris',password:'secret'})
    return new Response('', {status:302, headers:{'set-cookie':'blasto_core=abc; HttpOnly'}})
  })
  assert.equal(await c.passwordLogin('chris','secret'), 'cookie:blasto_core=abc')
  const me = new CoreClient('https://core.example.org', async (_url, options) => {
    assert.equal(options.headers.Cookie, 'blasto_core=abc')
    return Response.json({authenticated:true,login:'chris'})
  })
  assert.equal((await me.me('cookie:blasto_core=abc')).login, 'chris')
})
test('exchanges a browser sign-in code for a Core session', async () => {
  const c = new CoreClient('https://core.example.org', async (url, {body}) => {
    assert.equal(url, 'https://core.example.org/token')
    assert.deepEqual(Object.fromEntries(new URLSearchParams(body)), {grant_type:'authorization_code',
      client_id:'node-desktop', code:'one', code_verifier:'two', redirect_uri:'blasto-node://auth/callback'})
    return Response.json({token_type:'session'}, {headers:{'set-cookie':'blasto_core=abc; HttpOnly'}})
  })
  assert.equal(await c.exchangeCode('one','two'), 'cookie:blasto_core=abc')
  const second = new CoreClient('https://core.example.org', async () => Response.json({token_type:'session'},
    {headers:[['set-cookie','blasto_core=abc; HttpOnly'],['set-cookie','blasto_core_mfa=def; HttpOnly']]}))
  assert.equal(await second.exchangeCode('one','two'), 'cookie:blasto_core=abc; blasto_core_mfa=def')
  const refused = new CoreClient('https://core.example.org', async () => Response.json({error:'invalid_grant'}, {status:400}))
  await assert.rejects(refused.exchangeCode('one','two'), /400/)
})
test('an older Core that refuses work for its license is an ordinary error', async () => {
  for (const [status, answer] of [[402, {error:{code:'LICENSE_SUSPENDED',renewUrl:'https://billing.example/pay'}}],
    [402, {code:'FREE_PREMIUM_LIMIT'}], [409, {error:{code:'machine_already_claimed'}}]]) {
    const c = new CoreClient('https://example.org', async () => Response.json(answer, {status}))
    await assert.rejects(c.heartbeat('join', 'n', {cpu_percent:1}), {message:String(status)})
  }
})
test('cookie sessions name Core as their origin', async () => {
  const origins = []
  const c = new CoreClient('https://core.example.org', async (_url, options) => {
    origins.push(options.headers.Origin)
    return Response.json({token:'node-token'})
  })
  await c.passwordLogin('chris','secret')
  await c.mint('cookie:blasto_core=abc','worker')
  await c.mint('access-token','worker')
  assert.deepEqual(origins, ['https://core.example.org','https://core.example.org',undefined])
})
test('sign-out ends the Core session and reports a Core that does not confirm', async () => {
  const calls = []
  const c = new CoreClient('https://core.example.org', async (url, {method,headers,body}) => {
    calls.push([method,new URL(url).pathname,headers.Cookie,headers.Origin,JSON.parse(body)])
    return Response.json({ok:true})
  })
  assert.equal(await c.endSession('cookie:blasto_core=abc'), true)
  assert.equal(await c.endSession('access-token'), true)
  assert.deepEqual(calls, [
    ['POST','/auth/logout','blasto_core=abc','https://core.example.org',{}],
    ['POST','/revoke',undefined,undefined,{token:'access-token'}]
  ])
  const refused = new CoreClient('https://core.example.org', async () => new Response('', {status:403}))
  assert.equal(await refused.endSession('access-token'), false)
  const offline = new CoreClient('https://core.example.org', async () => { throw Error('offline') })
  assert.equal(await offline.endSession('access-token'), false)
})
