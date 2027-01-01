const {Menu} = require('electron')
function menu(t,open,check) {
  const link = (id,accelerator) => ({label:t[id],accelerator,click:()=>open(id)})
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {label:'Blasto Node',submenu:[link('dashboard'),link('settings'),{label:t.checkUpdates,click:()=>check()},{role:'quit',label:t.quit}]},
    {label:t.edit,submenu:['undo','redo','cut','copy','paste','selectAll'].map(role=>({role,label:t[role]}))},
    {label:t.help,submenu:[link('docs','CmdOrCtrl+/'),link('help','CmdOrCtrl+Shift+H')]}
  ]))
}
module.exports = menu
