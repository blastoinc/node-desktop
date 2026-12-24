function normalizeUrl(input, backend = false) {
  const url = new URL(input.trim())
  const local = ['localhost','127.0.0.1','[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && (backend || local)) ||
      url.username || url.password || url.port === '0' || /[?#@\\]/.test(input)) throw Error('url')
  return url.href.replace(/\/+$/, '')
}

class CoreClient {
  constructor(base, request = fetch) {
    this.base = normalizeUrl(base)
    this.request = request
  }
  async call(path, token, data) {
    const headers = {Accept:'application/json'}
    if (token) headers.Authorization = 'Bearer ' + token
    if (data) headers['Content-Type'] = 'application/json'
    const res = await this.request(this.base + '/api/' + path, {
      method:data ? 'POST':'GET', headers, body:JSON.stringify(data),
      redirect:'error', signal:AbortSignal.timeout(12000)
    })
    if (res.status === 402) {
      const body = await res.json().catch(()=>null)
      const detail = body?.error?.code ? body.error : body
      if (detail?.code === "LICENSE_SUSPENDED") {
        const error = Object.assign(Error("billingLocked"),{code:detail.code,base:this.base})
        try {
          const url = new URL(detail.renewUrl ?? body.renewUrl)
          if (url.protocol === "https:" && !url.username && !url.password) error.renewUrl = url.href
        } catch {}
        throw error
      }
    }
    if (!res.ok) throw Error(String(res.status))
    const result = res.status === 204 ? {} : await res.json()
    if (!result || typeof result !== 'object' || result.ok === false) throw Error('response')
    return result
  }
  async discover() {
    const results = await Promise.allSettled(['capabilities','health'].map(path => this.call(path)))
    const suspended = results.find(r=>r.reason?.code === "LICENSE_SUSPENDED")
    if (suspended) throw suspended.reason
    if (results.every(r => r.status === 'rejected')) throw results[1].reason
    return {capabilities:results[0].value, health:results[1].value}
  }
  me(token) { return this.call('auth/me',token) }
  mint(token,role) { return this.call('nodes/tokens',token,{role}) }
  register(token,p) {
    const {node_id,role,labels,max_concurrency,backend,endpoint,models,active_requests,providers,workspace,storage} = p
    const capabilities = {os:process.platform,arch:process.arch,max_concurrency}
    const fields = role === 'model_server'
      ? {backend,endpoint,endpoint_url:endpoint,models,active_requests}
      : role === 'file_server'
        ? {storage,workspace:storage}
        : {providers,workspace}
    return this.call('nodes/register',token,{node_id,role,labels,max_concurrency,capabilities,...fields})
  }
  heartbeat(token,id,metrics) { return this.call('nodes/'+encodeURIComponent(id)+'/heartbeat',token,metrics) }
  revoke(token,id) { return this.call('nodes/'+encodeURIComponent(id)+'/revoke',token,{}) }
  ask(token,data) { return this.call('help/ask',token,data) }
}
module.exports = {CoreClient,normalizeUrl}
