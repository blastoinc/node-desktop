const test = require('node:test')
const assert = require('node:assert/strict')
const {Turns,linkSource,signedInProfile} = require('../src/main/account-flow')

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
