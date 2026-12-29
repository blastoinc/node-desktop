const $ = id => document.getElementById(id)
const api = window.nodeApp
let data,t,view,started=false,step=1,noticeTimer,searchId=0,roleReady=false,roleGen=0,accountMenuOpen=false,qrTick
const STATUS_KIND = {connected:'success',starting:'queued',stopped:'neutral',error:'danger',billingLocked:'warning'}
// Until the first state is on screen, any error would leave an empty window. The page says so in both languages,
// because the catalog comes with that state.
function startupProblem() {
  if (started) return
  document.body.classList.add('signed-out')
  $('login').hidden = true
  $('startupProblem').hidden = false
}
addEventListener('error',startupProblem)
addEventListener('unhandledrejection',startupProblem)
$('reload').onclick = ()=>location.reload()
function element(tag,text) {
  const el = document.createElement(tag)
  el.textContent = text
  return el
}
function markdownView(text) {
  const wrap = document.createElement('div')
  wrap.className = 'markdown'
  wrap.innerHTML = BlastoMarkdown.renderMarkdown(text)
  return wrap
}
function applyTheme(preference) {
  const next = preference === 'light' || preference === 'dark' ? preference : 'system'
  document.documentElement.setAttribute('data-theme', next)
  try { localStorage.setItem('blasto.theme_preference', next) } catch (err) {}
  document.querySelectorAll('[data-theme-pref]').forEach(button=>{
    button.setAttribute('aria-checked', button.dataset.themePref === next ? 'true' : 'false')
  })
}
function notice(text,kind='info') {
  clearTimeout(noticeTimer)
  $('notice').textContent = text
  $('notice').dataset.kind = kind
  $('notice').hidden = !text
  noticeTimer = setTimeout(()=>$('notice').hidden=true,4800)
}
function feedback(id,text,kind) {
  const el = $(id)
  if (!el) return
  el.hidden = !text
  el.textContent = text || ''
  if (kind) el.dataset.kind = kind
  else delete el.dataset.kind
}
async function call(action,value) {
  const response = await api.call(action,value)
  if (response.error) throw Error(t[response.error]+' '+response.code)
  return response.result
}
function handle(fn) {
  return async event=>{
    const button = event?.currentTarget?.tagName === 'BUTTON' ? event.currentTarget : null
    try {
      if (button) { button.disabled = true; button.classList.add('busy') }
      await fn(event)
    } catch (err) { notice(err.message || t.failed,'error') }
    finally {
      if (button) { button.disabled = false; button.classList.remove('busy') }
    }
  }
}
function click(id,fn) { $(id).onclick = handle(fn) }
function date(time) {
  return time ? new Intl.DateTimeFormat(data.language,{dateStyle:'medium',timeStyle:'medium'}).format(time) : '-'
}
// Names are the case-sensitive keys used in the workspace's provider configuration.
const providerLabels = new Map([
  ['codex','Codex'], ['claude','Claude Code'], ['grok','Grok'],
  ['gemini_cli','Gemini CLI'], ['ollama','Ollama']
])
function fillProviders(saved = []) {
  // A new connection starts with the coding tools on this computer.
  const selected = new Set(saved.length ? saved : Object.keys(data.tools).filter(name => data.tools[name]))
  const choices = new Set([...providerLabels.keys(), ...selected])
  $('providerChoices').replaceChildren(...Array.from(choices, name => {
    const checkbox = document.createElement('input')
    checkbox.type = 'checkbox'
    checkbox.value = name
    checkbox.checked = selected.has(name)
    const label = document.createElement('label')
    const text = element('span', providerLabels.get(name) || name)
    if (name in data.tools) {
      const key = data.tools[name] ? 'toolFound' : 'toolMissing'
      const status = element('small', t[key])
      // A language change updates everything with this attribute and keeps unsaved choices.
      status.dataset.t = key
      text.append(status)
    }
    label.append(checkbox, text)
    return label
  }))
  $('providerNames').value = ''
}
function selectedProviders() {
  const checked = Array.from($('providerChoices').querySelectorAll('input:checked'), input => input.value)
  const additional = $('providerNames').value.split(',').map(name => name.trim()).filter(Boolean)
  return [...new Set([...checked, ...additional])]
}
function fill() {
  const p = data.profile
  for (const key of ['workspace','backend','endpoint','core']) $(key).value = p[key] ?? ''
  fillProviders(p.providers)
  if (!$('core').value) $('core').value = data.lastBlastoUrl || ''
  $('storageDir').value = p.storage ?? ''
  $('filePort').value = p.filePort || 9001
  $('fileUrl').value = p.fileUrl?.startsWith('https://') ? p.fileUrl : ''
  $('runJobs').checked = !!p.runJobs
  suggestFolder()
  $('auto').checked = data.auto
  $('found').textContent = '-'
  $('admin').value = ''
  if (!$('blastoUrl').value) $('blastoUrl').value = data.lastBlastoUrl || p.core || ''
}
// Each connected Vibe starts with a folder of its own.
function suggestFolder() {
  if (data.registered || !data.folder) return
  if (data.profile.role === 'worker' && !$('workspace').value) $('workspace').value = data.folder
}
function initials(account) {
  const source = (account?.displayName || account?.email || '?').trim()
  const parts = source.split(/[\s@._-]+/).filter(Boolean)
  return ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase() || '?'
}
function closeAccountMenu() {
  accountMenuOpen = false
  $('accountMenu').hidden = true
  $('accountButton').setAttribute('aria-expanded','false')
}
function renderAccounts() {
  const signedIn = !!data.signedIn
  const showLogin = !!data.login
  document.body.classList.toggle('signed-out', showLogin)
  $('login').hidden = !showLogin
  // Someone signed in through another Blasto app can still switch back or sign out here.
  const known = signedIn || !!data.activeAccount
  $('accountSwitcher').hidden = !known
  const waiting = showLogin && data.otherApp && !data.addingAccount
  $('otherApp').hidden = !waiting
  $('otherApp').textContent = waiting
    ? t.otherApp.replace('{account}',()=>data.activeAccount?.email || data.activeAccount?.displayName || '') : ''
  $('retryLogin').hidden = !data.loginError
  $('cancelAddAccount').hidden = !data.addingAccount
  if (showLogin && !$('blastoUrl').value) $('blastoUrl').value = data.lastBlastoUrl || data.profile.core || ''
  renderQr()
  if (!known) { closeAccountMenu(); return }
  const active = data.activeAccount || {}
  $('accountAvatar').textContent = initials(active)
  $('accountButton').setAttribute('aria-label', t.accountMenu)
  $('accountName').textContent = active.displayName || active.email || t.accounts
  $('accountEmail').textContent = active.email || ''
  $('accountHost').textContent = active.host || ''
  const others = (data.accounts || []).filter(account => !account.active)
  $('accountList').replaceChildren(...others.map(account => {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'account-choice'
    button.setAttribute('role','menuitem')
    button.append(element('strong', account.displayName || account.email), element('small', (account.email || '') + (account.host ? ' · ' + account.host : '')))
    button.onclick = handle(() => call('switchAccount', account.id).then(closeAccountMenu))
    return button
  }))
  $('signOutAll').hidden = (data.accounts || []).length < 2
}
function renderQr() {
  const qr = data?.qr
  $('qrPanel').hidden = !qr
  if (!qr) {
    $('qrImage').replaceChildren()
    $('qrCountdown').textContent = ''
    clearInterval(qrTick)
    qrTick = null
    return
  }
  if ($('qrImage').dataset.svg !== qr.svg) {
    $('qrImage').dataset.svg = qr.svg
    $('qrImage').innerHTML = qr.svg
  }
  const tick = () => {
    const current = data?.qr
    if (!current) return
    const seconds = Math.max(0, Math.ceil((current.expiresAt - Date.now()) / 1000))
    $('qrCountdown').textContent = t.qrExpires.replace('{seconds}', String(seconds))
  }
  tick()
  if (!qrTick) qrTick = setInterval(tick, 1000)
}
function profile() {
  return {core:$('core').value.trim(),backend:$('backend').value,endpoint:$('endpoint').value.trim(),
    workspace:$('workspace').value,storage:$('storageDir').value,
    filePort:Number($('filePort').value),fileUrl:$('fileUrl').value.trim(),providers:selectedProviders(),runJobs:$('runJobs').checked}
}
function layout() {
  const wizard = view === 'setup', settings = view === 'settings', dash = view === 'dashboard'
  const ai = data.profile.role === 'model_server'
  const files = data.profile.role === 'file_server'
  const sections = {
    rolePicker:dash || settings || wizard && step===1,
    steps:wizard,checklist:wizard,config:settings || wizard && step===1,ai,compute:data.profile.role==='worker',storage:files,
    address:settings || wizard && step===2,credentials:wizard && step===2 && !data.registered && !data.signedIn,
    hero:dash || wizard && step===3,controls:dash,service:settings || wizard && step===3,
    now:wizard,uninstall:data.installed,install:!data.installed,
    appearance:settings,actions:settings || wizard,back:wizard && step>1,next:wizard && (step!==2 || data.registered || data.signedIn),
    save:settings,remove:settings && data.registered,metrics:dash,statusLine:dash || wizard && step===3,
    license:dash || settings,detectedRole:wizard && step===1 && !!data.detectedRole,
    connections:dash && data.connections.length > 0,
    jobRunner:!data.profile.localMode,
    reader:view==='docs',chat:view==='help',warning:!data.secure
  }
  for (const [id,visible] of Object.entries(sections)) $(id).hidden = !visible
  document.querySelectorAll('[data-view]').forEach(b=>b.classList.toggle('active',b.dataset.view===view))
  Array.from($('steps').children).forEach((el,i)=>el.classList.toggle('active',step===i+1))
  const roles = data.connections.find(connection=>connection.active)?.roles || []
  for (const role of ['worker','model_server','file_server']) {
    const button = $(role)
    button.classList.toggle('active',role===data.profile.role)
    button.setAttribute('aria-pressed',String(role===data.profile.role))
    const pill = button.querySelector('.pill')
    const status = roles.find(item=>item.role===role)?.status
    pill.hidden = !status
    pill.textContent = status ? t[status] : ''
    pill.dataset.kind = STATUS_KIND[status] || 'neutral'
  }
  $('selectedMode').textContent = t[data.profile.role]
  $('heading').textContent = t[view]
  $('next').textContent = step===3 ? t.dashboard : t.next
  $('installed').textContent = t[data.installed?'installed':'absent']
  $('core').readOnly = data.registered || roles.length > 0
}
function live() {
  const p = data.profile,m = data.metrics
  $('badge').textContent = t[data.status] || data.status
  $('badge').dataset.kind = STATUS_KIND[data.status] || 'neutral'
  $('role').textContent = t[p.role]
  $('ready').textContent = data.registered ? t.ready : t.needsToken
  $('ready').dataset.kind = data.registered ? 'success' : 'warning'
  $('show-id').textContent = p.node_id
  $('show-core').textContent = p.core
  $('show-last').textContent = date(data.last)
  const ai = p.role === 'model_server'
  const files = p.role === 'file_server'
  const values = [
    ['CPU',m && m.cpu_percent+'% · '+m.cpu_cores],
    ['RAM',m && m.memory_used_mb+' / '+m.memory_total_mb+' MB'],
    ['GPU',m?.gpu],[t.disk,m && m.disk_free_gb+' GB'],
    ai ? [t.models,m?.models.join(', ') || (m && t.none)] : files ? [t.storage,p.storage] : [t.jobs,m?.active_jobs]
  ]
  if (ai) values.push([t.requests,m?.active_requests])
  $('metrics').replaceChildren(...values.map(([key,value])=>{
    const card = document.createElement('div')
    card.append(element('small',key),element('span',value ?? '-'))
    return card
  }))
  const kind = STATUS_KIND[data.status] || 'neutral'
  const line = t[data.status] ? t[data.status] + (data.last ? ' · ' + date(data.last) : '') : ''
  feedback('statusLine', line, kind)
  feedback('workerProblem', t[data.problem], 'warning')
  renderConnections()
  $('licenseCopy').textContent = t[data.license] || t.licenseUnknown
  if (data.detectedRole) feedback('detectedRole', t[data.detectedRole==='model_server'?'roleDetectedModel':'roleDetectedWorker'], 'info')
}
function connectionButton(key,title,fn) {
  const button = element('button',t[key])
  button.type = 'button'
  button.setAttribute('aria-label',t[key] + ' · ' + title)
  button.onclick = handle(fn)
  return button
}
function connectionRow(connection) {
  const {key,active,status,place,email,roles,folder,problem} = connection
  const title = [place,email].filter(Boolean).join(' · ')
  const row = element('div','')
  row.className = 'connection'
  const about = element('div','')
  about.className = 'grow'
  about.append(element('strong',title))
  for (const item of roles) about.append(element('small',t[item.role] + ' · ' + t[item.status]))
  if (folder) about.append(element('small',folder))
  if (problem) about.append(element('small',t[problem]))
  const pill = element('b',t[status])
  pill.className = 'pill'
  pill.dataset.kind = STATUS_KIND[status]
  row.append(about,pill)
  if (!active) row.append(connectionButton('openConnection',title,()=>call('openConnection',key)))
  row.append(status === 'stopped'
    ? connectionButton('startConnection',title,()=>call('startConnection',key))
    : connectionButton('pauseConnection',title,()=>call('pauseConnection',key)))
  row.append(connectionButton('removeConnection',title,()=>{
    if (confirm(t.confirmRemove.replace('{name}',()=>title))) return call('removeConnection',key)
  }))
  return row
}
let shownConnections
function renderConnections() {
  // Heartbeats publish often. Rebuilding unchanged rows would take the focus off their buttons.
  const next = JSON.stringify([data.language,data.connections])
  if (next === shownConnections) return
  shownConnections = next
  $('connectionList').replaceChildren(...data.connections.map(connectionRow))
}
function navigate(page,number=1) {
  view = page
  if (page==='dashboard') $('modeOptions').open = true
  step = number
  layout()
  window.scrollTo(0,0)
  if (view==='docs') handle(()=>read())()
  if (view==='setup' && !data.registered) handle(()=>detectRole())()
}
async function detectRole() {
  if (roleReady || data.connections.some(connection=>connection.active) || data.registered || data.profile.role === 'file_server') return
  roleReady = true
  const role = data.profile.role
  const node = data.profile.node_id
  const gen = roleGen
  const result = await call('detectRole')
  if (roleGen !== gen || data.registered || data.profile.role !== role || data.profile.node_id !== node) return
  if (result.role !== data.profile.role) await call('select',result.role)
  if (roleGen !== gen || data.registered || data.profile.role !== result.role) return
  if (result.role === 'model_server' && result.backend) {
    $('backend').value = result.backend
    $('endpoint').value = result.endpoint
    $('found').textContent = result.models.join(', ') || t.none
  }
}
function update({data:next,view:page,notice:key}) {
  if (!data) {
    $("tls").checked = next.stack.tls
    $("enableWorker").checked = next.stack.worker
    $("enableWorker").disabled = !next.stack.worker
  }
  $("billing").hidden = !next.locked
  $("freeLimit").hidden = !(next.claimed || next.limited)
  $("freeLimitCopy").textContent = next.claimed ? next.t.machineClaimed : next.limited ? next.t.freeLimit : ''
  $("freeSignIn").hidden = !next.claimed
  $("seePlans").hidden = !(next.claimed || next.limited)
  const locale = next.language!==data?.language
  const changed = next.profile.node_id!==data?.profile.node_id
  data = next
  t = data.t
  document.documentElement.lang = data.language
  applyTheme(data.theme_preference)
  $('language').value = data.language
  $('version').textContent = 'v'+data.version
  if (locale) document.querySelectorAll('[data-t]').forEach(el=>el.textContent=t[el.dataset.t])
  if (changed || page==='finish' || page==='settings') fill()
  // Login can open setup without changing the node ID. Fill only an empty Core field.
  else if (!$('core').value) $('core').value = data.profile.core || data.lastBlastoUrl || ''
  suggestFolder()
  if (changed || locale) $('messages').replaceChildren()
  if (page==='profile') navigate(data.registered ? view : 'setup')
  else if (page==='finish') navigate('setup',3)
  else if (page || !view) navigate(page || (data.registered?'dashboard':'setup'))
  else {
    layout()
    if (locale && view==='docs') handle(()=>read())()
  }
  live()
  if (key) notice(t[key], ['failed','stackFailed','signOutUnconfirmed'].includes(key) ? 'error' : 'success')
  renderAccounts()
  document.querySelector('main').hidden = !!data.login
  started = true
  $('startupProblem').hidden = true
}
function loginUrl() {
  return $('blastoUrl').value.trim()
}
async function startLogin() {
  feedback('loginStatus', t.waiting, 'queued')
  try {
    await call('signInCore', loginUrl())
    feedback('loginStatus', t.waiting, 'queued')
  } catch (err) {
    feedback('loginStatus', err.message || t.loginFailed, 'error')
    $('retryLogin').hidden = false
    throw err
  }
}
document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>{fill();navigate(b.dataset.view)})
document.querySelectorAll('[data-theme-pref]').forEach(button=>{
  button.onclick = handle(()=>call('theme',button.dataset.themePref))
})
$('language').onchange = handle(e=>call('language',e.target.value))
for (const id of ['worker','model_server','file_server']) click(id,()=>{
  roleReady = true
  roleGen++
  if (data.profile.role!==id) return call('select',id)
  if (!data.registered && view!=='setup') navigate('setup')
})
click('folder',async()=>{ $('workspace').value = await call('folder') || $('workspace').value })
click('storageFolder',async()=>{ $('storageDir').value = await call('folder') || $('storageDir').value })
$('backend').onchange = ()=>{
  const port = {ollama:11434,vllm:8000,llamacpp:8080}[$('backend').value]
  $('endpoint').value = port ? 'http://127.0.0.1:'+port : ''
  $('found').textContent = '-'
}
for (const id of ['detect','probe']) click(id,async()=>{
  $('found').textContent = t.waiting
  $('found').dataset.kind = 'queued'
  feedback('setupStatus', t.waiting, 'queued')
  const result = await call(id,profile())
  const selected = id==='detect' ? result.find(r=>r.models.length) || result.find(r=>r.reachable) : result
  if (!selected?.reachable) {
    $('found').textContent=t.offline
    $('found').dataset.kind = 'danger'
    feedback('setupStatus', t.offline, 'error')
    return
  }
  $('backend').value = selected.backend
  $('endpoint').value = selected.endpoint
  $('found').textContent = selected.models.join(', ') || t.none
  $('found').dataset.kind = selected.models.length ? 'success' : 'warning'
  feedback('setupStatus', selected.models.join(', ') || t.none, selected.models.length ? 'success' : 'warning')
})
function requireProvider() {
  if (data.profile.role !== 'worker' || selectedProviders().length) return
  $('providerChoices').querySelector('input').focus()
  throw Error(t.providerHint)
}
click('next',async()=>{
  if (step===1) requireProvider()
  if (step===3) return navigate('dashboard')
  const next = step+1
  if (step===1 && data.registered) await call('save',profile())
  if (step===2 && data.signedIn && !data.registered) await call('registerSession',profile())
  navigate('setup',next)
})
click('back',()=>navigate('setup',step-1))
click('test',async()=>{
  notice(t.waiting,'info')
  feedback('connectStatus', t.waiting, 'queued')
  try {
    await call('test',$('core').value)
    notice(t.connected,'success')
    feedback('connectStatus', t.connected, 'success')
  } catch (err) {
    feedback('connectStatus', err.message || t.failed, 'error')
    throw err
  }
})
click('browser',()=>call('browser',profile()))
$('loginForm').onsubmit = handle(async event=>{
  event.preventDefault()
  await startLogin()
})
click('retryLogin', startLogin)
click('signInQr', async()=>{
  feedback('loginStatus', t.waiting, 'queued')
  try {
    await call('startQrLogin', loginUrl())
    feedback('loginStatus', '', '')
  } catch (err) {
    feedback('loginStatus', err.message || t.loginFailed, 'error')
    $('retryLogin').hidden = false
    throw err
  }
})
$('passwordLogin').onsubmit = handle(async event=>{
  event.preventDefault()
  feedback('loginStatus', t.waiting, 'queued')
  const username = $('username').value.trim()
  const password = $('password').value
  try {
    await call('signInPassword', {core:loginUrl(), username, password})
    $('password').value = ''
    feedback('loginStatus', '', '')
  } catch (err) {
    feedback('loginStatus', err.message || t.loginFailed, 'error')
    $('retryLogin').hidden = false
    throw err
  }
})
click('refreshQr', ()=> data?.qr?.mode === 'link' ? call('startQrLink') : call('startQrLogin', loginUrl() || data.lastBlastoUrl))
click('cancelQr', ()=>call('cancelQr'))
click('loginLaunchStack', async()=>{
  $('loginLaunchStack').disabled = true
  feedback('loginStackStatus', t.waiting, 'queued')
  try {
    await call('stack',{tls:$('loginTls').checked,worker:$('loginEnableWorker').checked,mode:data.stack.mode})
    feedback('loginStackStatus', t.stackReady, 'success')
  } catch (err) {
    feedback('loginStackStatus', err.message || t.stackFailed, 'error')
    throw err
  } finally { $('loginLaunchStack').disabled = false }
})
click('loginTest', async()=>{
  feedback('loginStatus', t.waiting, 'queued')
  try {
    await call('test', loginUrl())
    feedback('loginStatus', t.connected, 'success')
  } catch (err) {
    feedback('loginStatus', err.message || t.loginFailed, 'error')
    $('retryLogin').hidden = false
    throw err
  }
})
click('cancelAddAccount', ()=>call('cancelAddAccount'))
$('accountButton').onclick = event => {
  event.stopPropagation()
  accountMenuOpen = !accountMenuOpen
  $('accountMenu').hidden = !accountMenuOpen
  $('accountButton').setAttribute('aria-expanded', accountMenuOpen ? 'true' : 'false')
}
click('addAccount', ()=>{ closeAccountMenu(); return call('addAccount') })
click('connectVibe', ()=>call('addAccount'))
click('linkDevice', ()=>{ closeAccountMenu(); return call('startQrLink') })
click('signOut', ()=>{ closeAccountMenu(); return call('signOutAccount') })
click('signOutAll', ()=>{ closeAccountMenu(); return call('signOutAll') })
document.addEventListener('pointerdown', event => {
  if (!accountMenuOpen || $('accountSwitcher').contains(event.target)) return
  closeAccountMenu()
})
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') closeAccountMenu()
})
$('blastoUrl').oninput = () => { $('retryLogin').hidden = !data?.loginError }
click('save',()=>{
  requireProvider()
  return call('save',profile())
})
for (const id of ['start','stop','restart']) click(id,async()=>{
  notice(t.waiting,'info')
  await call(id)
})
click('now',async()=>{await call('start');navigate('dashboard')})
click('install',()=>call('install',$('auto').checked))
click('uninstall',async()=>{await call('uninstall');$('auto').checked=false})
$('auto').onchange = handle(async()=>{
  if (data.installed) {
    try { await call('install',$('auto').checked) }
    finally { $('auto').checked=data.auto }
  }
})
for (const id of ['disconnect','revoke']) click(id,()=>{
  const token = $('admin').value
  $('admin').value = ''
  if (confirm(t.confirm.replace('{id}',data.profile.node_id))) return call(id,token)
})

