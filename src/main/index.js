const {app,BrowserWindow,ipcMain,dialog,shell,nativeTheme} = require('electron')
const path = require('node:path')
const {pathToFileURL} = require('node:url')
const {Store,ROLES} = require('./store')
const {CoreClient,normalizeUrl,normalizeBlastoUrl} = require('./core-client')
const {SharedAccounts,accountId} = require('./shared-accounts')
const {Auth,mint} = require('./auth')
const {Runtime,sample} = require('./node-runtime')
const {service} = require('./service-installer')
const {detect,detectRole,probe,defaults} = require('./backend-probe')
const {adminUrl,setupChecklistUrl} = require('./links')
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
let accounts,sessionToken,loginError=false,addingAccount=false,syncing=false
function start(client,p,token) {
  const executor = p.localMode && stack.config({mode:p.localMode}).worker ? stack.executor(stackDir,p,token,()=>{
    runtime.stop()
    runtime.status = 'error'
    runtime.log('stackFailed','error')
  }) : undefined
  return runtime.start(client,p,token,executor)
}
async function installStack(value) {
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
  if (!c.worker) {
    if (existing.localMode) {
      delete existing.localMode
      store.save()
    }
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
  publish('dashboard')
  await start(client,p,token)
}
let win,store,quitting,busy,licenseKey='licenseUnknown',detectedRole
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
  for (const role of ROLES) store.data.profiles[role].core = url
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
      accessToken:token,
      refreshToken:me.refreshToken || me.refresh_token || user.refreshToken || null,
      expiresAt:me.expiresAt || me.expires_at || user.expiresAt || null,
      idToken:me.idToken || me.id_token || user.idToken || null,
      sessionCookie:me.sessionCookie || me.session_cookie || null
    }
  }
}
async function rememberAccount(core,token) {
  const me = await coreFor(core).me(token)
  if (me.authenticated === false) throw Error('401')
  const account = accounts.upsert(identityFrom(me,token,core))
  sessionToken = token
  loginError = false
  addingAccount = false
  applyCore(core)
  return account
}
function signedIn() {
  return !!(accounts?.active()?.tokens?.accessToken || store.token() || sessionToken)
}
async function restoreShared() {
  const active = accounts.active()
  if (!active?.tokens?.accessToken) {
    if (!store.token()) sessionToken = null
    return false
  }
  sessionToken = active.tokens.accessToken
  applyCore(active.coreUrl || active.baseUrl)
  loginError = false
  return true
}
async function dropNodeSession() {
  auth.pending = null
  runtime.stop()
  runtime.metrics = runtime.last = undefined
  const p = store.current
  store.update({...p,localMode:undefined,node_id:'node-'+require('node:crypto').randomUUID()},null)
}
async function adoptAccount(account) {
  sessionToken = account?.tokens?.accessToken || null
  if (account) applyCore(account.coreUrl || account.baseUrl)
  await dropNodeSession()
  if (!sessionToken) return
  try {
    const p = store.current
    if (p.core) {
      const ready = p.role === 'worker' ? path.isAbsolute(p.workspace) && p.providers?.length
        : p.role === 'file_server' ? path.isAbsolute(p.storage)
        : !!p.backend && !!p.endpoint
      if (ready) await register(p,sessionToken,'account')
    }
  } catch {}
}
function state() {
  const {language,theme_preference,auto,installed,lastBlastoUrl} = store.data
  const {status,metrics,last} = runtime
  const shared = accounts ? accounts.publicState() : {accounts:[],active:null,activeAccountId:null}
  const signed = signedIn()
  return {stack:stack.config({mode:process.env.BLASTO_WORKER_MODE === 'docker'?'docker':'host'}),
    locked:!!runtime.billing,language,theme_preference,theme:appearance(),auto,installed,status,metrics,last,profile:store.current,
    claimed:runtime.free?.code === 'machine_already_claimed',limited:runtime.free?.code === 'FREE_PREMIUM_LIMIT',
    canUpgrade:!!runtime.free,license:runtime.billing ? 'licensePaused' : licenseKey,detectedRole,
    registered:!!store.token(),secure:!!store.secure,t:catalogs[language],version:app.getVersion(),
    signedIn:signed,login:!signed || addingAccount,loginError,addingAccount,lastBlastoUrl:lastBlastoUrl || '',
    accounts:shared.accounts,activeAccount:shared.active}
}
async function refreshLicense() {
  const token = store.token()
  if (runtime.billing) { licenseKey = 'licensePaused'; return }
  if (!token || !store.current.core) { licenseKey = 'licenseUnknown'; return }
  try {
    const result = await coreFor(store.current.core).licenseStatus(token)
    if (!result) licenseKey = 'licenseUnknown'
    else if (result.code === 'LICENSE_SUSPENDED' || result.status === 'suspended_unpaid') {
      licenseKey = 'licensePaused'
      runtime.lock(Object.assign(Error('billingLocked'),{
        code:'LICENSE_SUSPENDED',base:store.current.core,renewUrl:result.renewUrl
      }))
    }
    else if (result.valid === false) licenseKey = 'licensePaused'
    else if (result.valid === true || result.status === 'active' || result.status === 'grace') licenseKey = 'licenseActive'
    else licenseKey = 'licenseUnknown'
  } catch (err) {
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
  const max_concurrency = Number.isInteger(input.max_concurrency) ? input.max_concurrency : store.current.max_concurrency
  const labels = Array.isArray(input.labels) ? input.labels : store.current.labels
  const {providers,workspace,backend,storage} = input
  const valid = list => Array.isArray(list) && list.every(v=>typeof v === 'string' && v.length<=128)
  if (!Number.isInteger(max_concurrency) || max_concurrency<1 || !valid(labels)) throw Error('invalid')
  const p = {role,node_id,core,max_concurrency,labels}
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
        runtime.stop()
        runtime.metrics = runtime.last = undefined
        store.update({...p,localMode:undefined,node_id:'node-'+require('node:crypto').randomUUID()},null)
      }
      const recovery = token ? {...attempted,localMode:undefined,node_id:store.current.node_id} : attempted
      runtime.free = null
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
      await shell.openExternal(auth.begin(validate(value)))
      return
    case 'signInCore': {
      try {
        const core = normalizeBlastoUrl(value)
        store.data.lastBlastoUrl = core
        store.save()
        await coreFor(core).discover()
        loginError = false
        await shell.openExternal(auth.begin({...store.current,core}))
        publish()
        return
      } catch (err) {
        loginError = true
        publish()
        throw err
      }
    }
    case 'addAccount':
      addingAccount = true
      loginError = false
      publish()
      return
    case 'cancelAddAccount':
      addingAccount = false
      loginError = false
      publish()
      return
    case 'switchAccount': {
      const account = accounts.activate(value)
      await adoptAccount(account)
      publish(store.token() ? 'dashboard' : 'setup')
      return
    }
    case 'signOutAccount': {
      const next = accounts.signOut()
      sessionToken = null
      await dropNodeSession()
      if (next) await adoptAccount(next)
      publish(next ? (store.token() ? 'dashboard' : 'setup') : undefined)
      return
    }
    case 'signOutAll':
      accounts.signOutAll()
      sessionToken = null
      addingAccount = false
      await dropNodeSession()
      publish()
      return
    case 'registerSession': {
      if (!sessionToken) throw Error('needsToken')
      return register(validate(value),sessionToken,'account')
    }
    case 'callback': {
      try {
        await rememberAccount(value.profile.core,value.token)
        try { return await register(value.profile,value.token,'account') }
        catch (err) {
          if (err.message === 'invalid') { publish('setup'); return }
          throw err
        }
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
async function command(action,value) {
  try {
    return await dispatch(action,value)
  } catch (err) {
    if (err.code === 'LICENSE_SUSPENDED') runtime.lock(err)
    if (err.code === 'machine_already_claimed' || err.code === 'FREE_PREMIUM_LIMIT') {
      runtime.hold(err)
      publish()
    }
    throw err
  }
}
async function dispatch(action,value) {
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
      publish()
      return result
    }
    case 'probe': return probe(value.backend,value.endpoint)
    case 'search': return search(guides[store.data.language],value)
    case 'ask': {
      const token = store.token()
      const core = runtime.status === 'connected' && token ? coreFor(store.current.core) : null
      return ask(value.slice(0,1000),store.data.language,core,token)
    }
  }
  if (busy) throw Error('busy')
  busy = true
  try { return await execute(action,value) } finally { busy = false }
}
function receive(link) {
  const result = auth.consume(link)
  if (!result) return
  open()
  command('callback',result).catch(()=>{ loginError = true; publish(undefined,'failed') })
}
async function ready() {
  const language = app.getLocale().startsWith('es') ? 'es':'en'
  store = new Store(app.getPath('userData'),require('electron').safeStorage,language)
  accounts = new SharedAccounts()
  await restoreShared()
  if (sessionToken && !store.token()) await adoptAccount(accounts.active())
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
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
  win.webContents.on('will-navigate',e=>e.preventDefault())
  win.webContents.session.setPermissionRequestHandler((_wc,_perm,cb)=>cb(false))
  win.on('close',e=>{ if (!quitting) { e.preventDefault(); win.hide() } })
  win.on('focus',()=>{ syncShared().catch(()=>{}) })
  accounts.watch(()=>{ syncShared().catch(()=>{}) })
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
    await command('stack',{}).catch(()=>publish(undefined,'stackFailed'))
  } else if (background && store.token()) await command('start')
}
async function syncShared() {
  if (!accounts || syncing) return
  syncing = true
  try {
    const before = sessionToken
    const restored = await restoreShared()
    const active = accounts.active()
    if (restored && active?.tokens?.accessToken && active.tokens.accessToken !== before) {
      await adoptAccount(active)
    } else if (!restored && before) {
      sessionToken = null
      await dropNodeSession()
    } else if (!restored && !store.token()) {
      sessionToken = null
    }
    publish()
  } finally { syncing = false }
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
      command('stack',{}).catch(()=>publish(undefined,'stackFailed'))
      return
    }
    open()
    receive(args.find(arg=>arg.startsWith('blasto-node:')))
  })
  app.whenReady().then(ready)
}
