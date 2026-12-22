const {randomBytes} = require('node:crypto')
const {callback} = require('./deep-links')

class Auth {
  begin(profile) {
    const state = randomBytes(32).toString('hex')
    this.pending = {state,profile,expires:Date.now()+300000}
    const query = new URLSearchParams({state,redirect_uri:'blasto-node://auth/callback'})
    return profile.core + '/?' + query
  }
  consume(link) {
    const result = callback(link)
    const pending = this.pending
    if (!pending || result?.state !== pending.state || Date.now() >= pending.expires) return
    this.pending = null
    return {profile:pending.profile,token:result.token}
  }
}
async function mint(client,account,role) {
  const me = await client.me(account)
  if (me.authenticated === false) throw Error('401')
  const {token} = await client.mint(account,role)
  if (!token || typeof token !== 'string') throw Error('token')
  return token
}
module.exports = {Auth,mint}
