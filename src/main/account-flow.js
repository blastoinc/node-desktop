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
// Core lets another Blasto app's token link a device or end its own session, but not register a node.
function nodeCredential(account) {
  if (!account?.clientId) return accountCredential(account)
  return account.tokens?.sessionCookie ? 'cookie:' + account.tokens.sessionCookie : null
}
// Names a person on one Core. Other apps save their workspace in the account ID, so the ID differs between apps.
function personKey(account) {
  if (!account) return ''
  const core = String(account.coreUrl || account.baseUrl || '').replace(/\/+$/,'')
  return account.email ? core + '|' + account.email.toLowerCase() : account.id
}
// The active account, or the same person's account that Node saved itself.
function accountForNode(accounts,active) {
  if (!active || nodeCredential(active)) return active || null
  return accounts.find(account=>personKey(account) === personKey(active) && nodeCredential(account)) || active
}
function ownsNode(owner,account) {
  return !!account && (owner === account.id || owner.toLowerCase() === personKey(account).toLowerCase())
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
module.exports = {Turns,accountCredential,nodeCredential,personKey,accountForNode,ownsNode,linkSource,signedInProfile}
