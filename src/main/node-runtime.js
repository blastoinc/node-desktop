const {probe} = require('./backend-probe')
const {collect} = require('./telemetry')

async function sample(p) {
  if (p.role !== 'model_server') return {}
  const {models,active_requests,reachable} = await probe(p.backend,p.endpoint)
  return {models,active_requests,reachable}
}
class Runtime {
  constructor(push,telemetry=collect) {
    this.push = push
    this.collect = telemetry
    this.status = 'stopped'
    this.generation = 0
  }
  lock(error) {
    this.onSuspended?.()
    this.billing = error
    this.stop()
    this.status = "billingLocked"
    this.push()
  }
  hold(error) {
    this.free = error
    this.stop()
    this.status = 'error'
    this.push()
  }
  stop() {
    this.executor?.stop()
    this.executor = null
    clearTimeout(this.timer)
    this.generation++
    this.status = 'stopped'
    this.push()
  }
  // Clears what the last account left behind, so its paused license or limit never shows for the next one.
  reset() {
    this.metrics = this.last = undefined
    this.billing = this.free = null
    this.stop()
  }
  start(client,p,token,executor) {
    this.executor?.stop()
    this.executor = executor
    clearTimeout(this.timer)
    const generation = ++this.generation
    this.status = 'starting'
    this.push()
    let activeJobs = 0
    const tick = async () => {
      let delay = 20000
      try {
        const metrics = {...await this.collect(p.workspace || p.storage),...await sample(p),active_jobs:activeJobs}
        if (generation !== this.generation) return
        this.metrics = metrics
        const result = await client.heartbeat(token,p.node_id,metrics)
        if (generation !== this.generation) return
        if (result.revoked) throw Error('403')
        if (Array.isArray(result.lease_ids)) {
          activeJobs = result.lease_ids.length
          metrics.active_jobs = activeJobs
        }
        delay = Math.min(delay,Math.max(1000,(Number(result.ttl)||60)*333))
        await executor?.start()
        if (generation !== this.generation) return
        this.billing = null
        this.free = null
        this.last = Date.now()
        this.status = 'connected'
        this.push()
      } catch (err) {
        if (generation !== this.generation) return
        const refused = ['401','403'].includes(err.message)
        // A worker that renews its own leases finishes its jobs while Core is out of reach.
        if (refused || !executor?.standalone) executor?.stop()
        if (err.code === "LICENSE_SUSPENDED") {
          this.lock(err)
          return
        }
        if (err.code === 'machine_already_claimed' || err.code === 'FREE_PREMIUM_LIMIT') {
          this.hold(err)
          return
        }
        this.status = 'error'
        this.push()
        if (refused) return
      }
      if (generation === this.generation) this.timer = setTimeout(tick,delay)
    }
    return tick()
  }
}
module.exports = {Runtime,sample}
