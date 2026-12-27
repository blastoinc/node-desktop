const {machineHash} = require('./machine-id')

function normalizeUrl(input, backend = false) {
  const url = new URL(input.trim())
  const local = ['localhost','127.0.0.1','[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && (backend || local)) ||
      url.username || url.password || url.port === '0' || /[?#@\\]/.test(input)) throw Error('url')
  return url.href.replace(/\/+$/, '')
}

function normalizeBlastoUrl(input) {
  const value = String(input || '').trim()
  if (!value) throw Error('url')
  const withProtocol = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(value) ? value : 'https://' + value
  return normalizeUrl(withProtocol)
}

function cookieFrom(res, name = 'blasto_core') {
  const raw = typeof res.headers?.getSetCookie === 'function' ? res.headers.getSetCookie()
    : [res.headers?.get?.('set-cookie') || res.headers?.['set-cookie']].flat().filter(Boolean)
  for (const line of raw) {
    const part = String(line).split(';')[0]
    if (part.startsWith(name + '=')) return part
  }
  return ''
}

// Core returns a link code inside its QR address, not as a field of its own.
function linkCode(created) {
  const direct = created.code || created.linkCode || created.link_code
  if (direct) return direct
  try {
    const url = new URL(created.qrUri || created.qr_uri)
    return url.protocol === 'blasto:' ? url.searchParams.get('code') || '' : ''
  } catch { return '' }
}

function httpsUrl(value) {
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href
  } catch {}
}

function detailOf(body) {
  return body?.error?.code ? body.error : body
}

function fail(detail, body, status, base) {
  if (detail?.code === 'LICENSE_SUSPENDED') {
    const error = Object.assign(Error('billingLocked'), {code:detail.code, base})
    const renewUrl = httpsUrl(detail.renewUrl ?? body?.renewUrl)
    if (renewUrl) error.renewUrl = renewUrl
    throw error
  }
  if (detail?.code === 'machine_already_claimed') {
    const error = Object.assign(Error('machineClaimed'), {code:detail.code, base})
    const upgradeUrl = httpsUrl(detail.upgradeUrl ?? detail.plansUrl ?? body?.upgradeUrl ?? body?.plansUrl)
    if (upgradeUrl) error.upgradeUrl = upgradeUrl
    throw error
  }
  if (detail?.code === 'FREE_PREMIUM_LIMIT') {
    const error = Object.assign(Error('freeLimit'), {code:detail.code, base})
    const upgradeUrl = httpsUrl(detail.upgradeUrl ?? detail.plansUrl ?? body?.upgradeUrl ?? body?.plansUrl)
    if (upgradeUrl) error.upgradeUrl = upgradeUrl
    throw error
  }
  if (status) throw Error(String(status))
}

class CoreClient {
  constructor(base, request = fetch, readHash = machineHash) {
    this.base = normalizeUrl(base)
    this.request = request
    this.readHash = readHash
  }
  credentialHeaders(token) {
    const headers = {Accept:'application/json'}
    if (typeof token === 'string' && token.startsWith('cookie:')) {
      headers.Cookie = token.slice(7)
      // Core refuses a change made with a cookie unless the request names Core as its origin.
      headers.Origin = new URL(this.base).origin
    }
    else if (token) headers.Authorization = 'Bearer ' + token
    return headers
  }
  async call(path, token, data, extra = {}, seen = () => {}) {
    const headers = {...this.credentialHeaders(token),...extra}
    if (data) headers['Content-Type'] = 'application/json'
    const res = await this.request(this.base + (path.startsWith('/auth/') ? path : '/api/' + path), {
      method:data ? 'POST':'GET', headers, body:data ? JSON.stringify(data) : undefined,
      redirect:'error', signal:AbortSignal.timeout(12000)
    })
    if (!res.ok) {
      const body = await res.json().catch(()=>null)
      fail(detailOf(body), body, res.status, this.base)
    }
    seen(res)
    const result = res.status === 204 ? {} : await res.json()
    if (result && typeof result === 'object') {
      const detail = detailOf(result)
      if (['LICENSE_SUSPENDED','machine_already_claimed','FREE_PREMIUM_LIMIT'].includes(detail?.code))
        fail(detail, result, 0, this.base)
    }
    if (!result || typeof result !== 'object' || result.ok === false) throw Error('response')
    return result
  }
  async discover() {
    const results = await Promise.allSettled(['capabilities','health'].map(path => this.call(path)))
    const blocked = results.find(r => ['LICENSE_SUSPENDED','machine_already_claimed','FREE_PREMIUM_LIMIT'].includes(r.reason?.code))
    if (blocked) throw blocked.reason
    if (results.every(r => r.status === 'rejected')) throw results[1].reason
    return {capabilities:results[0].value, health:results[1].value}
  }
  me(token) { return this.call('auth/me',token) }
  mint(token,role) { return this.call('nodes/tokens',token,{role}) }
  qrCreate(mode,token) { return this.call('auth/qr/create',token || null,{mode}) }
  // Core signs an approved device in with a cookie. The tokens in that reply only work for other Blasto apps.
  async qrStatus(challengeId,pollToken) {
    let cookie = ''
    const result = await this.call('auth/qr/status?challengeId='+encodeURIComponent(challengeId),null,undefined,
      {'X-QR-Poll-Token':pollToken},res=>{ cookie = cookieFrom(res) })
    return cookie ? {...result,token:'cookie:'+cookie} : result
  }
  async passwordLogin(username,password) {
    const headers = {Accept:'application/json','Content-Type':'application/json',Origin:new URL(this.base).origin}
    const res = await this.request(this.base + '/auth/login', {
      method:'POST', headers, body:JSON.stringify({username,password}),
      redirect:'manual', signal:AbortSignal.timeout(12000)
    })
    if (!res.ok && res.status !== 302 && res.status !== 303) throw Error(String(res.status || '401'))
    const cookie = cookieFrom(res)
    const body = await res.json().catch(()=>({}))
    const token = body.token || body.accessToken || body.access_token
    if (token) return token
    if (cookie) return 'cookie:' + cookie
    throw Error('token')
  }
  // Core answers Blasto Node's code with a session cookie, because an app token cannot register a node.
  async exchangeCode(code,verifier) {
    const res = await this.request(this.base + '/token', {
      method:'POST', headers:{Accept:'application/json','Content-Type':'application/x-www-form-urlencoded'},
      body:new URLSearchParams({grant_type:'authorization_code',client_id:'node-desktop',code,code_verifier:verifier,
        redirect_uri:'blasto-node://auth/callback'}).toString(),
      redirect:'error', signal:AbortSignal.timeout(12000)
    })
    if (!res.ok) throw Error(String(res.status))
    const cookie = cookieFrom(res)
    if (!cookie) throw Error('token')
    // Core also sends the browser's second factor, where it passed one. Without it an MFA policy refuses this app.
    return 'cookie:' + [cookie, cookieFrom(res, 'blasto_core_mfa')].filter(Boolean).join('; ')
  }
  // Resolves with false when Core does not confirm that the session ended.
  async endSession(token) {
    const cookie = token.startsWith('cookie:')
    try {
      const res = await this.request(this.base + (cookie ? '/auth/logout' : '/revoke'), {
        method:'POST', headers:{...(cookie ? this.credentialHeaders(token) : {Accept:'application/json'}),'Content-Type':'application/json'},
        body:JSON.stringify(cookie ? {} : {token}), redirect:'manual', signal:AbortSignal.timeout(12000)
      })
      return res.status < 400
    } catch { return false }
  }
  async licenseStatus(token) {
    try { return await this.call('license/status',token) }
    catch (err) {
      if (err.code === 'LICENSE_SUSPENDED') throw err
      return null
    }
  }
  async register(token,p) {
    const {node_id,role,backend,endpoint,models,active_requests,providers,workspace,storage} = p
    const labels = []
    const max_concurrency = 1
    const capabilities = {os:process.platform,arch:process.arch,max_concurrency}
    const fields = role === 'model_server'
      ? {backend,endpoint,endpoint_url:endpoint,models,active_requests}
      : role === 'file_server'
        ? {storage,workspace:storage,endpoint_url:p.fileUrl || 'http://127.0.0.1:' + (p.filePort || 9001)}
        : {providers,workspace}
    const payload = {node_id,role,labels,max_concurrency,capabilities,...fields}
    let machine_hash = null
    try { machine_hash = await this.readHash() } catch {}
    if (typeof machine_hash === 'string' && /^[a-f0-9]{64}$/.test(machine_hash)) payload.machine_hash = machine_hash
    return this.call('nodes/register',token,payload)
  }
  heartbeat(token,id,metrics) { return this.call('nodes/'+encodeURIComponent(id)+'/heartbeat',token,metrics) }
  revoke(token,id) { return this.call('nodes/'+encodeURIComponent(id)+'/revoke',token,{}) }
  ask(token,data) { return this.call('help/ask',token,data) }
}
module.exports = {CoreClient,normalizeUrl,normalizeBlastoUrl,httpsUrl,cookieFrom,linkCode}
