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
    this.logs = []
    this.status = 'stopped'
    this.generation = 0
  }
  log(key,level='info') {
    this.logs.push({at:Date.now(),key,level})
    if (this.logs.length > 250) this.logs.shift()
    this.push()
  }
  lock(error) {
    this.billing = error
    this.stop()
    this.status = "billingLocked"
    this.log("billingLocked","error")
  }
  hold(error) {
    this.free = error
    this.stop()
    this.status = 'error'
    this.log(error.message,'error')
  }
  stop() {
    this.executor?.stop()
    this.executor = null
    clearTimeout(this.timer)
    this.generation++
    this.status = 'stopped'
    this.log('stopped')
  }
  start(client,p,token,executor) {
    this.executor?.stop()
    this.executor = executor
    clearTimeout(this.timer)
    const generation = ++this.generation
    this.status = 'starting'
    this.log('starting')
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
        executor?.start()
        this.billing = null
        this.free = null
        this.last = Date.now()
        this.status = 'connected'
        this.log('heartbeat')
        if (metrics.reachable === false) this.log('offline','warn')
      } catch (err) {
        if (generation !== this.generation) return
        executor?.stop()
        if (err.code === "LICENSE_SUSPENDED") {
          this.lock(err)
          return
        }
        if (err.code === 'machine_already_claimed' || err.code === 'FREE_PREMIUM_LIMIT') {
          this.hold(err)
          return
        }
        this.status = 'error'
        this.log('failed','error')
        if (['401','403'].includes(err.message)) return
      }
      if (generation === this.generation) this.timer = setTimeout(tick,delay)
    }
    return tick()
  }
}
module.exports = {Runtime,sample}
