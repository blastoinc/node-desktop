const fs = require('node:fs')
const {join} = require('node:path')
const {randomUUID} = require('node:crypto')
const {normalizePreference} = require('./theme')

const ROLES = ['worker','model_server','file_server']
function profile(role) {
  return {role,node_id:'node-'+randomUUID(),core:'',
    backend:'ollama',endpoint:'http://127.0.0.1:11434',workspace:'',storage:'',labels:[],providers:[],max_concurrency:1}
}
class Store {
  constructor(dir,crypto,language='en') {
    this.file = join(dir,'settings.json')
    this.temporary = {}
    this.crypto = crypto
    this.memory = {}
    this.data = fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file,'utf8')) : {
      language,theme_preference:'system',role:'model_server',installed:false,auto:false,lastBlastoUrl:'',
      profiles:Object.fromEntries(ROLES.map(role=>[role,profile(role)])),sealed:{}
    }
    this.data.theme_preference = normalizePreference(this.data.theme_preference, this.data.theme)
    delete this.data.theme
    this.data.profiles ||= {}
    for (const role of ROLES) {
      this.data.profiles[role] ||= profile(role)
      if (this.data.profiles[role].storage == null) this.data.profiles[role].storage = ''
      if (this.data.temporary?.[role]) this.data.profiles[role].node_id = 'node-'+randomUUID()
    }
    if (!ROLES.includes(this.data.role) || !this.data.profiles[this.data.role]) this.data.role = 'model_server'
    if (typeof this.data.lastBlastoUrl !== 'string') this.data.lastBlastoUrl = ''
    for (const role of ROLES) {
      if (this.data.profiles[role].core === 'https://core.blasto.dev') {
        const previous = this.data.role
        this.data.role = role
        if (!this.token()) this.data.profiles[role].core = this.data.lastBlastoUrl || ''
        this.data.role = previous
      }
    }
  }

  get current() { return this.data.profiles[this.data.role] }
  get secure() {
    return this.crypto?.isEncryptionAvailable() && this.crypto.getSelectedStorageBackend?.() !== 'basic_text'
  }
  save() {
    fs.writeFileSync(this.file+'.tmp',JSON.stringify({...this.data,temporary:this.temporary},null,2),{mode:0o600})
    fs.renameSync(this.file+'.tmp',this.file)
  }
  select(role) {
    if (!Object.hasOwn(this.data.profiles,role)) throw Error('role')
    this.data.role = role
    this.save()
  }
  token() {
    const {role,sealed} = this.data
    if (this.memory[role]) return this.memory[role]
    if (sealed[role] && this.secure) {
      try {
        const secret = JSON.parse(this.crypto.decryptString(Buffer.from(sealed[role],'base64')))
        if (secret.core === this.current.core && secret.id === this.current.node_id) return secret.token
      } catch { return undefined }
    }
  }
  update(p,token) {
    const {role,sealed,profiles} = this.data
    if (p.role !== role) throw Error('role')
    const secret = {core:p.core,id:p.node_id,token}
    if (token && this.secure) sealed[role] = this.crypto.encryptString(JSON.stringify(secret)).toString('base64')
    else delete sealed[role]
    this.memory[role] = token
    this.temporary[role] = !!token && !this.secure
    profiles[role] = p
    this.save()
  }
}
module.exports = {Store,ROLES}
