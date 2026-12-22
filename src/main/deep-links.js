function callback(link) {
  if (typeof link !== 'string' || !link.startsWith('blasto-node://auth/callback?') || link.includes('#')) return
  const params = new URL(link).searchParams
  if (params.getAll('state').length !== 1 || params.getAll('token').length !== 1) return
  const token = params.get('token')
  if (token && /^[!-~]{1,4096}$/.test(token) && params.get('state')) return {state:params.get('state'),token}
}
module.exports = {callback}
