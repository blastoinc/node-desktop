const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {overlaps,folderOf,folderTaken,defaultFolder,overall} = require('../src/main/connections')
const {workerEnv,workerArgs,workerPath} = require('../src/main/worker-process')
const {findWorker,installedTools} = require('../src/main/worker-command')
const {ownsConnection,sameCore} = require('../src/main/account-flow')
function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'connections-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  return dir
}
test('connections never share a folder or use one inside another',t=>{
  const dir = temp(t)
  const [one,two] = ['one','two'].map(name=>path.join(dir,name))
  fs.mkdirSync(one)
  assert.equal(overlaps(one,two),false)
  assert.equal(overlaps(one,one + '-2'),false)
  assert.equal(overlaps(one,path.join(dir,'..one')),false)
  assert.equal(overlaps(one,path.join(one,'deep','new')),true)
  assert.equal(overlaps(path.join(one,'deep'),one),true)
  assert.equal(overlaps(one,path.join(two,'..','one')),true)
  assert.equal(overlaps(one,''),false)
  if (process.platform !== 'linux') assert.equal(overlaps(one,one.toUpperCase()),true)
  if (process.platform === 'win32') return
  // A link to the folder is the same folder, also for a part that does not exist yet.
  fs.symlinkSync(one,path.join(dir,'link'))
  assert.equal(overlaps(one,path.join(dir,'link','new')),true)
})
test('each new connection gets a folder named after its Core',t=>{
  const home = temp(t)
  const folder = defaultFolder(home,'https://core.example.org:8443/team',[])
  assert.equal(folder,path.join(home,'Blasto','core.example.org-8443-team'))
  const taken = [{role:'worker',workspace:folder},{role:'file_server',storage:folder + '-2'},{role:'model_server'}]
  assert.equal(defaultFolder(home,'https://core.example.org:8443/team',taken),folder + '-3')
  assert.equal(defaultFolder(home,'',taken),'')
  // A connection that already uses the home folder leaves nothing to suggest.
  for (const workspace of [home,path.join(home,'Blasto')])
    assert.equal(defaultFolder(home,'https://core.example.org',[{role:'worker',workspace}]),'')
  assert.deepEqual(taken.map(folderOf),[folder,folder + '-2',''])
  assert.equal(folderTaken('',taken),false)
})
test('the tray names what needs attention first',()=>{
  assert.equal(overall([]),'stopped')
  assert.equal(overall(['stopped','connected']),'connected')
  assert.equal(overall(['connected','starting','error']),'error')
  assert.equal(overall(['error','billingLocked']),'billingLocked')
})
test('a connection without an owner goes with an account of the same Core only',()=>{
  const account = {id:'x',coreUrl:'https://Core.example.org/',email:'ana@example.org'}
  assert.equal(sameCore('https://core.example.org',account),true)
  assert.equal(ownsConnection('','https://core.example.org',account),true)
  assert.equal(ownsConnection('','http://localhost:8765',account),false)
  assert.equal(ownsConnection('','',{id:'y'}),false)
  assert.equal(ownsConnection('https://core.example.org|bo@example.org','https://core.example.org',account),false)
  assert.equal(ownsConnection('https://core.example.org|Ana@example.org','https://core.example.org',account),true)
})
test('the worker gets its token through the environment and nothing it does not need',()=>{
  const p = {core:'https://core.example.org',node_id:'node-1',providers:['claude','codex']}
  const env = workerEnv(p,'secret',{PATH:'/usr/bin:relative',HOME:'/home/ana',OPENAI_API_KEY:'key',HTTPS_PROXY:'http://proxy',AWS_SECRET_ACCESS_KEY:'private',ELECTRON_RUN_AS_NODE:'1'},'/home/ana')
  assert.equal(env.BLASTO_NODE_TOKEN,'secret')
  assert.equal(env.CORE_PROVIDERS,'claude,codex')
  assert.equal(env.OPENAI_API_KEY,'key')
  assert.equal(env.HTTPS_PROXY,'http://proxy')
  assert.ok(!('AWS_SECRET_ACCESS_KEY' in env) && !('ELECTRON_RUN_AS_NODE' in env) && !('BLASTO_LOCAL_MODE' in env))
  assert.equal(workerEnv({...p,core:'http://localhost:8765'},'secret',{}).BLASTO_LOCAL_MODE,'true')
  assert.deepEqual(workerArgs(p),['worker','--control-plane','https://core.example.org','--node-id','node-1','--execute'])
})
test('the worker on Windows finds coding tools and the system',{skip:process.platform !== 'win32'},t=>{
  const home = temp(t)
  const env = workerEnv({core:'https://core.example.org',node_id:'node-1'},'secret',
    {Path:'C:\\Windows\\System32;relative',APPDATA:path.join(home,'Roaming'),ProgramFiles:'D:\\Programs',SystemDrive:'C:',ComSpec:'cmd.exe',OTHER:'private'},home)
  assert.deepEqual(env.PATH.split(';'),['C:\\Windows\\System32',path.join(home,'.local\\bin'),path.join(home,'.bun\\bin'),
    path.join(home,'Roaming\\npm'),'D:\\Programs\\nodejs','D:\\Programs\\Git\\cmd'])
  assert.ok(!('Path' in env) && !('OTHER' in env))
  assert.equal(env.SystemDrive + env.ComSpec,'C:cmd.exe')
})
test('the worker is found in the usual folders of an app opened from the desktop',{skip:process.platform === 'win32'},t=>{
  const home = temp(t)
  const bin = path.join(home,'.local/bin')
  const search = workerPath({PATH:'/usr/bin:relative'},home)
  assert.equal(search.split(':')[0],'/usr/bin')
  assert.ok(search.split(':').includes(bin) && !search.includes('relative'))
  fs.mkdirSync(bin,{recursive:true})
  // The compiler has this name. It is not a worker.
  fs.writeFileSync(path.join(bin,'blasto'),'',{mode:0o755})
  assert.equal(findWorker(bin),undefined)
  fs.writeFileSync(path.join(bin,'blasto-node'),'',{mode:0o644})
  assert.equal(findWorker(bin),undefined)
  fs.chmodSync(path.join(bin,'blasto-node'),0o755)
  assert.equal(findWorker(bin),path.join(bin,'blasto-node'))
  assert.equal(findWorker(path.join(home,'none')),undefined)
})
test('a coding tool counts as found where a job would find it',t=>{
  const home = temp(t)
  const bin = path.join(home,'.local/bin')
  fs.mkdirSync(bin,{recursive:true})
  const end = process.platform === 'win32' ? '.cmd' : ''
  fs.writeFileSync(path.join(bin,'claude' + end),'',{mode:0o755})
  fs.writeFileSync(path.join(bin,'gemini' + end),'',{mode:0o755})
  assert.deepEqual(installedTools([path.join(home,'none'),bin].join(path.delimiter)),{codex:false,claude:true,grok:false,gemini_cli:true})
})
test('the Codex command inside the desktop app counts on macOS',{skip:process.platform !== 'darwin'},t=>{
  const home = temp(t)
  const bin = path.join(home,'Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS')
  fs.mkdirSync(bin,{recursive:true})
  fs.writeFileSync(path.join(bin,'codex'),'',{mode:0o755})
  const search = workerPath({PATH:'/usr/bin'},home)
  assert.ok(search.split(':').includes(bin))
  assert.equal(installedTools(search).codex,true)
  // A codex command of the person comes first.
  assert.ok(search.split(':').indexOf(path.join(home,'.local/bin')) < search.split(':').indexOf(bin))
})
