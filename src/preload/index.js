const {contextBridge,ipcRenderer} = require('electron')
contextBridge.exposeInMainWorld('nodeApp',{
  call:(action,value)=>ipcRenderer.invoke('node:command',action,value),
  subscribe:fn=>ipcRenderer.on('node:event',(_,data)=>fn(data))
})
