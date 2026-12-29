const test = require('node:test')
const assert = require('node:assert/strict')
const {plist,unit,task,restartUnit} = require('../src/main/service-installer')
test('launch agent uses argument array and encoded path',()=>{
  const text = plist('/A & B/Blasto Node',true)
  assert.match(text,/dev\.blasto\.node\.agent/)
  assert.match(text,/A &amp; B/)
  assert.match(text,/RunAtLoad<\/key><true\/>/)
  assert.match(plist('/app',false),/<false\/>/)
})
test('user unit quotes paths and escapes specifiers',()=>{
  const text = unit('/100%/Blasto Node')
  assert.ok(text.includes('ExecStart="/100%%/Blasto Node" --background'))
  assert.match(text,/WantedBy=default.target/)
  assert.doesNotMatch(text,/User=root/)
})
test('task runs interactively at least privilege and supports disabled triggers',()=>{
  const text = task('C:\\A & B.exe',true,'Sam')
  for (const fragment of ['InteractiveToken','LeastPrivilege','<LogonTrigger>','A &amp; B.exe','--background','<UserId>Sam</UserId>']) assert.ok(text.includes(fragment))
  assert.match(task('x',false,'user'),/<Enabled>false<\/Enabled>/)
})
test('only the app that systemd started asks systemd for its restart',async()=>{
  const asked = []
  const ctl = pid=>async(...args)=>{ asked.push(args.join(' ')); return {stdout:pid + '\n'} }
  assert.equal(await restartUnit(42,ctl(0)),false)
  assert.equal(await restartUnit(42,ctl(41)),false)
  assert.equal(asked.some(text=>text.startsWith('restart')),false)
  assert.equal(await restartUnit(42,ctl(42)),true)
  assert.equal(asked.at(-1),'restart --no-block blasto-node.service')
})
