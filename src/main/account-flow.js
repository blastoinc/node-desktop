// Runs account changes one at a time, so a sign-out never overlaps a registration.
class Turns {
  constructor() {
    this.busy = false
    this.running = Promise.resolve()
  }
  // For a person's action: say so at once when something else is still running.
  now(task) {
    if (this.busy) return Promise.reject(Error('busy'))
    this.busy = true
    const result = (async()=>{ try { return await task() } finally { this.busy = false } })()
    this.running = result.then(()=>{},()=>{})
    return result
  }
  // For work nobody can repeat, such as an approved sign-in: wait for the current task.
  async next(task) {
    while (this.busy) await this.running
    return this.now(task)
  }
}
function accountCredential(account) {
  if (account?.tokens?.accessToken) return account.tokens.accessToken
  if (account?.tokens?.sessionCookie) return 'cookie:' + account.tokens.sessionCookie
  return null
}
// A credential goes only to the Core that issued it, whichever role is selected.
function linkSource(account,profile,token) {
  const credential = accountCredential(account)
  if (credential) return {core:account.coreUrl || account.baseUrl,credential}
  return token ? {core:profile.core,credential:token} : null
}
// Keeps what the person entered before a browser sign-in, but not the identity of a node that is gone.
function signedInProfile(pending,current) {
  return {...pending,node_id:current.node_id,localMode:current.localMode,localPort:current.localPort}
}
module.exports = {Turns,accountCredential,linkSource,signedInProfile}
