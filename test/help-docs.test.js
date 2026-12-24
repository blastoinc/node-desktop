const test = require('node:test')
const assert = require('node:assert/strict')
const {ask,guides} = require('../src/shared/help')
const {search} = require('../src/shared/bm25')
const {CoreClient} = require('../src/main/core-client')
for (const [language,q,id] of [['en','ollama','ai-worker-mode'],['es','proveedores','compute-node-mode'],
  ['en','localhost storage','file-server-mode'],['es','almacenamiento localhost','file-server-mode']]) {
  test('rank and cite grounded excerpts in '+language,async()=>{
    assert.equal(search(guides[language],q)[0].id,id)
    for (const client of [null,new CoreClient('https://example.org',async()=>new Response('',{status:404}))]) {
      const result = await ask(q,language,client)
      assert.ok(result.local)
      assert.equal(result.citations[0].id,id)
      assert.ok(result.citations[0].body.includes(result.answer.split('\n\n')[0]))
    }
  })
}
test('online help gets versioned context',async()=>{
  let sent
  const client = new CoreClient('https://example.org',async(url,opts)=>{
    sent = {url,...JSON.parse(opts.body)}
    return Response.json({answer:'Ready',citations:['getting-started']})
  })
  const reply = await ask('setup','en',client,'token')
  assert.equal(sent.url,'https://example.org/api/help/ask')
  assert.equal(sent.app,'node-desktop')
  assert.equal(sent.version,require('../package.json').version)
  assert.ok(sent.context_docs.length)
  assert.equal(reply.answer,'Ready')
  assert.equal(reply.citations[0].id,'getting-started')
})
