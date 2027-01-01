const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const {fork} = require('node:child_process')
const {setTimeout:wait} = require('node:timers/promises')
const {SharedAccounts} = require('../src/main/shared-accounts')
// The stand-in for the worker is a script that Windows cannot start. scripts/smoke-worker.js runs the real one there.
const jobs = process.platform !== 'win32'
const running = new Map()

async function until(check,message) {
  for (let i=0;i<150;i++) {
    const value = await check()
    if (value) return value
    await wait(100)
  }
  assert.fail(message)
}
// A Core that knows one person and remembers which nodes report to it.
async function core(t,email) {
  const seen = {nodes:new Map(),beats:0,refused:false}
  const server = http.createServer(async(req,res)=>{
    let body = ''
    for await (const chunk of req) body += chunk
    const data = body ? JSON.parse(body) : {}
    const send = (value,status=200)=>{ res.writeHead(status,{'Content-Type':'application/json'}); res.end(JSON.stringify(value)) }
    if (req.url === '/auth/login') return send({token:'account-' + email})
    if (req.url === '/api/auth/me') return send({user:{id:email,email}})
    if (req.url === '/api/nodes/tokens') return send({token:'node-token-' + email + '-' + seen.nodes.size})
    if (req.url === '/api/nodes/register') { seen.nodes.set(data.node_id,{...data,token:req.headers.authorization}); return send({}) }
    if (req.url.endsWith('/heartbeat')) {
      if (seen.refused) return send({},401)
      seen.beats++
      const node = seen.nodes.get(decodeURIComponent(req.url.split('/')[3]))
      return node?.token === req.headers.authorization ? send({ttl:3,lease_ids:[]}) : send({},403)
    }
    if (req.url === '/revoke') return send({})
    return send({},404)
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>{ server.closeAllConnections(); server.close() })
  return Object.assign(seen,{url:'http://127.0.0.1:' + server.address().port,email})
}
async function desktop(home,args=[],env={}) {
  const child = fork(path.join(__dirname,'fixtures/desktop.js'),[home,...args],{env:{...process.env,HOME:home,USERPROFILE:home,
    BLASTO_SHARED_ACCOUNTS_PATH:path.join(home,'accounts/shared-accounts.json'),PATH:path.join(home,'bin') + path.delimiter + process.env.PATH,...env}})
  running.get(home).push(child)
  const waiting = new Map()
  let last = 0
  await new Promise((resolve,reject)=>{
    child.once('exit',code=>reject(Error('exit ' + code)))
    child.on('message',message=>{
      if (message.ready) return resolve()
      waiting.get(message.id)?.(message)
      waiting.delete(message.id)
    })
  })
  const ask = (action,value)=>new Promise(resolve=>{ waiting.set(++last,resolve); child.send({id:last,action,value}) })
  const call = async(action,value)=>{
    for (;;) {
      const {result,error} = await ask(action,value)
      if (!error) return result
      // The app follows its own change to the accounts file for a moment.
      if (error !== 'busy') throw Error(error)
      await wait(50)
    }
  }
  const state = ()=>call('state')
  return {child,ask,call,state,
    signIn:({url,email})=>call('signInPassword',{core:url,username:email,password:'secret'}),
    exited:()=>new Promise(resolve=>child.once('exit',resolve))}
}
// Stands in for the worker. It writes down how it was started and when it was asked to stop.
// A shell script can lose the one signal that asks it to stop while it waits for another command, so this is not one.
function installWorker(home) {
  fs.mkdirSync(path.join(home,'bin'))
  fs.writeFileSync(path.join(home,'bin/blasto-node'),`#!${process.execPath}
const fs = require('node:fs')
const {BLASTO_NODE_TOKEN,CORE_PROVIDERS,BLASTO_LOCAL_MODE,OTHER_SECRET} = process.env
process.on('SIGINT',()=>{ fs.appendFileSync('events','stopped\\n'); process.exit() })
fs.writeFileSync('started',[BLASTO_NODE_TOKEN,CORE_PROVIDERS,BLASTO_LOCAL_MODE,OTHER_SECRET,process.argv.slice(2).join(' ')].join('|') + '\\n')
fs.writeFileSync('pid',process.pid + '\\n')
fs.appendFileSync('events','started\\n')
setInterval(()=>{},1000)
`,{mode:0o755})
}
function temp(t) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'several-')))
  running.set(home,[])
  t.after(async()=>{
    for (const child of running.get(home)) {
      if (child.exitCode !== null || child.signalCode) continue
      const exited = new Promise(resolve=>child.once('exit',resolve))
      child.kill('SIGKILL')
      await exited
    }
    fs.rmSync(home,{recursive:true,force:true,maxRetries:10,retryDelay:200})
  })
  return home
}
const read = (folder,name)=>{ try { return fs.readFileSync(path.join(folder,name),'utf8') } catch { return '' } }
const alive = pid=>{ try { process.kill(pid,0); return true } catch { return false } }
const row = (state,{url})=>state.connections.find(({place})=>url.endsWith(place))

