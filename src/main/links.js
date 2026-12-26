const {normalizeUrl} = require('./core-client')

function localHost(hostname) {
  return ['localhost','127.0.0.1','[::1]','core.localhost'].includes(hostname)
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

function setupChecklistUrl(core) {
  return normalizeUrl(core) + '/#settings'
}

module.exports = {adminUrl,setupChecklistUrl}
