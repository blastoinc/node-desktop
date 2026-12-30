const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {randomBytes,createCipheriv,createDecipheriv} = require('node:crypto')

const TOKEN_FIELDS = ['accessToken','refreshToken','idToken','sessionCookie']
const PREFIX = 'enc:v1:'

function sharedAccountsPath(env = process.env, platform = process.platform, home = os.homedir()) {
  if (env.BLASTO_SHARED_ACCOUNTS_PATH) return path.resolve(env.BLASTO_SHARED_ACCOUNTS_PATH)
  if (platform === 'darwin') return path.join(home,'Library','Application Support','Blasto','shared-accounts.json')
  if (platform === 'win32') return path.join(env.APPDATA || path.join(home,'AppData','Roaming'),'Blasto','shared-accounts.json')
  return path.join(env.XDG_CONFIG_HOME || path.join(home,'.config'),'Blasto','shared-accounts.json')
}

function emptyStore() {
  return {schemaVersion:1,activeAccountId:null,accounts:[]}
}

function accountId(baseUrl,emailOrSubject) {
  return String(baseUrl) + '|' + String(emailOrSubject)
}

function hostOf(url) {
  try { return new URL(url).host } catch { return '' }
}

function isEncrypted(value) {
  return typeof value === 'string' && value.startsWith(PREFIX)
}

function encryptSecret(key,plain) {
  if (plain == null || plain === '') return plain ?? null
  if (isEncrypted(plain)) return plain
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm',key,iv)
  const ciphertext = Buffer.concat([cipher.update(String(plain),'utf8'),cipher.final()])
  return PREFIX + iv.toString('base64') + ':' + cipher.getAuthTag().toString('base64') + ':' + ciphertext.toString('base64')
}

function decryptSecret(key,value) {
  if (value == null || value === '') return value ?? null
  if (!isEncrypted(value)) return value
  const parts = value.slice(PREFIX.length).split(':')
  if (parts.length !== 3) throw Error('token')
  const decipher = createDecipheriv('aes-256-gcm',key,Buffer.from(parts[0],'base64'))
  decipher.setAuthTag(Buffer.from(parts[1],'base64'))
  return Buffer.concat([decipher.update(Buffer.from(parts[2],'base64')),decipher.final()]).toString('utf8')
}

function mapTokens(tokens,fn) {
  const next = {...(tokens && typeof tokens === 'object' ? tokens : {})}
  for (const field of TOKEN_FIELDS) {
    if (next[field] != null && next[field] !== '') next[field] = fn(next[field])
  }
  if (next.expiresAt == null) next.expiresAt = null
  return next
}

// Other Blasto apps store these times as ISO text or as milliseconds.
function millis(value) {
  return Number(value) || Date.parse(value) || 0
}

const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,ms)
// Windows refuses to replace a file for a moment while another program has it open.
function replace(from,to) {
  const started = Date.now()
  for (;;) {
    try { return fs.renameSync(from,to) }
    catch (err) {
      const busy = process.platform === 'win32' && ['EPERM','EACCES','EBUSY'].includes(err.code)
      if (!busy || Date.now() - started > 2000) throw err
      sleep(20)
    }
  }
}
// Every Blasto app takes this lock, so two apps never overwrite each other's accounts.
function withLock(file,change) {
  const lock = file + '.lock'
  fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700})
  const started = Date.now()
  for (;;) {
    let handle
    try { handle = fs.openSync(lock,'wx',0o600) }
    catch (err) {
      // Windows reports EPERM while another app is removing the lock.
      if (err.code !== 'EEXIST' && err.code !== 'EPERM') throw err
      if (Date.now() - started > 8000) throw Error('locked')
      // A lock this old belongs to an app that stopped before it finished.
      try { if (Date.now() - fs.statSync(lock).mtimeMs > 5000) fs.unlinkSync(lock) } catch {}
      sleep(20)
      continue
    }
    try { return change() }
    finally {
      fs.closeSync(handle)
      try { fs.unlinkSync(lock) } catch {}
    }
  }
}

