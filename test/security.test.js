const test = require('node:test')
const assert = require('node:assert/strict')
const {callback} = require('../src/main/deep-links')
const {Auth} = require('../src/main/auth')
const fs = require('node:fs')
test('rejects untrusted routes and ambiguous parameters',()=>{
  for (const link of ['https://auth/callback','blasto-node://auth.evil/callback','blasto-node://auth/other','blasto-node://user@auth/callback'])
    assert.equal(callback(link+'?state=x&token=y'),undefined)
  assert.equal(callback('blasto-node://auth/callback?state=x&token=a&token=b'),undefined)
})
test('state binds a single callback to a profile and expires',()=>{
  const auth = new Auth()
  const profile = {core:'https://example.org'}
  const begin = ()=>new URL(auth.begin(profile)).searchParams.get('state')
  const link = 'blasto-node://auth/callback?token=y&state='
  const state = begin()
  assert.equal(auth.consume(link+'wrong'),undefined)
  assert.deepEqual(auth.consume(link+state),{profile,token:'y'})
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
  assert.match(preload,/data-theme/)
})
