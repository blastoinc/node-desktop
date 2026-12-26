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
// Host names and emails ignore case, but two Cores can differ only in the case of their path.
function addressOf(core) {
  let address = String(core || '')
  try { address = new URL(address).href } catch {}
  return address.replace(/\/+$/,'')
}
function keyFor(core,email) {
  return addressOf(core) + '|' + email.toLowerCase()
}
function sameCore(core,account) {
  return !!core && !!account && addressOf(core) === addressOf(account.coreUrl || account.baseUrl)
}
function personKey(account) {
  if (!account) return ''
  return account.email ? keyFor(account.coreUrl || account.baseUrl,account.email) : account.id
}
// Every saved account of the active person, whichever Blasto app saved it.
function accountsOfPerson(accounts,active) {
  return active ? accounts.filter(account=>account.id === active.id || personKey(account) === personKey(active)) : []
}
// The active account, or the same person's account that Node saved itself.
function accountForNode(accounts,active) {
  if (!active || nodeCredential(active)) return active || null
  return accounts.find(account=>personKey(account) === personKey(active) && nodeCredential(account)) || active
}
function ownsNode(owner,account) {
  if (!account) return false
  if (owner === account.id) return true
  const split = owner.indexOf('|')
  return !!account.email && split > 0 && keyFor(owner.slice(0,split),owner.slice(split + 1)) === personKey(account)
}
// A connection without an owner, such as the worker installed on this computer, goes with any account of its Core.
function ownsConnection(owner,core,account) {
  return owner ? ownsNode(owner,account) : sameCore(core,account)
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
module.exports = {Turns,accountCredential,nodeCredential,personKey,accountsOfPerson,accountForNode,ownsNode,sameCore,ownsConnection,linkSource,signedInProfile}
