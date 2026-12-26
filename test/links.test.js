const test = require('node:test')
const assert = require('node:assert/strict')
const {adminUrl,setupChecklistUrl} = require('../src/main/links')

test('admin and setup links stay on trusted hosts',()=>{
  assert.equal(adminUrl('https://core.blasto.dev'),'https://admin.blasto.dev')
  assert.equal(adminUrl('http://localhost:8765'),'http://localhost:8081')
  assert.equal(adminUrl('https://core.localhost',{ADMIN_PUBLIC_URL:'https://admin.example.org'}),'https://admin.example.org')
  assert.equal(setupChecklistUrl('https://core.example.org/base/'),'https://core.example.org/base/#settings')
  assert.equal(setupChecklistUrl('http://localhost:8765'),'http://localhost:8765/#settings')
  assert.equal(setupChecklistUrl('https://core.localhost'),'http://localhost:8765/#settings')
  assert.equal(setupChecklistUrl('https://core.localhost',{BLASTO_PORT:'9000'}),'http://localhost:9000/#settings')
  assert.throws(()=>setupChecklistUrl('http://remote.test'))
})
