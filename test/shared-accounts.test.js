const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {randomBytes} = require('node:crypto')
const {
  SharedAccounts,sharedAccountsPath,accountId,encryptSecret,decryptSecret
} = require('../src/main/shared-accounts')

function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'blasto-accounts-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  return dir
}

test('shared account paths follow the OS and the test override',()=>{
  const home = '/Users/chris'
  assert.equal(sharedAccountsPath({},'darwin',home),path.join(home,'Library','Application Support','Blasto','shared-accounts.json'))
  assert.equal(sharedAccountsPath({APPDATA:'C:\\\\Users\\\\chris\\\\AppData\\\\Roaming'},'win32',home),
    path.join('C:\\\\Users\\\\chris\\\\AppData\\\\Roaming','Blasto','shared-accounts.json'))
  assert.equal(sharedAccountsPath({},'linux',home),path.join(home,'.config','Blasto','shared-accounts.json'))
  assert.equal(sharedAccountsPath({XDG_CONFIG_HOME:'/tmp/xdg'},'linux',home),path.join('/tmp/xdg','Blasto','shared-accounts.json'))
  assert.equal(sharedAccountsPath({BLASTO_SHARED_ACCOUNTS_PATH:'/tmp/custom-accounts.json'},'linux',home),
    path.resolve('/tmp/custom-accounts.json'))
})

test('AES-256-GCM wraps tokens as enc:v1 and round trips',()=>{
  const key = randomBytes(32)
  const sealed = encryptSecret(key,'session-token')
  assert.match(sealed,/^enc:v1:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/)
  assert.equal(decryptSecret(key,sealed),'session-token')
  assert.equal(encryptSecret(key,sealed),sealed)
  assert.equal(encryptSecret(key,null),null)
})

test('shared store writes schemaVersion 1, encrypts tokens and keeps public state clean',t=>{
  const dir = temp(t)
  const file = path.join(dir,'Blasto','shared-accounts.json')
  const store = new SharedAccounts(file)
  const account = store.upsert({
    baseUrl:'https://core.example.org',
    coreUrl:'https://core.example.org',
    email:'chris@example.org',
    displayName:'Chris Example',
    tokens:{accessToken:'access-secret',refreshToken:'refresh-secret',expiresAt:'2026-12-27T00:00:00.000Z',
      idToken:'id-secret',sessionCookie:'cookie-secret'}
  })
  assert.equal(account.id,accountId('https://core.example.org','chris@example.org'))
  const raw = JSON.parse(fs.readFileSync(file,'utf8'))
  assert.equal(raw.schemaVersion,1)
  assert.equal(raw.activeAccountId,account.id)
  assert.equal(raw.accounts.length,1)
  assert.deepEqual(Object.keys(raw.accounts[0]).sort(),
    ['addedAt','avatarUrl','baseUrl','coreUrl','displayName','email','id','lastUsedAt','tokens'])
  for (const field of ['accessToken','refreshToken','idToken','sessionCookie'])
    assert.match(raw.accounts[0].tokens[field],/^enc:v1:/)
  for (const secret of ['access-secret','refresh-secret','id-secret','cookie-secret'])
    assert.equal(JSON.stringify(raw).includes(secret),false)
  assert.equal(raw.accounts[0].tokens.expiresAt,'2026-12-27T00:00:00.000Z')
  const restored = new SharedAccounts(file)
  assert.equal(restored.active().tokens.accessToken,'access-secret')
  const view = restored.publicState()
  assert.equal(view.active.email,'chris@example.org')
  assert.equal(view.active.host,'core.example.org')
  assert.equal(JSON.stringify(view).includes('access-secret'),false)
  assert.equal(JSON.stringify(view).includes('tokens'),false)
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(path.dirname(file)).mode & 0o777,0o700)
    assert.equal(fs.statSync(file).mode & 0o777,0o600)
    assert.equal(fs.statSync(path.join(path.dirname(file),'shared-accounts.key')).mode & 0o777,0o600)
    assert.equal(fs.readFileSync(path.join(path.dirname(file),'shared-accounts.key')).length,32)
  }
})