// Connects one compute node in the way Setup does.
async function connect(app,place,extra={}) {
  await app.signIn(place)
  const {profile,folder,registered} = await app.state()
  assert.equal(registered,false)
  assert.equal(profile.workspace,'')
  await app.call('registerSession',{core:place.url,workspace:folder,providers:['claude','codex'],runJobs:true,...extra})
  await app.call('start')
  await until(async()=>(await app.state()).status === 'connected','the node connects')
  return folder
}

test('an update at login comes before the connections, and the next start brings them back',{skip:!jobs,timeout:90000},async t=>{
  const home = temp(t)
  installWorker(home)
  const a = await core(t,'ana@example.org')
  const connected = app=>until(async()=>(await app.state()).status === 'connected','the node connects')
  const quit = async app=>{
    const ended = app.exited()
    app.child.send({action:'quit'})
    await ended
  }
  let app = await desktop(home)
  await app.call('select','worker')
  await connect(app,a)
  await quit(app)

  const {beats} = a
  app = await desktop(home,['--background'],{TEST_VERSION:'1.0.0',TEST_UPDATE:'2.0.0'})
  await app.exited()
  assert.equal(a.beats,beats)
  // macOS opens the new version without arguments.
  app = await desktop(home,[],{TEST_VERSION:'2.0.0'})
  await connected(app)
  await quit(app)

  // An update that did not take is not tried again right away.
  const next = {TEST_VERSION:'2.0.0',TEST_UPDATE:'3.0.0'}
  app = await desktop(home,['--background'],next)
  await app.exited()
  app = await desktop(home,['--background'],next)
  await connected(app)
  assert.equal(a.nodes.size,1)
})

test('two Vibes run side by side, each with its own folder, token and worker',{skip:!jobs,timeout:90000},async t=>{
  const home = temp(t)
  installWorker(home)
  const [a,b] = [await core(t,'ana@example.org'),await core(t,'bo@example.org')]
  let app = await desktop(home,[],{OTHER_SECRET:'private'})
  await app.call('select','worker')
  const first = await connect(app,a)
  await app.call('addAccount')
  const second = await connect(app,b)
  assert.notEqual(first,second)
  assert.ok(first.startsWith(path.join(home,'Blasto') + path.sep))
  assert.equal(fs.statSync(second).mode & 0o777,0o700)

  await until(()=>read(first,'events') && read(second,'events'),'both workers start')
  const [one,two] = [first,second].map(folder=>read(folder,'started').trim().split('|'))
  assert.notEqual(one[0],two[0])
  for (const [run,place] of [[one,a],[two,b]]) {
    const [id,node] = [...place.nodes][0]
    assert.equal('Bearer ' + run[0],node.token)
    assert.deepEqual(run.slice(1),['claude,codex','true','',`worker --control-plane ${place.url} --node-id ${id} --execute`])
    assert.ok(!run[4].includes(run[0]))
  }
  const beats = [a.beats,b.beats]
  await until(()=>a.beats > beats[0] + 1 && b.beats > beats[1] + 1,'both keep reporting')
  let state = await app.state()
  assert.deepEqual(state.connections.map(({status,email})=>[status,email]),[['connected',b.email],['connected',a.email]])
  assert.doesNotMatch(JSON.stringify(state),/node-token|account-/)

  // Going back to the first one shows its settings and leaves both workers alone.
  await app.call('openConnection',row(state,a).key)
  state = await app.state()
  assert.equal(state.profile.workspace,first)
  assert.deepEqual([a.nodes.size,b.nodes.size],[1,1])
  assert.deepEqual([read(first,'events'),read(second,'events')],['started\n','started\n'])
  await assert.rejects(app.call('save',{core:a.url,workspace:path.join(second,'inside'),providers:['claude'],runJobs:true}),{message:'folderInUse'})

  // Pausing one asks only that worker to stop.
  await app.call('pauseConnection',row(state,b).key)
  await until(()=>read(second,'events') === 'started\nstopped\n','the paused worker stops')
  assert.equal(read(first,'events'),'started\n')
  assert.equal(row(await app.state(),b).status,'stopped')

  // Opening a closed window starts what stopped, but not the one that was paused meanwhile. An open window changes nothing.
  await app.ask('tray','Stop')
  await until(()=>read(first,'events') === 'started\nstopped\n','the tray stops the worker')
  await app.ask('reopen')
  await wait(500)
  assert.equal(row(await app.state(),a).status,'stopped')
  await app.ask('close')
  await app.ask('reopen')
  await until(()=>read(first,'events') === 'started\nstopped\nstarted\n','the worker returns with the window')
  assert.equal(row(await app.state(),b).status,'stopped')

  // Opening the app starts every connection, also the paused one.
  const ended = app.exited()
  app.child.send({action:'quit'})
  await ended
  await until(()=>read(first,'events') === 'started\nstopped\nstarted\nstopped\n','quitting stops the worker')
  app = await desktop(home)
  await until(()=>read(first,'events') === 'started\nstopped\nstarted\nstopped\nstarted\n','the worker returns when the app opens')
  await until(()=>read(second,'events') === 'started\nstopped\nstarted\n','the paused worker starts too')
  state = await app.state()
  assert.deepEqual([a,b].map(place=>[row(state,place).status,row(state,place).paused]),[['connected',false],['connected',false]])
  assert.deepEqual([a.nodes.size,b.nodes.size],[1,1])

  // Removing one keeps its folder and the other connection.
  await app.call('removeConnection',row(state,b).key)
  await until(()=>read(second,'events').endsWith('started\nstopped\n'),'the removed worker stops')
  state = await app.state()
  assert.equal(state.connections.length,1)
  assert.ok(fs.existsSync(path.join(second,'started')))
  assert.doesNotMatch(fs.readFileSync(path.join(home,'settings/settings.json'),'utf8'),/node-token|account-/)

  // A worker never outlives the app, also when the app cannot stop it.
  const pid = Number(read(first,'pid'))
  assert.ok(alive(pid))
  app.child.kill('SIGKILL')
  await until(()=>!alive(pid),'the worker ends with the app')
  assert.ok(read(first,'events').endsWith('started\nstopped\n'))
})

