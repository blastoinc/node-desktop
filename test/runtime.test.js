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
  assert.equal(runtime.logs,undefined)
  assert.ok(!Object.values(runtime).includes('node-token'))
})
test('an account change clears the paused license, limits and metrics of the last account',()=>{
  const runtime = new Runtime(()=>{},async()=>({}))
  runtime.lock(Object.assign(Error('billingLocked'),{code:'LICENSE_SUSPENDED',base:'https://a.example'}))
  runtime.hold(Object.assign(Error('limit'),{code:'FREE_PREMIUM_LIMIT',base:'https://a.example'}))
  Object.assign(runtime,{metrics:{cpu_percent:42},last:1})
  runtime.reset()
  assert.deepEqual([runtime.billing,runtime.free,runtime.metrics,runtime.last,runtime.status],[null,null,undefined,undefined,'stopped'])
})
test('a stopped loop ignores late responses',async()=>{
  let release
  const runtime = new Runtime(()=>{},()=>new Promise(resolve=>{release=resolve}))
  let calls = 0
  const pending = runtime.start({heartbeat:()=>{calls++}},profile,'token')
  runtime.stop()
  release({})
  await pending
  assert.equal(calls,0)
  assert.equal(runtime.status,'stopped')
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
})
test('a worker that renews its own leases keeps running through a network problem',async t=>{
  for (const [standalone,error,stops] of [[true,'offline',0],[false,'offline',1],[true,'401',1],[true,'403',1]]) {
    const runtime = new Runtime(()=>{},async()=>({}))
    t.after(()=>runtime.stop())
    let stopped = 0
    await runtime.start({heartbeat:async()=>{ throw Error(error) }},profile,'token',{standalone,start() {},stop() { stopped++ }})
    assert.equal(stopped,stops,error)
    assert.equal(runtime.status,'error')
  }
})