test('account switch, add and sign out update activeAccountId',t=>{
  const dir = temp(t)
  const file = path.join(dir,'shared-accounts.json')
  const store = new SharedAccounts(file)
  const first = store.upsert({baseUrl:'https://one.example',coreUrl:'https://one.example',email:'one@example.org',
    tokens:{accessToken:'one'}})
  const second = store.upsert({baseUrl:'https://two.example',coreUrl:'https://two.example',email:'two@example.org',
    tokens:{accessToken:'two'}})
  assert.equal(store.data.activeAccountId,second.id)
  assert.equal(store.activate(first.id).tokens.accessToken,'one')
  assert.equal(JSON.parse(fs.readFileSync(file,'utf8')).activeAccountId,first.id)
  const next = store.signOut(first.id)
  assert.equal(next.id,second.id)
  store.signOutAll()
  assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),{schemaVersion:1,activeAccountId:null,accounts:[]})
})

test('missing activeAccountId restores the most recently used account',t=>{
  const dir = temp(t)
  const file = path.join(dir,'shared-accounts.json')
  const store = new SharedAccounts(file)
  store.upsert({baseUrl:'https://one.example',coreUrl:'https://one.example',email:'one@example.org',tokens:{accessToken:'one'}})
  store.upsert({baseUrl:'https://two.example',coreUrl:'https://two.example',email:'two@example.org',tokens:{accessToken:'two'}})
  const raw = JSON.parse(fs.readFileSync(file,'utf8'))
  raw.activeAccountId = null
  raw.accounts[0].lastUsedAt = '2026-01-01T00:00:00.000Z'
  raw.accounts[1].lastUsedAt = '2026-06-01T00:00:00.000Z'
  fs.writeFileSync(file,JSON.stringify(raw))
  const restored = new SharedAccounts(file)
  assert.equal(restored.pickActive().email,'two@example.org')
  const next = restored.signOut()
  assert.equal(next.email,'one@example.org')
  assert.equal(restored.data.accounts.length,1)
})

test('changes from several apps at once are all kept',async t=>{
  const {spawn} = require('node:child_process')
  const file = path.join(temp(t),'shared-accounts.json')
  new SharedAccounts(file)
  const source = `const {SharedAccounts} = require(${JSON.stringify(require.resolve('../src/main/shared-accounts'))})
    const store = new SharedAccounts(process.argv[1])
    for (let i = 0; i < 10; i++) store.upsert({coreUrl:'https://core.example',email:process.argv[2]+i+'@example.org',tokens:{accessToken:'t'}})`
  const codes = await Promise.all(['a','b','c'].map(name=>new Promise(resolve=>{
    spawn(process.execPath,['-e',source,file,name],{stdio:'inherit'}).on('close',resolve)
  })))
  assert.deepEqual(codes,[0,0,0])
  assert.equal(new SharedAccounts(file).data.accounts.length,30)
  assert.equal(fs.existsSync(file+'.lock'),false)
})

test('a change is saved when Windows first refuses to replace the file',t=>{
  const store = new SharedAccounts(path.join(temp(t),'shared-accounts.json'))
  const system = Object.getOwnPropertyDescriptor(process,'platform')
  t.after(()=>Object.defineProperty(process,'platform',system))
  Object.defineProperty(process,'platform',{...system,value:'win32'})
  const rename = fs.renameSync
  let refusals = 3
  t.mock.method(fs,'renameSync',(...args)=>{
    if (refusals-- > 0) throw Object.assign(Error('refused'),{code:'EPERM'})
    return rename(...args)
  })
  store.upsert({coreUrl:'https://core.example',email:'one@example.org',tokens:{accessToken:'one'}})
  assert.equal(store.active().email,'one@example.org')
})

test('a lock left by a stopped app does not block changes',t=>{
  const file = path.join(temp(t),'shared-accounts.json')
  const store = new SharedAccounts(file)
  fs.writeFileSync(file+'.lock','')
  fs.utimesSync(file+'.lock',new Date(Date.now()-60000),new Date(Date.now()-60000))
  store.upsert({coreUrl:'https://core.example',email:'one@example.org',tokens:{accessToken:'one'}})
  assert.equal(store.active().email,'one@example.org')
  assert.equal(fs.existsSync(file+'.lock'),false)
})

