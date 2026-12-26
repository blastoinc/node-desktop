const test = require('node:test')
const assert = require('node:assert/strict')
const {Runtime} = require('../src/main/node-runtime')
const profile = {role:'worker',node_id:'lab',workspace:'/lab'}
test('heartbeat publishes metrics and accounts for active leases',async t=>{
  const events = []
  const runtime = new Runtime(()=>events.push(runtime.status),async()=>({cpu_percent:42}))
  t.after(()=>runtime.stop())
  let sent
  await runtime.start({heartbeat:async(...args)=>{
    sent = args
    return {lease_ids:['one']}
  }},profile,'node-token')
  assert.deepEqual(events,['starting','connected'])
  assert.equal(sent[0],'node-token')
  assert.equal(sent[1],'lab')
  assert.equal(sent[2].cpu_percent,42)
  assert.equal(runtime.metrics.active_jobs,1)
  assert.ok(runtime.last)
  assert.ok(!JSON.stringify(runtime.logs).includes('node-token'))
})
test('a stopped loop ignores late responses and keeps a bounded history',async()=>{
  let release
  const runtime = new Runtime(()=>{},()=>new Promise(resolve=>{release=resolve}))
  let calls = 0
  const pending = runtime.start({heartbeat:()=>{calls++}},profile,'token')
  runtime.stop()
  release({})
  await pending
  assert.equal(calls,0)
  assert.equal(runtime.status,'stopped')
  for (let i=0;i<300;i++) runtime.log('heartbeat')
  assert.equal(runtime.logs.length,250)
})
test('revocation stops retries',async()=>{
  const runtime = new Runtime(()=>{},async()=>({}))
  await runtime.start({heartbeat:async()=>({revoked:true})},profile,'token')
  assert.equal(runtime.status,'error')
  assert.equal(runtime.timer,undefined)
})
test('daily free limit stops the node without retrying',async()=>{
  const runtime = new Runtime(()=>{},async()=>({}))
  await runtime.start({heartbeat:async()=>{
    throw Object.assign(Error('freeLimit'),{code:'FREE_PREMIUM_LIMIT'})
  }},profile,'token')
  assert.equal(runtime.status,'error')
  assert.equal(runtime.free.code,'FREE_PREMIUM_LIMIT')
  assert.equal(runtime.timer,undefined)
  assert.equal(runtime.logs.at(-1).key,'freeLimit')
})
