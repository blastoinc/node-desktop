const {app,BrowserWindow,ipcMain,dialog,shell,nativeTheme} = require('electron')
const path = require('node:path')
const {pathToFileURL} = require('node:url')
const {Store,ROLES} = require('./store')
const {CoreClient,normalizeUrl,normalizeBlastoUrl,linkCode} = require('./core-client')
const {SharedAccounts,accountId} = require('./shared-accounts')
const {svg,approvePayload,linkPayload} = require('./qr')
const {Auth,mint} = require('./auth')
const {
  Turns,accountCredential,nodeCredential,personKey,accountsOfPerson,accountForNode,ownsNode,linkSource,signedInProfile
} = require('./account-flow')
const {Runtime,sample} = require('./node-runtime')
const {service} = require('./service-installer')
const {detect,detectRole,probe,defaults} = require('./backend-probe')
const {adminUrl,setupChecklistUrl,safeExternalUrl} = require('./links')
const {ask,guides} = require('../shared/help')
const {search} = require('../shared/bm25')
const menu = require('./menu')
const tray = require('./tray')
const paths = require('./paths')
const {PREFERENCES,resolveTheme,canvasColor} = require('./theme')
const catalogs = {en:require('../shared/locales/en.json'),es:require('../shared/locales/es.json')}
const page = pathToFileURL(paths.page).href
const stack = require('./local-stack')
const stackDir = path.join(app.getPath('userData'),'local-stack')
const coreFor = base => new CoreClient(normalizeBlastoUrl(base),stack.localRequest.bind(null,stackDir))
const auth = new Auth()
const turns = new Turns()
let accounts,sessionToken,loginError=false,addingAccount=false,syncQueued=false,qrSession=null,qrTimer=null
function start(client,p,token) {
  const executor = p.localMode && stack.config({mode:p.localMode}).worker ? stack.executor(stackDir,p,token,()=>{
    runtime.stop()
    runtime.status = 'error'
    runtime.push()
  }) : undefined
  return runtime.start(client,p,token,executor)
}
async function installStack(value) {
  const owner = nodeAccountId()
  const c = stack.config(value)
  const existing = store.data.profiles.worker
  if (c.worker && (!existing.localMode || existing.core !== c.core) && (store.data.sealed.worker || store.memory.worker))
    throw Error('disconnectFirst')
  if (store.current.localMode) runtime.stop()
  const {client,token} = await stack.install(stackDir,c,async fingerprint=>{
    const t = catalogs[store.data.language]
    const answer = await dialog.showMessageBox(win,{type:'warning',message:t.trustCA,detail:fingerprint,
      buttons:[t.trustCA,t.cancelTrust],defaultId:1,cancelId:1})
    return answer.response===0
  })
  await shell.openExternal(c.tls?c.core:'http://localhost:8084')
  delete store.data.managedWorker
  if (!c.worker) {
    if (existing.localMode) {
      delete existing.localMode
    }
    store.save()
    return
  }
  const workspace = path.join(stackDir,'workspace')
  require('node:fs').mkdirSync(workspace,{recursive:true,mode:0o700})
  const p = {...existing,node_id:'local',localPort:c.port,core:c.core,workspace,localMode:c.mode,
    providers:['claude','codex','gemini','xai','openai','anthropic',...Object.keys(stack.keys(process.env)).map(k=>k==='AWS_BEARER_TOKEN_BEDROCK'?'bedrock':k.slice(0,-8).toLowerCase())]}
  p.providers = [...new Set(p.providers)]
  await client.register(token,p)
  auth.pending = null
  runtime.stop()
  store.select('worker')
  store.update(p,token)
  store.data.nodeAccountId = owner
  store.save()
  publish('dashboard')
  await start(client,p,token)
}
let win,store,quitting,licenseKey='licenseUnknown',detectedRole
const runtime = new Runtime(()=>publish())
const send = data => win?.webContents.send('node:event',data)