test('a cookie login replaces the previous bearer token',t=>{
  const file = path.join(temp(t),'shared-accounts.json')
  const store = new SharedAccounts(file)
  store.upsert({coreUrl:'https://core.example',email:'one@example.org',tokens:{accessToken:'old-bearer'}})
  const next = store.upsert({coreUrl:'https://core.example',email:'one@example.org',tokens:{accessToken:null,sessionCookie:'blasto_core=fresh'}})
  assert.equal(next.tokens.accessToken,null)
  assert.equal(next.tokens.sessionCookie,'blasto_core=fresh')
  assert.equal(store.active().tokens.accessToken,null)
})

test('fields and times saved by other Blasto apps are understood and kept',t=>{
  const file = path.join(temp(t),'shared-accounts.json')
  const store = new SharedAccounts(file)
  store.upsert({coreUrl:'https://core.example',email:'one@example.org',tokens:{accessToken:'one'}})
  store.upsert({coreUrl:'https://core.example',email:'two@example.org',tokens:{accessToken:'two'}})
  const raw = JSON.parse(fs.readFileSync(file,'utf8'))
  Object.assign(raw.accounts[0],{clientId:'vibe-desktop',lastUsedAt:Date.parse('2026-06-01T00:00:00Z')})
  raw.accounts[1].lastUsedAt = '2026-01-01T00:00:00.000Z'
  raw.activeAccountId = null
  fs.writeFileSync(file,JSON.stringify(raw))
  assert.equal(store.active().email,'one@example.org')
  store.activate(raw.accounts[1].id)
  assert.equal(JSON.parse(fs.readFileSync(file,'utf8')).accounts[0].clientId,'vibe-desktop')
  assert.deepEqual(store.signOutAll().map(account=>account.tokens.accessToken),['one','two'])
})

test('Node saves its own account beside one that another app saved',t=>{
  const store = new SharedAccounts(path.join(temp(t),'shared-accounts.json'))
  const core = 'https://core.example.org'
  const id = accountId(core,'ada@example.org')
  const saved = store.upsert({id,alternateId:'other',baseUrl:core,coreUrl:core,email:'ada@example.org',tokens:{sessionCookie:'blasto_core=abc'}})
  assert.equal(saved.id,id)
  const raw = JSON.parse(fs.readFileSync(store.file,'utf8'))
  raw.accounts[0].clientId = 'forge'
  fs.writeFileSync(store.file,JSON.stringify(raw))
  const beside = store.upsert({id,alternateId:'other',baseUrl:core,coreUrl:core,email:'ada@example.org',tokens:{sessionCookie:'blasto_core=node'}})
  assert.equal(beside.id,'other')
  const kept = JSON.parse(fs.readFileSync(store.file,'utf8')).accounts
  assert.equal(kept.find(account=>account.id===id).clientId,'forge')
  assert.equal(kept.length,2)
})

test('a key file that another app is still writing is waited for',t=>{
  const dir = temp(t)
  const file = path.join(dir,'shared-accounts.key')
  fs.writeFileSync(file,'')
  const key = randomBytes(32)
  const writer = require('node:child_process').spawn(process.execPath,
    ['-e',"setTimeout(()=>require('node:fs').writeFileSync(process.argv[1],Buffer.from(process.argv[2],'hex')),100)",file,key.toString('hex')])
  t.after(()=>writer.kill())
  assert.deepEqual(new SharedAccounts(path.join(dir,'shared-accounts.json')).key,key)
})

test('a detected model server is saved unless the person chose one',t=>{
  const {Store} = require('../src/main/store')
  const store = new Store(temp(t),null)
  const found = {role:'model_server',backend:'vllm',endpoint:'http://127.0.0.1:8000'}
  const model = ()=>[store.data.profiles.model_server.backend,store.data.profiles.model_server.endpoint]
  store.useDetected({role:'worker'})
  assert.deepEqual(model(),['ollama','http://127.0.0.1:11434'])
  store.useDetected(found)
  assert.deepEqual(model(),['vllm','http://127.0.0.1:8000'])
  store.useDetected({...found,backend:'llamacpp',endpoint:'http://127.0.0.1:8080'})
  assert.deepEqual(model(),['vllm','http://127.0.0.1:8000'])
})
