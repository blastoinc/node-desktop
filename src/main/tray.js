const {Tray,Menu,nativeImage} = require('electron')
const path = require('node:path')
let tray
module.exports = function update(t,status,open,command,quit) {
  if (!tray) {
    const icon = nativeImage.createFromPath(path.join(__dirname,'../../assets/tray-icon.png'))
    tray = new Tray(process.platform === 'darwin' ? icon.resize({width:18}) : icon)
    tray.on('click',()=>open('dashboard'))
  }
  const label = 'Blasto Node · '+t[status]
  tray.setToolTip(label)
  tray.setContextMenu(Menu.buildFromTemplate([
    {label,enabled:false},
    ...['start','stop','restart'].map(id=>({label:t[id],click:()=>command(id).catch(()=>open('setup'))})),
    {type:'separator'},
    ...['dashboard','docs','help'].map(id=>({label:t[id],click:()=>open(id)})),
    {label:t.quit,click:quit}
  ]))
}
