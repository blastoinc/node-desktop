const test = require('node:test')
const assert = require('node:assert/strict')
const {setupChecklistUrl,safeExternalUrl} = require('../src/main/links')

test('setup links stay on trusted hosts',()=>{
  assert.equal(setupChecklistUrl('https://core.example.org/base/'),'https://core.example.org/base/#settings')
  assert.equal(setupChecklistUrl('http://localhost:8765'),'http://localhost:8765/#settings')
  assert.equal(setupChecklistUrl('https://core.localhost'),'http://localhost:8765/#settings')
  assert.equal(setupChecklistUrl('https://core.localhost',{BLASTO_PORT:'9000'}),'http://localhost:9000/#settings')
  assert.throws(()=>setupChecklistUrl('http://remote.test'))
})
test('markdown links open only http, https and mailto',()=>{
  assert.equal(safeExternalUrl('https://github.com/blastoinc/core'),'https://github.com/blastoinc/core')
  assert.equal(safeExternalUrl('http://localhost:8765/docs'),'http://localhost:8765/docs')
  assert.equal(safeExternalUrl('mailto:support@blasto.dev'),'mailto:support@blasto.dev')
  for (const value of ['javascript:alert(1)','data:text/html,hi','file:///etc/passwd','https://user:pass@example.org','/relative','blasto-node://auth/callback',null])
    assert.throws(()=>safeExternalUrl(value),/invalid/)
})