test('a worker that ended starts again, and a refused token stops it',{skip:!jobs,timeout:60000},async t=>{
  const home = temp(t)
  installWorker(home)
  const a = await core(t,'ana@example.org')
  const app = await desktop(home)
  await app.call('select','worker')
  const folder = await connect(app,a)
  await until(()=>read(folder,'events'),'the worker starts')
  process.kill(Number(read(folder,'pid')),'SIGKILL')
  await until(()=>read(folder,'events') === 'started\nstarted\n','a worker that ended starts again')
  a.refused = true
  await until(()=>read(folder,'events').endsWith('stopped\n'),'a refusal stops the worker')
  assert.equal((await app.state()).status,'error')
})

test('signing out ends only the connection of that person',{timeout:60000},async t=>{
  const home = temp(t)
  const [a,b] = [await core(t,'ana@example.org'),await core(t,'bo@example.org')]
  const app = await desktop(home)
  await app.call('select','worker')
  await connect(app,a,{runJobs:false})
  await app.call('addAccount')
  await connect(app,b,{runJobs:false})
  await app.call('signOutAccount')
  let state = await app.state()
  assert.deepEqual(state.connections.map(({email,active,status})=>[email,active,status]),[[a.email,true,'connected']])
  assert.equal(a.nodes.size,1)
  // Signing in to the connection that already runs keeps its registration.
  await app.signIn(a)
  assert.equal(a.nodes.size,1)
  await app.ask('tray','Stop')
  await until(async()=>(await app.state()).status === 'stopped','the tray stops it')
  await app.call('signOutAll')
  state = await app.state()
  assert.deepEqual([state.connections,state.login],[[],true])
})

