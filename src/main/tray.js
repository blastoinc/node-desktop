const {Tray,Menu,nativeImage} = require('electron')
const {asset} = require('./paths')
let tray
module.exports = function update(t,status,open,command,check,quit) {
  if (!tray) {
    const icon = nativeImage.createFromPath(asset('tray-icon.png'))
    tray = new Tray(process.platform === 'darwin' ? icon.resize({width:18}) : icon)
    tray.on('click',()=>open('dashboard'))
  }
  const label = 'Blasto Node · '+t[status]
  tray.setToolTip(label)
  tray.setContextMenu(Menu.buildFromTemplate([
    {label,enabled:false},
    ...['start','stop','restart'].map(id=>({label:t[id],click:()=>command(id+'All').catch(()=>open('setup'))})),
    {type:'separator'},
    ...['dashboard','docs','help'].map(id=>({label:t[id],click:()=>open(id)})),
    {label:t.checkUpdates,click:()=>check()},
    {label:t.quit,click:quit}
  ]))
}
