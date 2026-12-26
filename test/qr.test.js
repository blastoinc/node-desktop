const test = require('node:test')
const assert = require('node:assert/strict')
const {matrix,svg,approvePayload,linkPayload} = require('../src/main/qr')

test('QR payloads follow the canonical v1 protocol',()=>{
  assert.equal(
    approvePayload('https://core.example.org','ch 1'),
    'blasto://qr-login?v=1&core=https%3A%2F%2Fcore.example.org&mode=approve&challenge=ch%201'
  )
  assert.equal(
    linkPayload('https://core.example.org','link-9'),
    'blasto://qr-login?v=1&core=https%3A%2F%2Fcore.example.org&mode=link&code=link-9'
  )
})
test('QR encoder returns a square matrix and SVG for login payloads',()=>{
  const payload = approvePayload('https://core.example.org','challenge-1')
  const modules = matrix(payload)
  assert.equal(modules.length, 41)
  assert.equal(modules[0].length, 41)
  assert.equal(modules[0][0], true)
  assert.equal(modules[34][34], true)
  assert.equal(modules[8][33], true)
  const image = svg(payload)
  assert.match(image, /^<svg /)
  assert.match(image, /<path /)
})
