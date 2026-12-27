const test = require('node:test')
const assert = require('node:assert/strict')
const {callback} = require('../src/main/deep-links')
const {Auth} = require('../src/main/auth')
const fs = require('node:fs')
test('rejects untrusted routes and ambiguous parameters',()=>{
  for (const link of ['https://auth/callback','blasto-node://auth.evil/callback','blasto-node://auth/other','blasto-node://user@auth/callback'])
    assert.equal(callback(link+'?state=x&code=y'),undefined)
  assert.equal(callback('blasto-node://auth/callback?state=x&code=a&code=b'),undefined)
  assert.equal(callback('blasto-node://auth/callback?state=x&code=a&error=access_denied'),undefined)
  assert.equal(callback('blasto-node://auth/callback?state=x&token=y'),undefined)
})
test('state binds a single callback to a profile and expires',()=>{
  const auth = new Auth()
  const profile = {core:'https://example.org'}
  const begin = ()=>new URL(auth.begin(profile)).searchParams.get('state')
  const link = 'blasto-node://auth/callback?code=y&state='
  const state = begin()
  assert.equal(auth.consume(link+'wrong'),undefined)
  const {verifier} = auth.pending
  assert.deepEqual(auth.consume(link+state),{profile,code:'y',verifier})
  assert.equal(auth.consume(link+state),undefined)
  const expired = begin()
  auth.pending.expires=0
  assert.equal(auth.consume(link+expired),undefined)
})
test('isolated sandbox and restricted bridge',()=>{
  const main = fs.readFileSync('src/main/index.js','utf8')
  for (const pattern of [/contextIsolation:\s*true/,/nodeIntegration:\s*false/,/sandbox:\s*true/,/senderFrame/,/setWindowOpenHandler/]) assert.match(main,pattern)
  const preload = fs.readFileSync('src/preload/index.js','utf8')
  assert.match(preload,/contextBridge.exposeInMainWorld/)
  assert.doesNotMatch(preload,/invoke\(action|require\('node:/)
  // The preload runs before the page has any element, so touching one would stop it before the bridge exists.
  assert.doesNotMatch(preload,/document\./)
})
test('only the latest sign-in attempt can finish',async()=>{
  const main = fs.readFileSync('src/main/index.js','utf8')
  const between = (from,to)=>main.slice(main.indexOf(from) + from.length,main.indexOf(to,main.indexOf(from)))
  const auth = new Auth()
  const link = ()=>'blasto-node://auth/callback?code=y&state=' + new URL(auth.begin({core:'https://example.org'})).searchParams.get('state')
  const commands = []
  let stopped = 0
  const stopQr = ()=>{ stopped++ }
  // Starting a QR code ends the browser sign-in, even while Core is still creating the code.
  const start = new Function('auth','stopQr','normalizeBlastoUrl','store','coreFor','publish',
    'let loginError\nreturn async value=>{' + between("case 'startQrLogin': {","case 'startQrLink'").replace(/\}\s*$/,'') + '}')(
    auth,stopQr,value=>value,{data:{},save() {}},()=>({qrCreate:async()=>{ throw Error('offline') }}),()=>{})
  const old = link()
  const starting = start('https://example.org')
  assert.equal(auth.consume(old),undefined)
  await assert.rejects(starting,{message:'offline'})
  // A finished browser sign-in ends an open QR code.
  const receive = new Function('auth','stopQr','open','command','let loginError\nreturn link=>{' + between('function receive(link) {','\nasync function ready') .replace(/\}\s*$/,'') + '}')(
    auth,stopQr,()=>{},async(...args)=>{ commands.push([args[0],stopped]) })
  receive(old)
  assert.deepEqual([stopped,commands],[0,[]])
  receive(link())
  assert.deepEqual([stopped,commands],[1,[['callback',1]]])
  assert.match(between("case 'signInPassword': {","case 'startQrLogin'"),/^\s*auth\.pending = null/)
  assert.match(between("case 'switchAccount': {","case 'signOutAccount'"),/^\s*stopQr\(\)/)
  assert.match(between("case 'cancelAddAccount':","case 'switchAccount'"),/stopQr\(\)/)
  assert.match(between('async function rememberAccount(','async function endSessions'),/auth\.pending = null/)
})
test('renderer state never includes shared account tokens',()=>{
  const main = fs.readFileSync('src/main/index.js','utf8')
  const html = fs.readFileSync('src/renderer/index.html','utf8')
  const app = fs.readFileSync('src/renderer/app.js','utf8')
  const store = fs.readFileSync('src/main/shared-accounts.js','utf8')
  assert.match(main,/accounts:shared.accounts,activeAccount:shared.active/)
  assert.doesNotMatch(main,/accounts:shared.accounts.*tokens/)
  assert.doesNotMatch(html+app,/accessToken|refreshToken|idToken|sessionCookie|pollToken/)
  assert.match(html,/<form id="passwordLogin" method="post">/)
  assert.match(html,/name="username"[^>]*autocomplete="username"|autocomplete="username"[^>]*name="username"/)
  assert.match(html,/name="password"[^>]*autocomplete="current-password"|autocomplete="current-password"[^>]*name="password"/)
  assert.match(html,/<button type="submit"[^>]*data-t="signInPassword"|data-t="signInPassword"/)
  assert.doesNotMatch(html.match(/<form id="passwordLogin"[\s\S]*?<\/form>/)[0],/autocomplete="off"/)
  assert.match(html,/<button type="submit" id="signInCore"/)
  assert.match(main,/shell.openExternal\(auth.begin/)
  assert.match(store,/enc:v1:/)
  assert.match(store,/BLASTO_SHARED_ACCOUNTS_PATH/)
  assert.match(store,/0o700/)
  assert.match(store,/0o600/)
  assert.match(store,/flag:'wx'/)
  assert.doesNotMatch(html+app,/https:\/\/core\.blasto\.dev|https:\/\/node\.blasto\.dev/)
  assert.doesNotMatch(fs.readFileSync('src/main/store.js','utf8'),/core:'https:\/\/core\.blasto\.dev'/)
  assert.match(main,/login:!signed && !anyNodeToken\(\) \|\| addingAccount/)
  assert.match(main,/ownsNode\(store\.data\.nodeAccountId,accounts\?\.active\(\)\)/)
  assert.match(main,/await reconcileNodeAccount\(\)/)
  assert.equal(main.match(/catch \(err\) \{ noteFailure\(err\) \}/g).length,2)
  assert.match(main,/if \(!profileReady\(p\)\) \{ publish\('setup'\); return \}/)
  assert.match(main,/try \{ accounts\.watch\(/)
  // Every path that changes accounts takes a turn, and automatic ones wait for theirs.
  assert.equal(main.match(/await turns\.next\(async\(\)=>\{/g).length,2)
  assert.match(main,/turns\[wait \? 'next' : 'now'\]\(\(\)=>execute\(action,value\)\)/)
  assert.match(main,/command\('callback',result,true\)/)
  assert.match(main,/linkSource\(currentAccount\(\),p,token\)/)
  assert.match(app,/if \(!\$\('core'\)\.value\) \$\('core'\)\.value = data\.profile\.core \|\| data\.lastBlastoUrl/)
  assert.match(app,/const current = data\?\.qr/)
  assert.match(main,/async function dropNodeSession\(\) \{\n  auth\.pending = null\n  retireRuntime\(\)/)
  // A sign-in shows the connection of its own account before it replaces anything.
  assert.match(main,/const changed = showConnection\(account\)\n[^\n]*\n  if \(store\.token\(\) && selected\(\)\.status !== 'connected'\) \{\n    if \(store\.registered\(store\.data,store\.memory\)\.length === 1\) await dropNodeSession\(\)\n    else disconnectRole\(\)/)
  // The renderer gets a list of connections without their tokens.
  const list = main.slice(main.indexOf('function publicConnections'),main.indexOf('function otherProfiles'))
  assert.match(list,/return \{key,active,paused,status,/)
  assert.doesNotMatch(list,/token/i)
  assert.equal(main.match(/if \(!current\(\)\) return/g).length,2)
  assert.match(main,/case 'cancelAddAccount':\n      auth\.pending = null/)
  assert.match(main,/alternateId:accountId\(core,'node:' \+ identity\.subject\)/)
})
