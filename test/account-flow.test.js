const test = require('node:test')
const assert = require('node:assert/strict')
const {
  Turns,linkSource,signedInProfile,nodeCredential,personKey,accountsOfPerson,accountForNode,ownsNode
} = require('../src/main/account-flow')

test('an approved sign-in waits for a sign-out, and a second action is refused',async()=>{
  const turns = new Turns()
  const order = []
  let finish
  const signOut = turns.now(async()=>{
    await new Promise(resolve=>{ finish = resolve })
    order.push('signed out')
  })
  await assert.rejects(turns.now(()=>order.push('switched')),{message:'busy'})
  const approved = turns.next(async()=>{ await null; order.push('signed in') })
  const sync = turns.next(()=>order.push('synced'))
  finish()
  await Promise.all([signOut,approved,sync])
  assert.deepEqual(order,['signed out','signed in','synced'])
  assert.equal(await turns.now(()=>'free'),'free')
})
test('a failed action lets the next one run',async()=>{
  const turns = new Turns()
  const failed = turns.now(()=>{ throw Error('401') })
  const next = turns.next(()=>'ran')
  await assert.rejects(failed,{message:'401'})
  assert.equal(await next,'ran')
})
test('device linking sends a credential only to its own Core',()=>{
  const local = {core:'http://localhost:8080'}
  const account = {coreUrl:'https://core.example.org',tokens:{sessionCookie:'abc'}}
  assert.deepEqual(linkSource(account,local,'node-token'),{core:'https://core.example.org',credential:'cookie:abc'})
  assert.deepEqual(linkSource({...account,tokens:{}},local,'node-token'),{core:local.core,credential:'node-token'})
  assert.equal(linkSource(null,local,undefined),null)
})
test('a browser sign-in does not bring back the previous local worker',()=>{
  const pending = {role:'worker',core:'https://core.example.org',workspace:'/work',providers:['claude'],
    node_id:'local',localMode:'host',localPort:8080}
  const profile = signedInProfile(pending,{role:'worker',node_id:'node-new'})
  assert.equal(profile.node_id,'node-new')
  assert.equal(profile.localMode,undefined)
  assert.equal(profile.localPort,undefined)
  assert.equal(profile.workspace,'/work')
  assert.equal(profile.core,'https://core.example.org')
})
test('an account from another Blasto app needs one sign-in before it can register a node',()=>{
  const core = 'https://core.example.org'
  const pulse = {id:'https://pulse.example.org|Ada@example.org',coreUrl:core,email:'Ada@example.org',clientId:'pulse-desktop',
    tokens:{accessToken:'pulse-token'}}
  const node = {id:core + '|ada@example.org',coreUrl:core,email:'ada@example.org',tokens:{sessionCookie:'blasto_core=abc'}}
  const grace = {id:core + '|grace@example.org',coreUrl:core,email:'grace@example.org',tokens:{sessionCookie:'blasto_core=def'}}
  assert.equal(nodeCredential(pulse),null)
  assert.equal(nodeCredential(node),'cookie:blasto_core=abc')
  assert.equal(accountForNode([pulse,grace],pulse),pulse)
  assert.equal(accountForNode([pulse,grace,node],pulse),node)
  assert.equal(accountForNode([pulse,grace,node],grace),grace)
  assert.equal(accountForNode([],null),null)
  // The other app's token may still link a device on its own Core.
  assert.deepEqual(linkSource(pulse,{core},undefined),{core,credential:'pulse-token'})
  // The registered node belongs to the person, not to the app that signed them in.
  assert.equal(personKey(pulse),personKey(node))
  assert.equal(ownsNode(personKey(node),pulse),true)
  assert.equal(ownsNode(core + '|Ada@example.org',node),true)
  assert.equal(ownsNode(personKey(node),grace),false)
  assert.equal(ownsNode(personKey(node),null),false)
  // Signing out ends every saved account of the person, whichever one is active.
  assert.deepEqual(accountsOfPerson([pulse,grace,node],node),[pulse,node])
  assert.deepEqual(accountsOfPerson([pulse,grace,node],pulse),[pulse,node])
  assert.deepEqual(accountsOfPerson([pulse,grace,node],null),[])
})
test('two Cores that differ only in the case of their path are separate',()=>{
  const account = core=>({id:core + '|Ada@example.org',coreUrl:core,email:'Ada@example.org',tokens:{sessionCookie:'a'}})
  const upper = account('https://example.org/Core')
  const lower = account('https://example.org/core')
  assert.equal(ownsNode(personKey(upper),lower),false)
  assert.equal(ownsNode(upper.id,lower),false)
  assert.equal(ownsNode(personKey(upper),account('https://EXAMPLE.org/Core/')),true)
  assert.deepEqual(accountsOfPerson([upper,lower],upper),[upper])
})
