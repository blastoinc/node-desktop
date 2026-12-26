const {normalizeUrl} = require('./core-client')

function localHost(hostname) {
  return ['localhost','127.0.0.1','[::1]','core.localhost'].includes(hostname)
}

function safeExternalUrl(value) {
  try {
    if (typeof value !== 'string') throw Error('invalid')
    const url = new URL(value.trim())
    if (!['http:','https:','mailto:'].includes(url.protocol) || url.username || url.password) throw Error('invalid')
    return url.href
  } catch (err) {
    if (err.message === 'invalid') throw err
    throw Error('invalid')
  }
}

function adminUrl(core, env = process.env) {
  if (env.ADMIN_PUBLIC_URL) {
    try { return normalizeUrl(env.ADMIN_PUBLIC_URL) } catch {}
  }
  try {
    const url = new URL(normalizeUrl(core))
    if (localHost(url.hostname)) return 'http://localhost:8081'
  } catch {}
  return 'https://admin.blasto.dev'
}

function setupChecklistUrl(core, env = process.env) {
  const url = new URL(normalizeUrl(core))
  if (url.hostname === 'core.localhost') {
    const port = Number(env.BLASTO_PORT || 8765)
    return 'http://localhost:' + (Number.isInteger(port) && port > 0 ? port : 8765) + '/#settings'
  }
  return url.href.replace(/\/+$/, '') + '/#settings'
}

module.exports = {adminUrl,setupChecklistUrl,safeExternalUrl}
