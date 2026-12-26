const fs = require('node:fs')
const {join} = require('node:path')
const {randomUUID} = require('node:crypto')
const {normalizePreference} = require('./theme')

const ROLES = ['worker','model_server','file_server']
function profile(role) {
  return {role,node_id:'node-'+randomUUID(),core:'',
    backend:'ollama',endpoint:'http://127.0.0.1:11434',workspace:'',storage:'',providers:[]}
}
function dropRemoved(entry) {
  if (!entry || typeof entry !== 'object') return false
  const had = Object.hasOwn(entry,'labels') || Object.hasOwn(entry,'max_concurrency')
  delete entry.labels
  delete entry.max_concurrency
  return had
}
class Store {
  constructor(dir,crypto,language='en') {
    this.file = join(dir,'settings.json')
    this.temporary = {}
    this.crypto = crypto
    this.memory = {}
    const loaded = fs.existsSync(this.file)
    this.data = loaded ? JSON.parse(fs.readFileSync(this.file,'utf8')) : {
      language,theme_preference:'system',role:'model_server',installed:false,auto:false,lastBlastoUrl:'',
      profiles:Object.fromEntries(ROLES.map(role=>[role,profile(role)])),sealed:{}
    }
    this.data.theme_preference = normalizePreference(this.data.theme_preference, this.data.theme)
    delete this.data.theme
    this.data.profiles ||= {}
    let cleaned = false
    for (const role of ROLES) {
      this.data.profiles[role] ||= profile(role)
      if (this.data.profiles[role].storage == null) this.data.profiles[role].storage = ''
      if (this.data.temporary?.[role]) this.data.profiles[role].node_id = 'node-'+randomUUID()
    }
    for (const entry of Object.values(this.data.profiles)) cleaned = dropRemoved(entry) || cleaned
    if (!ROLES.includes(this.data.role) || !this.data.profiles[this.data.role]) this.data.role = 'model_server'
    if (typeof this.data.lastBlastoUrl !== 'string') this.data.lastBlastoUrl = ''
    if (typeof this.data.nodeAccountId !== 'string') this.data.nodeAccountId = ''
    for (const role of ROLES) {
      if (this.data.profiles[role].core === 'https://core.blasto.dev') {
        const previous = this.data.role
        this.data.role = role
        if (!this.token()) this.data.profiles[role].core = this.data.lastBlastoUrl || ''
        this.data.role = previous
      }
    }
    if (loaded && cleaned) this.save()
  }

  get current() { return this.data.profiles[this.data.role] }
  get secure() {
    return this.crypto?.isEncryptionAvailable() && this.crypto.getSelectedStorageBackend?.() !== 'basic_text'
  }
  save() {
    for (const entry of Object.values(this.data.profiles || {})) dropRemoved(entry)
    fs.writeFileSync(this.file+'.tmp',JSON.stringify({...this.data,temporary:this.temporary},null,2),{mode:0o600})
    fs.renameSync(this.file+'.tmp',this.file)
  }
  select(role) {
    if (!Object.hasOwn(this.data.profiles,role)) throw Error('role')
    this.data.role = role
    this.save()
  }
  /** Saves a model server found on this computer, unless the person already chose one. */
  useDetected({role,backend,endpoint}) {
    const p = this.data.profiles.model_server
    const initial = profile('model_server')
    if (role !== 'model_server' || !backend || this.token(role)) return
    if (p.backend !== initial.backend || p.endpoint !== initial.endpoint) return
    Object.assign(p,{backend,endpoint})
    this.save()
  }
  token(role=this.data.role) {
    const {sealed} = this.data
    const p = this.data.profiles[role]
    if (this.memory[role]) return this.memory[role]
    if (sealed[role] && this.secure) {
      try {
        const secret = JSON.parse(this.crypto.decryptString(Buffer.from(sealed[role],'base64')))
        if (secret.core === p.core && secret.id === p.node_id) return secret.token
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
    dropRemoved(p)
    profiles[role] = p
    this.save()
  }
}
module.exports = {Store,ROLES}