test('a connection without an account can be opened beside a signed-in one',{timeout:60000},async t=>{
  const home = temp(t)
  const [a,b] = [await core(t,'ana@example.org'),await core(t,'bo@example.org')]
  const app = await desktop(home)
  await app.call('select','worker')
  const {folder} = await app.state()
  assert.equal(folder,'')
  const first = path.join(home,'first')
  await app.call('register',{kind:'node',token:'manual',profile:{core:a.url,workspace:first,providers:['claude']}})
  await app.call('start')
  const second = await connect(app,b,{runJobs:false})
  let state = await app.state()
  await app.call('openConnection',row(state,a).key)
  // Saving its settings and signing in again elsewhere must not hand it to the other account.
  await app.call('save',{core:a.url,workspace:first,providers:['codex']})
  new SharedAccounts(path.join(home,'accounts/shared-accounts.json')).activate((await app.state()).activeAccount.id)
  await wait(500)
  state = await app.state()
  assert.deepEqual([state.profile.workspace,state.profile.providers],[first,['codex']])
  assert.deepEqual(state.connections.map(({active,email})=>[active,email]),[[true,''],[false,b.email]])
  await app.call('openConnection',row(state,b).key)
  assert.equal((await app.state()).profile.workspace,second)
  await app.call('openConnection',row(await app.state(),a).key)
  await app.call('signOutAccount')
  state = await app.state()
  assert.deepEqual(state.connections.map(({active,place})=>[active,a.url.endsWith(place)]),[[true,true]])
  assert.equal(state.login,false)
})
test('a change in another Blasto app never adds a connection by itself',{timeout:60000},async t=>{
  const home = temp(t)
  const [a,b] = [await core(t,'ana@example.org'),await core(t,'bo@example.org')]
  const app = await desktop(home)
  await app.call('select','worker')
  await connect(app,a,{runJobs:false})
  const shared = new SharedAccounts(path.join(home,'accounts/shared-accounts.json'))
  const other = shared.upsert({baseUrl:b.url,email:b.email,tokens:{accessToken:'account-' + b.email}})
  let state = await until(async()=>{
    const now = await app.state()
    return now.activeAccount?.email === b.email && !now.registered && now
  },'the other account shows')
  assert.deepEqual(state.connections.map(({email,active,status})=>[email,active,status]),[[a.email,false,'connected']])
  assert.equal(b.nodes.size,0)
  // Signing the first person out there ends that connection here.
  shared.signOut(shared.data.accounts.find(({id})=>id !== other.id).id)
  state = await until(async()=>{
    const now = await app.state()
    return !now.connections.length && now
  },'the connection ends')
  assert.equal(state.activeAccount.email,b.email)
})

test('one connection runs compute, storage and AI independently and resumes them at login',{timeout:60000},async t=>{
  const home = temp(t)
  const a = await core(t,'ana@example.org')
  let app = await desktop(home)
  await app.call('select','worker')
  const workspace = await connect(app,a,{runJobs:false})
  await app.call('select','file_server')
  await assert.rejects(app.call('registerSession',{core:a.url,storage:path.join(workspace,'nested')}),{message:'folderInUse'})
  const listener = http.createServer()
  await new Promise(resolve=>listener.listen(0,'127.0.0.1',resolve))
  const filePort = listener.address().port
  await new Promise(resolve=>listener.close(resolve))
  await app.call('registerSession',{core:a.url,storage:path.join(home,'files'),filePort})
  await app.call('start')
  await app.call('select','model_server')
  await app.call('registerSession',{core:a.url,backend:'ollama',endpoint:a.url})
  await app.call('start')
  const statuses = async()=>Object.fromEntries(row(await app.state(),a).roles.map(r=>[r.role,r.status]))
  const allRunning = async()=>until(async()=>{
    const roles = await statuses()
    return ['worker','file_server','model_server'].every(role=>roles[role] === 'connected')
  },'all three roles connect')
  await allRunning()
  assert.equal(a.nodes.size,3)
  assert.equal(new Set([...a.nodes.values()].map(n=>n.token)).size,3)
  assert.doesNotMatch(JSON.stringify(await app.state()),/node-token|account-/)
  const files = [...a.nodes.values()].find(n=>n.role === 'file_server')
  const url = files.endpoint_url + '/objects'
  const headers = {Authorization:files.token}
  assert.equal((await fetch(url)).status,401)
  assert.equal((await fetch(url+'/folder/example',{method:'PUT',headers,body:'hello'})).status,204)
  assert.deepEqual(await (await fetch(url,{headers})).json(),['folder/example'])
  await app.call('stop')
  assert.deepEqual(await statuses(),{worker:'connected',file_server:'connected',model_server:'stopped'})
  const key = row(await app.state(),a).key
  await app.call('pauseConnection',key)
  assert.ok(Object.values(await statuses()).every(status=>status === 'stopped'))
  await app.call('startConnection',key)
  await allRunning()
  const ended = app.exited()
  app.child.send({action:'quit'})
  await ended
  app = await desktop(home,['--background'])
  await allRunning()
  assert.equal(await (await fetch(url+'/folder/example',{headers})).text(),'hello')
  await app.call('disconnect','')
  assert.deepEqual(await statuses(),{worker:'connected',file_server:'connected'})
  await app.call('signOutAccount')
  assert.deepEqual((await app.state()).connections,[])
})
