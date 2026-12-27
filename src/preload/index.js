const {contextBridge,ipcRenderer} = require('electron')
const preference = (process.argv.find(value=>value.startsWith('--blasto-theme-preference=')) || '').split('=')[1]
const theme = preference === 'light' || preference === 'dark' ? preference : 'system'
// The page has no elements yet, so theme.js applies the saved preference. An error here would leave the window blank.
try { localStorage.setItem('blasto.theme_preference', theme) } catch (err) {}
contextBridge.exposeInMainWorld('nodeApp',{
  call:(action,value)=>ipcRenderer.invoke('node:command',action,value),
  subscribe:fn=>ipcRenderer.on('node:event',(_,data)=>fn(data))
})
