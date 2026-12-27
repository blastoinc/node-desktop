const fs = require('node:fs')
const {join} = require('node:path')
const {randomUUID} = require('node:crypto')
const {normalizePreference} = require('./theme')

const ROLES = ['worker','model_server','file_server']
// What belongs to one connected Vibe. The connection on screen sits at the top level of the settings, where
// older versions read it. The others wait in `parked` and keep running.
const CONNECTION = ['role','profiles','sealed','nodeAccountId','paused']
function profile(role) {
  return {role,node_id:'node-'+randomUUID(),core:'',
    backend:'ollama',endpoint:'http://127.0.0.1:11434',workspace:'',storage:'',providers:[],
    ...(role === 'worker' ? {runJobs:true} : {})}
}
// A new connection on the same computer has the same tools, but never the same folder, ID or token.
function another({role,profiles}) {
  const next = Object.fromEntries(ROLES.map(role=>[role,profile(role)]))
  const {worker,model_server:{backend,endpoint}} = profiles
  Object.assign(next.worker,{providers:[...(worker.providers || [])],runJobs:worker.runJobs !== false})
  Object.assign(next.model_server,{backend,endpoint})
  return {role,profiles:next,sealed:{},nodeAccountId:'',paused:false}
}
// Without an account, the Core is all that names a connection.
function keyOf({role,profiles,nodeAccountId}) {
  return nodeAccountId || 'computer|' + profiles[role].core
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
    this.waiting = {}
    this.data.paused = !!this.data.paused
    this.data.parked = Object.fromEntries(Object.entries(this.data.parked || {})
      .filter(([,entry])=>ROLES.includes(entry?.role) && ROLES.every(role=>entry.profiles?.[role])))
    for (const entry of Object.values(this.data.parked)) {
      entry.sealed ||= {}
      // Without secure storage the token is gone, so a new registration needs a new ID.
      for (const role of ROLES) if (entry.temporary?.[role]) entry.profiles[role].node_id = 'node-'+randomUUID()
      entry.temporary = {}
    }
    for (const role of ROLES) {
      if (this.data.profiles[role].core === 'https://core.blasto.dev') {
        const previous = this.data.role
        this.data.role = role
        if (!this.token()) this.data.profiles[role].core = this.data.lastBlastoUrl || ''
        this.data.role = previous
      }
    }
    // Older versions only ran the selected role. Keep other saved roles dormant until started.
    for (const entry of [this.data,...Object.values(this.data.parked)]) {
      for (const role of ROLES) entry.profiles[role].enabled ??= role === entry.role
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
    return this.tokenOf(this.data,this.memory,role)
  }
  tokenOf({sealed,profiles},memory,role) {
    const p = profiles[role]
    if (memory?.[role]) return memory[role]
    if (sealed[role] && this.secure) {
      try {
        const secret = JSON.parse(this.crypto.decryptString(Buffer.from(sealed[role],'base64')))
        if (secret.core === p.core && secret.id === p.node_id) return secret.token
      } catch { return undefined }
    }
  }
  seal(p,token) {
    return this.crypto.encryptString(JSON.stringify({core:p.core,id:p.node_id,token})).toString('base64')
  }
  registered(entry,memory) {
    return [entry.role,...ROLES].filter((role,i,all)=>all.indexOf(role) === i && this.tokenOf(entry,memory,role))
  }
  /** The Core of the connection on screen, whichever of its roles is registered. */
  get core() { return this.data.profiles[this.registered(this.data,this.memory)[0] || this.data.role].core }
  /** Every registered connection, the one on screen first. */
  connections() {
    const list = [[keyOf(this.data),this.data,this.memory,true],
      ...Object.entries(this.data.parked).map(([key,entry])=>[key,entry,this.waiting[key],false])]
    return list.flatMap(([key,entry,memory,active])=>{
      const roles = this.registered(entry,memory)
      return roles.length ? [{key,active,owner:entry.nodeAccountId,paused:!!entry.paused,profile:entry.profiles[roles[0]],
        token:this.tokenOf(entry,memory,roles[0]),profiles:roles.map(role=>entry.profiles[role])}] : []
    })
  }
  connectionToken({active,key},role) {
    return active ? this.token(role) : this.tokenOf(this.data.parked[key],this.waiting[key],role)
  }
  /** The key of the first parked connection that passes the test. */
  find(test) {
    return Object.keys(this.data.parked).find(key=>{
      const entry = this.data.parked[key]
      return test(entry.nodeAccountId,entry.profiles[entry.role].core,entry)
    })
  }
  /** Puts the connection on screen aside and leaves an empty one in its place. */
  park() {
    const entry = Object.fromEntries(CONNECTION.map(name=>[name,this.data[name]]))
    entry.role = this.registered(this.data,this.memory)[0] || entry.role
    const key = keyOf(entry)
    this.data.parked[key] = {...entry,temporary:this.temporary}
    this.waiting[key] = this.memory
    this.renew()
    return key
  }
  /** Starts an empty connection on screen, with the tools of the last one but not its folders. */
  renew() {
    Object.assign(this.data,another(this.data))
    delete this.data.lastOwner
    delete this.data.openedBeside
    this.memory = {}
    this.temporary = {}
    this.save()
  }
  /** Brings a parked connection to the screen in place of the one there. */
  open(key) {
    const {temporary,...entry} = this.data.parked[key]
    Object.assign(this.data,entry)
    delete this.data.lastOwner
    delete this.data.openedBeside
    this.memory = this.waiting[key] || {}
    this.temporary = temporary || {}
    this.remove(key)
  }
  /** Saves a registered worker that is not on screen, in a connection of its own unless one is named. */
  place(p,token,key) {
    const entry = this.data.parked[key] || {...another(this.data),temporary:{}}
    entry.role = 'worker'
    entry.profiles.worker = {...p,enabled:true}
    key ||= keyOf(entry)
    if (this.secure) entry.sealed.worker = this.seal(p,token)
    entry.temporary.worker = !this.secure
    this.data.parked[key] = entry
    this.waiting[key] = {...this.waiting[key],worker:token}
    this.save()
    return key
  }
  remove(key) {
    delete this.data.parked[key]
    delete this.waiting[key]
    this.save()
  }
  pause(key,paused) {
    const entry = this.data.parked[key] || this.data
    entry.paused = paused
    this.save()
  }
  update(p,token) {
    const {role,sealed,profiles} = this.data
    if (p.role !== role) throw Error('role')
    const registered = !!this.token()
    if (token && this.secure) sealed[role] = this.seal(p,token)
    else delete sealed[role]
    this.memory[role] = token
    this.temporary[role] = !!token && !this.secure
    dropRemoved(p)
    p.enabled = !!token && (!registered || profiles[role].enabled !== false)
    profiles[role] = p
    this.save()
  }
}
module.exports = {Store,ROLES}
