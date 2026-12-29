// Opens the packaged app and checks that its window has something to read and click.
// The unit tests use a stand-in for Electron, so only this check runs the real preload and page together.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {spawn} = require('node:child_process')
const {setTimeout:wait} = require('node:timers/promises')
const PORT = 9333
const START_MS = 60000

function executable(dist) {
  const [folder,file] = process.platform === 'darwin'
    ? [process.arch === 'arm64' ? 'mac-arm64' : 'mac','Blasto Node.app/Contents/MacOS/Blasto Node']
    : process.platform === 'win32' ? ['win-unpacked','Blasto Node.exe'] : ['linux-unpacked','node-desktop']
  return path.resolve(dist,folder,file)
}
// A small client for the page's DevTools address, so the check needs no package of its own.
class Page {
  constructor(socket) {
    this.socket = socket
    this.next = 0
    this.waiting = new Map()
    this.errors = []
    socket.onmessage = ({data})=>{
      const {id,method,params,result,error} = JSON.parse(data)
      if (method === 'Runtime.exceptionThrown') {
        const {text,exception} = params.exceptionDetails
        this.errors.push(exception?.description || text)
      }
      if (method === 'Runtime.consoleAPICalled' && params.type === 'error')
        this.errors.push(params.args.map(arg=>arg.description || arg.value).join(' '))
      this.waiting.get(id)?.(error ? {error} : result)
      this.waiting.delete(id)
    }
  }
  static async open() {
    const end = Date.now() + START_MS
    while (Date.now() < end) {
      try {
        const pages = await (await fetch('http://127.0.0.1:' + PORT + '/json')).json()
        const url = pages.find(({type,url})=>type === 'page' && url.endsWith('/renderer/index.html'))?.webSocketDebuggerUrl
        if (url) {
          const socket = new WebSocket(url)
          await new Promise((resolve,reject)=>{ socket.onopen = resolve; socket.onerror = reject })
          const page = new Page(socket)
          await page.send('Runtime.enable')
          return page
        }
      } catch {}
      await wait(250)
    }
    throw Error('The app opened no window')
  }
  send(method,params={}) {
    const id = ++this.next
    this.socket.send(JSON.stringify({id,method,params}))
    return new Promise(resolve=>this.waiting.set(id,resolve))
  }
  async evaluate(expression) {
    const {result,exceptionDetails,error} = await this.send('Runtime.evaluate',{expression,returnByValue:true})
    if (error) throw Error(error.message)
    if (exceptionDetails) throw Error(exceptionDetails.exception?.description || exceptionDetails.text)
    return result.value
  }
}
// What a person can see: the text of the page and the buttons that have a label.
const VISIBLE = `(()=>{
  const seen = el=>el.checkVisibility() && el.innerText.trim()
  return {bridge:typeof window.nodeApp,heading:[...document.querySelectorAll('h1')].map(seen).filter(Boolean),
    buttons:[...document.querySelectorAll('button')].map(seen).filter(Boolean),
    unlabeled:[...document.querySelectorAll('nav button')].filter(el=>el.checkVisibility() && !el.innerText.trim()).length}
})()`

async function picture(page,name) {
  const {data} = await page.send('Page.captureScreenshot')
  fs.mkdirSync('dist/smoke',{recursive:true})
  fs.writeFileSync(path.join('dist/smoke',name + '.png'),Buffer.from(data,'base64'))
}
async function until(page,ready) {
  const end = Date.now() + 15000
  let seen
  do {
    await wait(250)
    // The page cannot answer while it loads again.
    seen = await page.evaluate(VISIBLE).catch(err=>({error:err.message,heading:[],buttons:[]}))
  } while (!ready(seen) && Date.now() < end)
  return seen
}
// Breaks the first load of the page, then presses Try again once it works.
async function recover(page,ready) {
  await page.send('Page.enable')
  const {identifier} = await page.send('Page.addScriptToEvaluateOnNewDocument',
    {source:"Element.prototype.replaceChildren = ()=>{ throw Error('smoke') }"})
  await page.send('Page.reload')
  const label = 'Try again / Reintentar'
  const seen = await until(page,({buttons})=>buttons.includes(label))
  await picture(page,'startup-problem')
  if (!seen.buttons.includes(label)) throw Error('A startup error left an empty window: ' + JSON.stringify(seen))
  await page.send('Page.removeScriptToEvaluateOnNewDocument',{identifier})
  await page.evaluate("document.getElementById('reload').click()")
  const after = await until(page,seen=>ready(seen) && !seen.buttons.includes(label))
  if (!ready(after)) throw Error('Try again did not bring the app back: ' + JSON.stringify(after))
}

