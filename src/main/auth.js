const {randomBytes,createHash} = require('node:crypto')
const {callback} = require('./deep-links')

class Auth {
  // Core's authorize page signs the person in and sends back a single-use code for the verifier kept here.
  // Choosing another account asks for a password even when the browser is already signed in.
  begin(profile,another=false) {
    const state = randomBytes(32).toString('hex')
    const verifier = randomBytes(32).toString('base64url')
    this.pending = {state,verifier,profile,expires:Date.now()+300000}
    const query = new URLSearchParams({
      response_type:'code',client_id:'node-desktop',redirect_uri:'blasto-node://auth/callback',state,
      code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',
      surface:'desktop',...(another ? {prompt:'login'} : {})
    })
    return profile.core + '/authorize?' + query
  }
  consume(link) {
    const result = callback(link)
    const pending = this.pending
    if (!pending || result?.state !== pending.state || Date.now() >= pending.expires) return
    this.pending = null
    if (result.error) return {profile:pending.profile,error:result.error}
    return {profile:pending.profile,code:result.code,verifier:pending.verifier}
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
