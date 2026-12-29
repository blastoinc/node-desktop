const fs = require('node:fs/promises')
const {join} = require('node:path')
const {homedir,userInfo} = require('node:os')
const run = require('node:util').promisify(require('node:child_process').execFile)
const UNIT = 'blasto-node.service'
const systemctl = (...args) => run('systemctl',['--user',...args])
const xml = s => s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
function plist(exe,auto) {
  // Keep the GUI independent of launchd so unloading the login item leaves it running.
  const bundle = exe.match(/^(.+\.app)\/Contents\/MacOS\//)
  const args = bundle ? ['/usr/bin/open','-gn',bundle[1],'--args','--background'] : [exe,'--background']
  return `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Label</key><string>dev.blasto.node.agent</string>
<key>ProgramArguments</key><array>${args.map(arg=>'<string>'+xml(arg)+'</string>').join('')}</array>
<key>RunAtLoad</key><${auto ? 'true':'false'}/>
</dict></plist>`
}
function unit(exe) {
  const path = JSON.stringify(exe).replaceAll('%','%%').replaceAll('$',()=>'$$')
  return `[Unit]
Description=Blasto Node
After=graphical-session.target
[Service]
Type=simple
ExecStart=${path} --background
Restart=on-failure
[Install]
WantedBy=default.target
`
}
function task(exe,auto,user) {
  const id = xml(user)
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
<Triggers><LogonTrigger><Enabled>${auto}</Enabled><UserId>${id}</UserId></LogonTrigger></Triggers>
<Principals><Principal id="User"><UserId>${id}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
<Settings><DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries><ExecutionTimeLimit>PT0S</ExecutionTimeLimit></Settings>
<Actions Context="User"><Exec><Command>${xml(exe)}</Command><Arguments>--background</Arguments></Exec></Actions>
</Task>`
}

async function service(action,auto,exe=process.env.APPIMAGE || process.execPath) {
  const remove = action === 'uninstall'
  if (process.platform === 'win32') {
    const name = ['/TN','Blasto Node '+userInfo().username]
    if (remove) return run('schtasks',['/Delete',...name,'/F'])
    if (action !== 'install') {
      if (action !== 'start') await run('schtasks',['/End',...name])
      if (action !== 'stop') await run('schtasks',['/Run',...name])
      return
    }
    const file = join(homedir(),'.blasto-node-task.xml')
    const user = process.env.USERDOMAIN + '\\' + userInfo().username
    await fs.writeFile(file,'\ufeff'+task(exe,auto,user),{encoding:'utf16le',flag:'wx'})
    try { await run('schtasks',['/Create',...name,'/XML',file,'/F']) }
    finally { await fs.unlink(file) }
    return
  }
  if (process.platform === 'darwin') {
    const dir = join(homedir(),'Library/LaunchAgents')
    const file = join(dir,'dev.blasto.node.agent.plist')
    const ctl = op => run('launchctl',[op,file])
    if (['stop','restart','uninstall'].includes(action)) await ctl('unload')
    if (remove) return fs.rm(file,{force:true})
    if (action === 'install') {
      await fs.mkdir(dir,{recursive:true})
      await ctl('unload').catch(()=>{})
      await fs.writeFile(file,plist(exe,auto),{mode:0o600})
    }
    if (action !== 'stop') {
      await ctl('load')
      if (action !== 'install' && !auto) await run('launchctl',['start','dev.blasto.node.agent'])
    }
    return
  }
  const dir = join(homedir(),'.config/systemd/user')
  const file = join(dir,UNIT)
  if (action === 'install') {
    await fs.mkdir(dir,{recursive:true})
    await fs.writeFile(file,unit(exe),{mode:0o600})
    await systemctl('daemon-reload')
    await systemctl(auto?'enable':'disable',UNIT)
  } else if (remove) {
    await systemctl('disable',UNIT)
    await fs.rm(file,{force:true})
    await systemctl('daemon-reload')
  } else await systemctl(action,UNIT)
}
// systemd ends everything that its unit started together with the app, so an app from the login service cannot open its
// next version itself. Answers false when the app was started another way.
async function restartUnit(pid=process.pid,ctl=systemctl) {
  const {stdout} = await ctl('show','--property=MainPID','--value',UNIT)
  if (Number(stdout) !== pid) return false
  await ctl('restart','--no-block',UNIT)
  return true
}
module.exports = {plist,unit,task,service,restartUnit}