function publicAccount(account,activeAccountId) {
  const coreUrl = account.coreUrl || account.baseUrl || ''
  return {
    id:account.id,
    email:account.email || '',
    displayName:account.displayName || account.email || '',
    avatarUrl:account.avatarUrl || '',
    baseUrl:account.baseUrl || coreUrl,
    coreUrl,
    host:hostOf(coreUrl),
    active:account.id === activeAccountId
  }
}

class SharedAccounts {
  constructor(file = sharedAccountsPath()) {
    this.file = file
    this.dir = path.dirname(file)
    this.keyFile = path.join(this.dir,'shared-accounts.key')
    this.writing = false
    this.data = emptyStore()
    this.ensureDir()
    this.key = this.loadKey()
    this.reload()
  }

  ensureDir() {
    fs.mkdirSync(this.dir,{recursive:true,mode:0o700})
    try { fs.chmodSync(this.dir,0o700) } catch {}
  }

  loadKey() {
    this.ensureDir()
    try {
      fs.writeFileSync(this.keyFile,randomBytes(32),{flag:'wx',mode:0o600})
    } catch (err) {
      if (err.code !== 'EEXIST') throw err
    }
    try { fs.chmodSync(this.keyFile,0o600) } catch {}
    // Another Blasto app that starts for the first time may have created the file but not filled it yet.
    const started = Date.now()
    let key = fs.readFileSync(this.keyFile)
    while (key.length < 32 && Date.now() - started < 5000) {
      sleep(20)
      key = fs.readFileSync(this.keyFile)
    }
    if (key.length !== 32) throw Error('shared-accounts.key')
    return key
  }

  decode(raw) {
    const data = raw && typeof raw === 'object' ? raw : emptyStore()
    const accounts = Array.isArray(data.accounts) ? data.accounts : []
    return {
      schemaVersion:1,
      activeAccountId:typeof data.activeAccountId === 'string' ? data.activeAccountId : null,
      accounts:accounts.filter(account => account && typeof account.id === 'string').map(account => ({
        // Keep the fields that other Blasto apps save, such as the client that owns the tokens.
        ...account,
        id:account.id,
        baseUrl:account.baseUrl || account.coreUrl || '',
        coreUrl:account.coreUrl || account.baseUrl || '',
        email:account.email || '',
        displayName:account.displayName || '',
        avatarUrl:account.avatarUrl || '',
        tokens:mapTokens(account.tokens,value => {
          try { return decryptSecret(this.key,value) } catch { return null }
        }),
        addedAt:account.addedAt || null,
        lastUsedAt:account.lastUsedAt || null
      }))
    }
  }

  encode(data) {
    return {
      schemaVersion:1,
      activeAccountId:data.activeAccountId,
      accounts:data.accounts.map(account => ({
        ...account,
        id:account.id,
        baseUrl:account.baseUrl,
        coreUrl:account.coreUrl,
        email:account.email,
        displayName:account.displayName,
        avatarUrl:account.avatarUrl,
        tokens:mapTokens(account.tokens,value => encryptSecret(this.key,value)),
        addedAt:account.addedAt,
        lastUsedAt:account.lastUsedAt
      }))
    }
  }

  reload() {
    try {
      this.data = this.decode(JSON.parse(fs.readFileSync(this.file,'utf8')))
    } catch (err) {
      if (err.code !== 'ENOENT') this.data = emptyStore()
      else this.data = emptyStore()
    }
    if (this.data.activeAccountId && !this.data.accounts.some(account => account.id === this.data.activeAccountId))
      this.data.activeAccountId = this.pickActive()?.id || null
    return this.data
  }

  save(next = this.data) {
    this.ensureDir()
    this.data = this.decode(next)
    const payload = JSON.stringify(this.encode(this.data),null,2)
    const temporary = this.file + '.' + randomBytes(8).toString('hex') + '.tmp'
    this.writing = true
    try {
      fs.writeFileSync(temporary,payload,{mode:0o600})
      replace(temporary,this.file)
      try { fs.chmodSync(this.file,0o600) } catch {}
    } catch (err) {
      try { fs.unlinkSync(temporary) } catch {}
      throw err
    } finally {
      this.writing = false
    }
    return this.data
  }

