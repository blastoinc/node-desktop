function callback(link) {
  if (typeof link !== 'string' || !link.startsWith('blasto-node://auth/callback?') || link.includes('#')) return
  const params = new URL(link).searchParams
  if (['state','code','error'].some(name=>params.getAll(name).length > 1) || !params.get('state')) return
  const state = params.get('state'), code = params.get('code'), error = params.get('error')
  if (error && code === null) return {state,error}
  if (error === null && code && /^[!-~]{1,4096}$/.test(code)) return {state,code}
}
module.exports = {callback}