function article(doc) {
  $('article').replaceChildren(element('h2',doc.title), markdownView(doc.body))
  for (const b of $('toc').children) b.classList.toggle('active',b.dataset.id===doc.id)
}
async function read(id) {
  const seq = ++searchId
  const docs = await call('search',$('search').value)
  if (seq!==searchId) return
  $('toc').replaceChildren(...docs.map(doc=>{
    const button = element('button',doc.title)
    button.dataset.id = doc.id
    button.onclick = ()=>article(doc)
    return button
  }))
  if (docs.length) article(docs.find(d=>d.id===id) || docs[0])
  else $('article').textContent = t.empty
}
$('search').oninput = handle(()=>read())
document.querySelector('#chat form').onsubmit = handle(async event=>{
  event.preventDefault()
  const question = $('question').value.trim()
  if (!question) return
  $('question').value=''
  const mine = element('div',question), reply = element('div',t.waiting)
  mine.className='mine'
  reply.dataset.kind = 'queued'
  $('messages').append(mine,reply)
  reply.scrollIntoView({block:'center'})
  const result = await call('ask',question)
  reply.replaceChildren(element('small',result.local?t.local:t.cloud), markdownView(result.answer))
  for (const doc of result.citations) {
    const b = element('button',doc.title)
    b.onclick = handle(async()=>{
      $('search').value=''
      navigate('docs')
      await read(doc.id)
    })
    reply.append(b)
  }
  if (view==='help') reply.scrollIntoView({block:'center'})
})
document.addEventListener('click',event=>{
  const link = event.target.closest('a[href]')
  if (!link || !link.closest('.markdown')) return
  event.preventDefault()
  handle(()=>call('openLink',link.getAttribute('href')))()
})
api.subscribe(update)
call('state').then(data=>update({data}))
click('renew',()=>call('admin'))
click('openAdmin',()=>call('admin'))
click('setupChecklist',()=>call('setupChecklist',$('core').value.trim() || data.profile.core || data.lastBlastoUrl))
click('recheck',()=>call('recheck'))
click('freeSignIn',()=>call('signIn',profile()))
click('seePlans',()=>call('seePlans'))
click('launchStack',async()=>{
  $('launchStack').disabled = true
  notice(t.waiting,'info')
  feedback('stackStatus', t.waiting, 'queued')
  try {
    await call('stack',{tls:$('tls').checked,worker:$('enableWorker').checked,mode:data.stack.mode})
    notice(t.stackReady,'success')
    feedback('stackStatus', t.stackReady, 'success')
  } catch (err) {
    feedback('stackStatus', err.message || t.stackFailed, 'error')
    throw err
  } finally { $('launchStack').disabled = false }
})
