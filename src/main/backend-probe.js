const {normalizeUrl} = require('./core-client')
const defaults = {ollama:11434,vllm:8000,llamacpp:8080,openai_compatible:null}
async function probe(backend,endpoint,request = fetch) {
  try {
    if (!Object.hasOwn(defaults,backend)) throw Error()
    const base = normalizeUrl(endpoint,true).replace(/\/v1$/,'')
    const ollama = backend === 'ollama'
    const res = await request(base + (ollama ? '/api/tags':'/v1/models'),
      {redirect:'error',signal:AbortSignal.timeout(4000)})
    if (!res.ok) throw Error()
    const data = await res.json()
    const models = ollama ? data.models.map(m => m.name || m.model) : data.data.map(m => m.id)
    const active_requests = data.active_requests ?? 0
    if (!Number.isInteger(active_requests) || active_requests < 0 ||
        models.some(m => typeof m !== 'string' || m.includes('..') || !/^[\w@][\w@+./:-]{0,255}$/.test(m))) throw Error()
    return {backend,endpoint,models,active_requests,reachable:true}
  } catch {
    return {backend,endpoint,models:[],active_requests:0,reachable:false}
  }
}
function detect() {
  return Promise.all(Object.entries(defaults).filter(([,port]) => port)
    .map(([name,port]) => probe(name,'http://127.0.0.1:'+port)))
}
async function detectRole() {
  const found = await detect()
  const model = found.find(result => result.models.length) || found.find(result => result.reachable)
  if (model) return {role:'model_server',backend:model.backend,endpoint:model.endpoint,models:model.models}
  return {role:'worker'}
}
module.exports = {probe,detect,detectRole,defaults}