function appearance() {
  return resolveTheme(store.data.theme_preference, nativeTheme.shouldUseDarkColors)
}
function applyNativeTheme() {
  nativeTheme.themeSource = store.data.theme_preference
  if (win && !win.isDestroyed()) win.setBackgroundColor(canvasColor(appearance()))
}
function applyCore(url) {
  if (!url) return
  store.data.lastBlastoUrl = url
  // A registered role stays on the Core that knows it, such as the one installed on this computer.
  for (const role of ROLES) if (!store.token(role)) store.data.profiles[role].core = url
  store.save()
}
function identityFrom(me,token,core) {
  const user = me.user && typeof me.user === 'object' ? me.user : me
  const email = user.email || user.username || user.login || me.login || 'account'
  const subject = user.id || user.sub || email
  return {
    id:accountId(core,email || subject),
    baseUrl:core,coreUrl:core,email,subject,
    displayName:user.display_name || user.displayName || user.username || email,
    avatarUrl:user.avatarUrl || user.avatar_url || '',
    tokens:{
      accessToken:typeof token === 'string' && token.startsWith('cookie:') ? null : token,
      refreshToken:me.refreshToken || me.refresh_token || user.refreshToken || null,
      expiresAt:me.expiresAt || me.expires_at || user.expiresAt || null,
      idToken:me.idToken || me.id_token || user.idToken || null,
      sessionCookie:typeof token === 'string' && token.startsWith('cookie:') ? token.slice(7)
        : me.sessionCookie || me.session_cookie || null
    }
  }
}
function anyNodeToken() {
  return ROLES.some(role=>store.token(role))
}
function sessionCore() {
  return accounts?.active()?.coreUrl || accounts?.active()?.baseUrl || store.data.lastBlastoUrl || store.current.core
}
async function rememberAccount(core,token) {
  const me = await coreFor(core).me(token)
  if (me.authenticated === false) throw Error('401')
  // This sign-in is complete, so one still open in the browser no longer counts.
  auth.pending = null
  // A refused registration leaves its warning without a node token.
  if (anyNodeToken()) await dropNodeSession()
  else retireRuntime()
  const identity = identityFrom(me,token,core)
  const account = accounts.upsert({...identity,alternateId:accountId(core,'node:' + identity.subject)})
  sessionToken = token
  loginError = false
  addingAccount = false
  applyCore(core)
  return account
}
async function endSessions(list) {
  const results = await Promise.all(list.map(account=>{
    const credential = accountCredential(account)
    return credential ? coreFor(account.coreUrl || account.baseUrl).endSession(credential) : true
  }))
  return results.every(Boolean)
}
// Another Blasto app may have made its own account active. Node then uses the one it saved for the same person.
function currentAccount() {
  const active = accounts?.active()
  return active ? accountForNode(accounts.data.accounts,active) : null
}
function signedIn() {
  return !!(nodeCredential(currentAccount()) || store.token() || sessionToken)
}
function nodeAccountId() {
  return personKey(accounts?.active())
}
function nodeCredentialsMatch() {
  // Tokens saved before owners were recorded have none, and stay with the first account seen here.
  if (!anyNodeToken() || !store.data.nodeAccountId) return true
  return ownsNode(store.data.nodeAccountId,accounts?.active())
}
async function reconcileNodeAccount() {
  if (nodeCredentialsMatch()) {
    if (anyNodeToken() && nodeAccountId() && !store.data.nodeAccountId) {
      store.data.nodeAccountId = nodeAccountId()
      store.save()
    }
    return false
  }
  await dropNodeSession()
  return true
}
async function restoreShared() {
  const active = currentAccount()
  const credential = nodeCredential(active)
  if (!credential) {
    // Another app signed this person in, so the sign-in screen starts with their Core.
    if (active) applyCore(active.coreUrl || active.baseUrl)
    if (!store.token()) sessionToken = null
    return false
  }
  sessionToken = credential
  applyCore(active.coreUrl || active.baseUrl)
  loginError = false
  return true
}
function publicQr() {
  if (!qrSession) return null
  return {mode:qrSession.mode,svg:qrSession.svg,expiresAt:qrSession.expiresAt,core:qrSession.core}
}
function stopQr() {
  clearTimeout(qrTimer)
  qrTimer = null
  qrSession = null
}
function expiryOf(result) {
  if (result.expiresAt || result.expires_at) return Date.parse(result.expiresAt || result.expires_at) || Date.now() + 120000
  const seconds = Number(result.expiresIn || result.expires_in || 120)
  return Date.now() + (Number.isFinite(seconds) ? seconds : 120) * 1000
}
function profileReady(p) {
  if (!p.core) return false
  return p.role === 'worker' ? path.isAbsolute(p.workspace || '') && !!p.providers?.length
    : p.role === 'file_server' ? path.isAbsolute(p.storage || '')
    : !!p.backend && !!p.endpoint
}
// The worker installed on this computer keeps its own identity when an account signs in to its Core.
function managedWorker(p) {
  const saved = store.data.managedWorker
  if (p.role !== 'worker' || !saved || saved.core !== p.core) return null
  const token = stack.savedToken(stackDir)
  return token ? {profile:{...p,...saved,node_id:'local'},token} : null
}
// A profile that still needs its folder or providers goes to setup without registering a node.
async function registerAccount(p,token) {
  const managed = managedWorker(p)
  if (managed) return register(managed.profile,managed.token,'node')
  if (!profileReady(p)) { publish('setup'); return }
  return register(p,token,'account')
}
async function pollQr() {
  const current = qrSession
  if (!current || current.mode !== 'approve') return
  if (Date.now() >= current.expiresAt) {
    stopQr()
    loginError = true
    publish()
    return
  }
  try {
    const status = await coreFor(current.core).qrStatus(current.challengeId,current.pollToken)
    if (qrSession !== current) return
    if (status.status === 'approved') {
      await turns.next(async()=>{
        // Signing out or cancelling while this waited ends the attempt.
        if (qrSession !== current) return
        // Core hands out the session once, so a failure from here on is shown instead of polled again.
        stopQr()
        try {
          const token = status.token || status.accessToken || status.access_token
          if (!token) throw Error('token')
          await rememberAccount(current.core,token)
          await registerAccount({...store.current,core:current.core},token)
        } catch (err) { noteFailure(err) }
      })
      return
    }
    if (['denied','expired','rejected'].includes(status.status)) {
      stopQr()
      loginError = true
      publish()
      return
    }
  } catch {
    if (qrSession !== current) return
  }
  qrTimer = setTimeout(()=>{ pollQr().catch(()=>{}) },1500)
}
function keepManaged() {
  const {core,localPort,localMode,workspace,providers} = store.data.profiles.worker
  if (localMode) store.data.managedWorker = {core,localPort,localMode,workspace,providers}
}
function retireRuntime() {
  licenseKey = 'licenseUnknown'
  runtime.reset()
}
async function dropNodeSession() {
  auth.pending = null
  retireRuntime()
  const current = store.data.role
  keepManaged()
  for (const role of ROLES) {
    store.data.role = role
    const p = store.current
    store.update({...p,localMode:undefined,node_id:'node-'+require('node:crypto').randomUUID()},null)
  }
  store.data.role = current
  store.data.nodeAccountId = ''
  store.save()
}
async function adoptAccount(account) {
  sessionToken = nodeCredential(account)
  await dropNodeSession()
  if (account) applyCore(account.coreUrl || account.baseUrl)
  if (!sessionToken) return
  try { await registerAccount(store.current,sessionToken) }
  catch (err) { noteFailure(err) }
}
function state() {
  const {language,theme_preference,auto,installed,lastBlastoUrl} = store.data
  const {status,metrics,last} = runtime
  const shared = accounts ? accounts.publicState() : {accounts:[],active:null,activeAccountId:null}
  const signed = signedIn()
  const current = currentAccount()
  return {stack:stack.config({mode:process.env.BLASTO_WORKER_MODE === 'docker'?'docker':'host'}),
    locked:!!runtime.billing,language,theme_preference,theme:appearance(),auto,installed,status,metrics,last,profile:store.current,
    claimed:runtime.free?.code === 'machine_already_claimed',limited:runtime.free?.code === 'FREE_PREMIUM_LIMIT',
    canUpgrade:!!runtime.free,license:runtime.billing ? 'licensePaused' : licenseKey,detectedRole,
    registered:!!store.token(),secure:!!store.secure,t:catalogs[language],version:app.getVersion(),
    // A registered role stays reachable without an account, so the role buttons remain on screen.
    signedIn:signed,login:!signed && !anyNodeToken() || addingAccount,loginError,addingAccount,lastBlastoUrl:lastBlastoUrl || '',
    accounts:shared.accounts,activeAccount:shared.active,otherApp:!!current && !nodeCredential(current),qr:publicQr()}
}
async function refreshLicense() {
  const token = store.token()
  if (runtime.billing) { licenseKey = 'licensePaused'; return }
  const {core} = store.current
  if (!token || !core) { licenseKey = 'licenseUnknown'; return }
  // An answer that arrives after an account change belongs to the previous account.
  const current = () => store.token() === token && store.current.core === core
  try {
    const result = await coreFor(core).licenseStatus(token)
    if (!current()) return
    if (!result) licenseKey = 'licenseUnknown'
    else if (result.code === 'LICENSE_SUSPENDED' || result.status === 'suspended_unpaid') {
      licenseKey = 'licensePaused'
      runtime.lock(Object.assign(Error('billingLocked'),{
        code:'LICENSE_SUSPENDED',base:core,renewUrl:result.renewUrl
      }))
    }
    else if (result.valid === false) licenseKey = 'licensePaused'
    else if (result.valid === true || result.status === 'active' || result.status === 'grace') licenseKey = 'licenseActive'
    else licenseKey = 'licenseUnknown'
  } catch (err) {
    if (!current()) return
    if (err.code === 'LICENSE_SUSPENDED') runtime.lock(err)
    licenseKey = runtime.billing ? 'licensePaused' : 'licenseUnknown'
  }
}
function publish(view,notice) {
  if (!win || win.isDestroyed()) return
  const data = state()
  tray(data.t,data.status,open,command,()=>app.quit())
  send({data,view,notice})
}
function open(view) {
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
  if (view) publish(view)
}
function validate(input) {
  const {role,node_id} = store.current
  const core = normalizeBlastoUrl(input.core)
  if (store.token() && core !== store.current.core) throw Error('disconnectFirst')
  if (sessionToken && !store.token()) {
    const bound = sessionCore()
    if (bound && core !== normalizeBlastoUrl(bound)) throw Error('disconnectFirst')
  }
  const {providers,workspace,backend,storage} = input
  const valid = list => Array.isArray(list) && list.every(v=>typeof v === 'string' && v.length<=128)
  const p = {role,node_id,core}
  if (role === 'worker') {
    if (!path.isAbsolute(workspace) || !valid(providers) || !providers.length) throw Error('invalid')
    if (store.current.localMode && (core !== store.current.core || workspace !== store.current.workspace)) throw Error('invalid')
    return {...p,workspace,providers,localPort:store.current.localPort,localMode:store.current.localMode}
  }
  if (role === 'file_server') {
    if (!path.isAbsolute(storage)) throw Error('invalid')
    return {...p,storage}
  }
  if (!Object.hasOwn(defaults,backend)) throw Error('invalid')
  return {...p,backend,endpoint:normalizeUrl(input.endpoint,true)}
}
async function register(p,credential,kind) {
  auth.pending = null
  // Another app can change the active account while Core answers. The token belongs to this one.
  const owner = kind === 'save' && store.data.nodeAccountId || nodeAccountId()
  const client = coreFor(p.core)
  if (store.token() && kind !== 'save') throw Error('disconnectFirst')
  if (kind !== 'save' && !credential?.trim()) throw Error('invalid')
  const token = kind === 'save' ? store.token() :
    kind === 'node' ? credential.trim() : await mint(client,credential.trim(),p.role)
  const resume = runtime.status !== 'stopped'
  if (token) {
    try { await client.register(token,{...p,...await sample(p)}) }
    catch (err) {
      if (err.code === 'machine_already_claimed' || err.code === 'FREE_PREMIUM_LIMIT') err.profile = p
      throw err
    }
  }
  runtime.free = null
  store.update(p,token)
  store.data.nodeAccountId = token ? owner : store.data.nodeAccountId
  store.save()
  if (resume && token) start(client,p,token)
  await refreshLicense()
  publish(kind === 'save' ? 'settings':'finish','saved')
}
async function execute(action,value) {
  const p = store.current
  const token = store.token()
  const client = p.core ? coreFor(p.core) : null
  switch (action) {
    case 'stack': return installStack({...value,mode:stack.config().mode})
    case 'admin':
      if (!p.core) throw Error('url')
      return shell.openExternal(adminUrl(p.core))
    case 'setupChecklist':
      if (!(value || p.core || store.data.lastBlastoUrl)) throw Error('url')
      return shell.openExternal(setupChecklistUrl(value || p.core || store.data.lastBlastoUrl))
    case 'seePlans': {
      if (runtime.free?.upgradeUrl) return shell.openExternal(runtime.free.upgradeUrl)
      const target = runtime.free?.base || p.core || store.data.lastBlastoUrl
      if (!target) throw Error('url')
      return shell.openExternal(normalizeBlastoUrl(target))
    }
    case 'signIn': {
      const attempted = value ? validate(value) : (runtime.free?.profile || p)
      if (token) {
        keepManaged()
        runtime.stop()
        runtime.metrics = runtime.last = undefined
        store.update({...p,localMode:undefined,node_id:'node-'+require('node:crypto').randomUUID()},null)
      }
      const recovery = token ? {...attempted,localMode:undefined,node_id:store.current.node_id} : attempted
      runtime.free = null
      stopQr()
      await shell.openExternal(auth.begin(recovery))
      publish('setup')
      return
    }
    case 'recheck': {
      const locked = runtime.billing
      if (!locked) return
      if (locked.base === p.core && token && client) {
        await start(client,p,token)
        await refreshLicense()
        return
      }
      await coreFor(locked.base).discover()
      if (runtime.billing === locked) {
        runtime.billing = null
        runtime.stop()
      }
      await refreshLicense()
      return
    }
    case 'theme':
      if (!PREFERENCES.includes(value)) throw Error('invalid')
      store.data.theme_preference = value
      applyNativeTheme()
      break
    case 'language':
      if (!['en','es'].includes(value)) throw Error()
      store.data.language = value
      menu(catalogs[value],open)
      break
    case 'select':
      auth.pending = null
      runtime.stop()
      runtime.metrics = runtime.last = undefined
      store.select(value)
      publish('profile')
      return
    case 'browser':
      if (token) throw Error('disconnectFirst')
      stopQr()
      await shell.openExternal(auth.begin(validate(value)))
      return
    case 'signInCore': {
      try {
        const core = normalizeBlastoUrl(value)
        store.data.lastBlastoUrl = core
        store.save()
        await coreFor(core).discover()
        loginError = false
        stopQr()
        await shell.openExternal(auth.begin({...store.current,core}))
        publish()
        return
      } catch (err) {
        loginError = true
        publish()
        throw err
      }
    }
    case 'signInPassword': {
      auth.pending = null
      try {
        const core = normalizeBlastoUrl(value?.core)
        const username = String(value?.username || '').trim()
        const password = String(value?.password || '')
        if (!username || !password) throw Error('invalid')
        store.data.lastBlastoUrl = core
        store.save()
        const token = await coreFor(core).passwordLogin(username,password)
        loginError = false
        stopQr()
        await rememberAccount(core,token)
        return await registerAccount({...store.current,core},token)
      } catch (err) {
        loginError = true
        publish()
        throw err
      }
    }
    case 'startQrLogin': {
      // The latest way to sign in replaces the one still open in the browser.
      auth.pending = null
      try {
        const core = normalizeBlastoUrl(value)
        store.data.lastBlastoUrl = core
        store.save()
        const created = await coreFor(core).qrCreate('approve')
        const challengeId = created.challengeId || created.challenge_id || created.challenge
        const pollToken = created.pollToken || created.poll_token
        if (!challengeId || !pollToken) throw Error('response')
        const payload = approvePayload(core,challengeId)
        stopQr()
        qrSession = {mode:'approve',core,challengeId,pollToken,svg:svg(payload),expiresAt:expiryOf(created)}
        loginError = false
        publish()
        pollQr().catch(()=>{})
        return publicQr()
      } catch (err) {
        loginError = true
        publish()
        throw err
      }
    }
    case 'startQrLink': {
      const source = linkSource(currentAccount(),p,token)
      if (!source) throw Error('needsToken')
      const core = normalizeBlastoUrl(source.core)
      const created = await coreFor(core).qrCreate('link',source.credential)
      const code = linkCode(created)
      if (!code) throw Error('response')
      const payload = linkPayload(core,code)
      stopQr()
      qrSession = {mode:'link',core,svg:svg(payload),expiresAt:expiryOf(created)}
      publish()
      return publicQr()
    }
    case 'cancelQr':
      stopQr()
      publish()
      return
    case 'addAccount':
      addingAccount = true
      loginError = false
      publish()
      return
    case 'cancelAddAccount':
      auth.pending = null
      stopQr()
      addingAccount = false
      loginError = false
      publish()
      return
    case 'switchAccount': {
      stopQr()
      accounts.activate(value)
      await adoptAccount(currentAccount())
      publish(store.token() ? 'dashboard' : 'setup')
      return
    }
    case 'signOutAccount': {
      stopQr()
      // One person can have accounts from other apps and one from Node. Signing out ends all of them.
      const leaving = accountsOfPerson(accounts.data.accounts,accounts.active())
      for (const account of leaving) accounts.signOut(account.id)
      const next = currentAccount()
      sessionToken = null
      await dropNodeSession()
      const ending = endSessions(leaving)
      if (next) await adoptAccount(next)
      const confirmed = await ending
      publish(next ? (store.token() ? 'dashboard' : 'setup') : undefined,confirmed ? undefined : 'signOutUnconfirmed')
      return
    }
    case 'signOutAll': {
      stopQr()
      const leaving = accounts.signOutAll()
      sessionToken = null
      addingAccount = false
      await dropNodeSession()
      publish(undefined,await endSessions(leaving) ? undefined : 'signOutUnconfirmed')
      return
    }
    case 'registerSession': {
      if (!sessionToken) throw Error('needsToken')
      return register(validate(value),sessionToken,'account')
    }
    case 'callback': {
      try {
        await rememberAccount(value.profile.core,value.token)
        return await registerAccount(signedInProfile(value.profile,store.current),value.token)
      } catch (err) {
        loginError = true
        publish()
        throw err
      }
    }
    case 'register': return register(validate(value.profile),value.token,value.kind === 'node'?'node':'account')
    case 'save': return register(validate(value),null,'save')
    case 'start':
    case 'restart':
      if (!token) throw Error('needsToken')
      if (!client) throw Error('url')
      if (action === 'restart') runtime.stop()
      start(client,p,token)
      await refreshLicense()
      return
    case 'stop': runtime.stop(); return
    case 'revoke':
      if (!client) throw Error('url')
      await client.revoke(value.trim() || token,p.node_id)
      // Fall through to remove local credentials only after success.
    case 'disconnect':
      if (p.role === 'worker') delete store.data.managedWorker
      auth.pending = null
      runtime.stop()
      runtime.metrics = runtime.last = undefined
      store.update({...p,localMode:undefined,node_id:'node-'+require('node:crypto').randomUUID()},null)
      publish('setup')
      return
    case 'install':
    case 'uninstall':
      if (!app.isPackaged) throw Error('packaged')
      await service(action,!!value)
      store.data.installed = action === 'install'
      store.data.auto = store.data.installed && !!value
      break
    default: throw Error('invalid')
  }
  store.save()
  publish(undefined,'saved')
}
// Shows the billing, account recovery or upgrade controls that belong to a refused registration.
function holdFailure(err) {
  if (err.code === 'LICENSE_SUSPENDED') runtime.lock(err)
  if (err.code === 'machine_already_claimed' || err.code === 'FREE_PREMIUM_LIMIT') {
    runtime.hold(err)
    publish()
    return true
  }
}
function noteFailure(err) {
  if (holdFailure(err)) return
  loginError = true
  publish(undefined,Object.hasOwn(catalogs.en,err.message) ? err.message : 'failed')
}
// Work that starts by itself waits its turn. A person's action answers "busy" instead.
async function command(action,value,wait=false) {
  try {
    return await dispatch(action,value,wait)
  } catch (err) {
    holdFailure(err)
    throw err
  }
}
async function dispatch(action,value,wait) {
  switch (action) {
    case 'state':
      await refreshLicense()
      return state()
    case 'folder': return (await dialog.showOpenDialog(win,{properties:['openDirectory']})).filePaths[0]
    case 'test': {
      try {
        const core = normalizeBlastoUrl(value)
        store.data.lastBlastoUrl = core
        store.save()
        await coreFor(core).discover()
        loginError = false
        return true
      } catch (err) {
        loginError = true
        throw err
      }
    }
    case 'detect': return detect()
    case 'detectRole': {
      const result = await detectRole()
      detectedRole = result.role
      // A sign-in registers the saved profile, so it needs the model server that was found.
      store.useDetected(result)
      publish()
      return result
    }
    case 'probe': return probe(value.backend,value.endpoint)
    case 'search': return search(guides[store.data.language],value)
    case 'openLink': return shell.openExternal(safeExternalUrl(value))
    case 'ask': {
      const token = store.token()
      const core = runtime.status === 'connected' && token ? coreFor(store.current.core) : null
      return ask(value.slice(0,1000),store.data.language,core,token)
    }
  }
  return turns[wait ? 'next' : 'now'](()=>execute(action,value))
}
function receive(link) {
  const result = auth.consume(link)
  if (!result) return
  // An approval of a QR code that is still open must not switch accounts again.
  stopQr()
  open()
  command('callback',result,true).catch(()=>{ loginError = true; publish(undefined,'failed') })
}
async function ready() {
  const language = app.getLocale().startsWith('es') ? 'es':'en'
  store = new Store(app.getPath('userData'),require('electron').safeStorage,language)
  accounts = new SharedAccounts()
  await restoreShared()
  await reconcileNodeAccount()
  if (sessionToken && !anyNodeToken()) await adoptAccount(currentAccount())
  applyNativeTheme()
  app.setAsDefaultProtocolClient('blasto-node')
  const background = process.argv.includes('--background')
  win = new BrowserWindow({width:1150,height:820,minWidth:680,minHeight:600,show:false,
    backgroundColor:canvasColor(appearance()),
    icon:paths.asset('icon-256.png'),
    webPreferences:{preload:paths.preload,contextIsolation:true,nodeIntegration:false,sandbox:true,
      additionalArguments:['--blasto-theme-preference='+store.data.theme_preference]}})
  win.once('ready-to-show',()=>{ if (!background) win.show() })
  nativeTheme.on('updated',()=>{
    applyNativeTheme()
    publish()
  })
  win.webContents.setWindowOpenHandler(({url})=>{
    try { shell.openExternal(safeExternalUrl(url)) } catch {}
    return {action:'deny'}
  })
  win.webContents.on('will-navigate',e=>e.preventDefault())
  win.webContents.session.setPermissionRequestHandler((_wc,_perm,cb)=>cb(false))
  win.on('close',e=>{ if (!quitting) { e.preventDefault(); win.hide() } })
  win.on('focus',()=>{ syncShared().catch(()=>{}) })
  // Focus still brings in changes when the system cannot watch the folder.
  try { accounts.watch(()=>{ syncShared().catch(()=>{}) }) } catch {}
  ipcMain.handle('node:command',async (event,action,value)=>{
    if (event.senderFrame !== win.webContents.mainFrame || event.senderFrame.url !== page || action === 'callback') throw Error('IPC')
    try { return {result:await command(action,value)} }
    catch (err) {
      const key = Object.hasOwn(catalogs.en,err.message) ? err.message : 'failed'
      return {error:key,code:/^\d{3}$/.test(err.message) ? err.message : ''}
    }
  })
  menu(catalogs[store.data.language],open)
  await win.loadURL(page)
  publish()
  if (process.argv.includes('--local-stack')) {
    await command('stack',{},true).catch(()=>publish(undefined,'stackFailed'))
  } else if (background && store.token()) await command('start',undefined,true)
}
async function syncShared() {
  if (!accounts || syncQueued) return
  syncQueued = true
  await turns.next(async()=>{
    // A change that arrives from here on queues another run.
    syncQueued = false
    const before = sessionToken
    const restored = await restoreShared()
    if (restored) {
      // A renewed credential for the same account leaves a registered node running.
      const dropped = await reconcileNodeAccount()
      if (dropped || sessionToken !== before && !anyNodeToken()) await adoptAccount(currentAccount())
    } else {
      sessionToken = null
      // A registered node keeps running while the same person is signed in through another Blasto app.
      if (accounts.active()) await reconcileNodeAccount()
      else if (before || store.data.nodeAccountId) await dropNodeSession()
    }
    publish()
  })
}
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('before-quit',()=>{ quitting = true; runtime.stop() })
  app.on('activate',()=>open())
  app.on('open-url',(event,url)=>{event.preventDefault(); receive(url)})
  app.on('second-instance',(_,args)=>{
    if (args.includes('--background')) return
    if (args.includes('--local-stack') && win) {
      open()
      command('stack',{},true).catch(()=>publish(undefined,'stackFailed'))
      return
    }
    open()
    receive(args.find(arg=>arg.startsWith('blasto-node:')))
  })
  app.whenReady().then(ready)
}
