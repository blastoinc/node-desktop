const {normalizeUrl} = require('./core-client')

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

function setupChecklistUrl(core, env = process.env) {
  const url = new URL(normalizeUrl(core))
  if (url.hostname === 'core.localhost') {
    const port = Number(env.BLASTO_PORT || 8765)
    return 'http://localhost:' + (Number.isInteger(port) && port > 0 ? port : 8765) + '/#settings'
  }
  return url.href.replace(/\/+$/, '') + '/#settings'
}

module.exports = {setupChecklistUrl,safeExternalUrl}
