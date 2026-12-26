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