// Electron's helper processes can outlive the main one and keep writing to the settings folder, so end them together.
function stop(app) {
  if (process.platform !== 'win32' && app.pid) try { return process.kill(-app.pid,'SIGKILL') } catch {}
  app.kill('SIGKILL')
}
async function check(file,name,files,ready,then) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(),'blasto-node-smoke-'))
  const settings = path.join(home,'settings')
  fs.mkdirSync(settings)
  for (const [target,value] of Object.entries(files)) fs.writeFileSync(path.join(home,target),JSON.stringify(value))
  const log = []
  const app = spawn(file,['--remote-debugging-port=' + PORT,'--user-data-dir=' + settings],
    {env:{...process.env,BLASTO_SHARED_ACCOUNTS_PATH:path.join(home,'shared-accounts.json')},stdio:['ignore','pipe','pipe'],
     detached:process.platform !== 'win32'})
  const gone = new Promise(resolve=>{ app.once('exit',resolve); app.once('error',err=>{ log.push(err.message); resolve() }) })
  for (const stream of [app.stdout,app.stderr]) stream.on('data',text=>log.push(String(text)))
  let page,seen
  try {
    page = await Promise.race([Page.open(),gone.then(()=>{ throw Error('The app closed while starting') })])
    seen = await until(page,ready)
    await picture(page,name)
    if (!ready(seen)) throw Error('The window has nothing to use')
    if (page.errors.length) throw Error('The page reported an error')
    await then?.(page,ready)
    console.log(name + ': ' + JSON.stringify(seen))
  } catch (err) {
    throw Error([name + ': ' + err.message,JSON.stringify(seen),...(page?.errors || []),log.join('')].join('\n'))
  } finally {
    page?.socket.close()
    stop(app)
    await gone
    fs.rmSync(home,{recursive:true,force:true,maxRetries:10,retryDelay:200})
  }
}

const profile = (role,extra)=>({role,node_id:'node-' + role,core:'',backend:'ollama',endpoint:'http://127.0.0.1:11434',
  workspace:'',providers:[],...extra})
// Settings and an account as version 1.0.0 saved them before it kept several connections. Nothing answers on port 9.
const core = 'http://127.0.0.1:9'
const older = {
  'settings/settings.json':{language:'es',theme:'light',role:'worker',installed:false,auto:false,sealed:{},
    profiles:{worker:profile('worker',{core,providers:['codex','Team CLI'],labels:['gpu'],max_concurrency:2}),model_server:profile('model_server',{core})}},
  'shared-accounts.json':{schemaVersion:1,activeAccountId:core + '|person@example.org',accounts:[{id:core + '|person@example.org',
    baseUrl:core,coreUrl:core,email:'person@example.org',displayName:'Person',tokens:{sessionCookie:'blasto_core=smoke'}}]}
}
async function checkProviderChoices(page) {
  await page.evaluate("document.querySelector('[data-view=setup]').click()")
  const saved = await page.evaluate(`[...document.querySelectorAll('#providerChoices input:checked')].map(input => input.value)`)
  if (!saved.includes('codex') || !saved.includes('Team CLI') || saved.length !== 2)
    throw Error('Missing saved provider choices: ' + JSON.stringify(saved))
  if (await page.evaluate("document.querySelectorAll('#providerChoices small').length") !== 4)
    throw Error('Every coding tool must show whether it is on this computer')
  const states = "[...document.querySelectorAll('#providerChoices small')].map(small => small.textContent).join()"
  const spanish = await page.evaluate(states)
  await page.evaluate(`document.getElementById('language').value = 'en';
    document.getElementById('language').dispatchEvent(new Event('change'))`)
  for (let tries = 0; await page.evaluate(states) === spanish; tries++) {
    if (tries === 50) throw Error('A language change must update the tool status')
    await new Promise(done=>setTimeout(done,100))
  }
  await page.evaluate(`document.querySelectorAll('#providerChoices input:checked').forEach(input => input.click());
    document.getElementById('next').click()`)
  if (!await page.evaluate("document.activeElement === document.querySelector('#providerChoices input')"))
    throw Error('An empty provider selection must focus the choices')
  await page.evaluate(`document.querySelector('#providerChoices input[value=claude]').click();
    document.getElementById('next').click()`)
  if (!await page.evaluate("!document.getElementById('address').hidden"))
    throw Error('Selecting a provider must allow the next setup step')
}
async function main(dist='dist') {
  const file = executable(dist)
  const usable = label=>({buttons,unlabeled,heading})=>!unlabeled && heading.length > 0 && buttons.includes(label)
  const failed = []
  for (const args of [
    ['first-run',{},usable('Sign in with Blasto Core'),recover],
    ['older-settings',older,usable('Panel'),checkProviderChoices]
  ]) await check(file,...args).catch(err=>failed.push(err.message))
  if (failed.length) throw Error(failed.join('\n\n'))
}
if (require.main === module) main(...process.argv.slice(2)).catch(err=>{
  console.error(err.message)
  process.exitCode = 1
})