  pickActive() {
    const {accounts,activeAccountId} = this.data
    return accounts.find(account => account.id === activeAccountId) ||
      [...accounts].sort((a,b) => millis(b.lastUsedAt) - millis(a.lastUsedAt))[0] ||
      null
  }

  active() {
    this.reload()
    return this.pickActive()
  }

  // Another app's account can already use this person's ID. Node keeps its own beside it, so both keep working.
  // Call this only while the shared-file lock is held.
  freeId(id,other) {
    return this.data.accounts.some(account => account.id === id && account.clientId) ? other : id
  }

  publicState() {
    this.reload()
    const active = this.pickActive()
    return {
      activeAccountId:active?.id || null,
      accounts:this.data.accounts.map(account => publicAccount(account,active?.id || null)),
      active:active ? publicAccount(active,active.id) : null
    }
  }

  upsert(account) {
    return withLock(this.file,() => {
      this.reload()
      const now = new Date().toISOString()
      const wanted = account.id || accountId(account.baseUrl || account.coreUrl,account.email || account.subject)
      const id = account.alternateId ? this.freeId(wanted,account.alternateId) : wanted
      const previous = this.data.accounts.find(item => item.id === id)
      // New credentials belong to a new Core session, so none from the old one may stay beside them.
      const kept = account.tokens?.accessToken || account.tokens?.sessionCookie ? undefined : previous?.tokens
      const next = {
        ...previous,
        id,
        baseUrl:account.baseUrl || account.coreUrl,
        coreUrl:account.coreUrl || account.baseUrl,
        email:account.email || '',
        displayName:account.displayName || account.email || '',
        avatarUrl:account.avatarUrl || '',
        tokens:{
          accessToken:account.tokens?.accessToken || kept?.accessToken || null,
          refreshToken:account.tokens?.refreshToken || kept?.refreshToken || null,
          expiresAt:account.tokens?.expiresAt ?? kept?.expiresAt ?? null,
          idToken:account.tokens?.idToken || kept?.idToken || null,
          sessionCookie:account.tokens?.sessionCookie || kept?.sessionCookie || null
        },
        addedAt:previous?.addedAt || now,
        lastUsedAt:now
      }
      this.data.accounts = [...this.data.accounts.filter(item => item.id !== id),next]
      this.data.activeAccountId = id
      this.save()
      return next
    })
  }

  activate(id) {
    return withLock(this.file,() => {
      this.reload()
      const account = this.data.accounts.find(item => item.id === id)
      if (!account) throw Error('invalid')
      account.lastUsedAt = new Date().toISOString()
      this.data.activeAccountId = id
      this.save()
      return account
    })
  }

  signOut(id) {
    return withLock(this.file,() => {
      this.reload()
      const target = id || this.pickActive()?.id
      this.data.accounts = this.data.accounts.filter(account => account.id !== target)
      const next = this.pickActive()
      this.data.activeAccountId = next?.id || null
      this.save()
      return next
    })
  }

  signOutAll() {
    return withLock(this.file,() => {
      const {accounts} = this.reload()
      this.data = emptyStore()
      this.save()
      return accounts
    })
  }

  watch(onChange) {
    this.ensureDir()
    let timer
    const notify = () => {
      if (this.writing) return
      clearTimeout(timer)
      timer = setTimeout(() => {
        this.reload()
        onChange(this.publicState())
      },40)
    }
    const watcher = fs.watch(this.dir,(_event,name) => {
      if (!name || name === path.basename(this.file) || name === 'shared-accounts.key') notify()
    })
    watcher.unref?.()
    return () => { clearTimeout(timer); watcher.close() }
  }
}

module.exports = {
  SharedAccounts,sharedAccountsPath,accountId,encryptSecret,decryptSecret,TOKEN_FIELDS,emptyStore
}
