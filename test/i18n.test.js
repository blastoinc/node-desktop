const test = require('node:test')
const assert = require('node:assert/strict')
const en = require('../src/shared/locales/en.json')
const es = require('../src/shared/locales/es.json')
const {guides} = require('../src/shared/help')
const placeholders = s => (s.match(/\{\w+\}/g)||[]).sort()
test('catalogs match, including repeated substitutions',()=>{
  assert.deepEqual(Object.keys(en).sort(),Object.keys(es).sort())
  for (const key of Object.keys(en)) {
    assert.ok(en[key].trim() && es[key].trim(),key)
    assert.deepEqual(placeholders(en[key]),placeholders(es[key]),key)
  }
  const html = require('node:fs').readFileSync('src/renderer/index.html','utf8')
  for (const [,key] of html.matchAll(/data-t="([^"]+)"/g)) assert.ok(en[key],key)
})
test('six translated guides with identical IDs',()=>{
  assert.equal(new Set(guides.en.map(d=>d.id)).size,6)
  assert.deepEqual(guides.en.map(d=>d.id),guides.es.map(d=>d.id))
  for (const docs of Object.values(guides)) for (const doc of docs) {
    assert.ok(doc.title && doc.body.length>400)
  }
})
