// Runs the main process with a stand-in for Electron, so a test can press its buttons through IPC.
const fs = require('node:fs')
const Module = require('node:module')
const {EventEmitter} = require('node:events')
const path = require('node:path')
const {pathToFileURL} = require('node:url')
const paths = require('../../src/main/paths')
const home = process.argv[2]
// Electron creates this folder before the app reads it.
fs.mkdirSync(path.join(home,'settings'),{recursive:true})
// With an update waiting, the app has to believe that it is an installed one on macOS.
const {TEST_UPDATE:version,TEST_VERSION = '0.0.0'} = process.env
if (version) Object.defineProperty(process,'platform',{value:'darwin'})
const app = Object.assign(new EventEmitter(),{
  isPackaged:!!version,requestSingleInstanceLock:()=>true,getLocale:()=>'en',getVersion:()=>TEST_VERSION,
  getPath:name=>name === 'home' ? home : path.join(home,'settings'),
  setAsDefaultProtocolClient() {},whenReady:async()=>{},quit() { app.emit('before-quit'); process.exit() }
})
let handler,trayMenu,page,win
class BrowserWindow extends EventEmitter {
  constructor() {
    super()
    win = this
    page = {url:pathToFileURL(paths.page).href}
    this.webContents = Object.assign(new EventEmitter(),{mainFrame:page,send() {},setWindowOpenHandler() {},
      session:{setPermissionRequestHandler() {}}})
  }
  async loadURL() { this.emit('ready-to-show'); process.send({ready:true}) }
  isDestroyed() { return false }
  isMinimized() { return false }
  setBackgroundColor() {}
  isVisible() { return !!this.visible }
  show() { this.visible = true }
  focus() {}
  hide() { this.visible = false }
}
const autoUpdater = new EventEmitter()
const updater = Object.assign(new EventEmitter(),{
  async checkForUpdates() {
    setTimeout(()=>autoUpdater.emit('update-downloaded'),50)
    return {updateInfo:{version},downloadPromise:Promise.resolve([])}
  },
  quitAndInstall() { autoUpdater.emit('before-quit-for-update'); app.quit() }
})
const electron = {app,autoUpdater,BrowserWindow,
  ipcMain:{handle:(_name,run)=>{ handler = run }},dialog:{},shell:{openExternal:async()=>{}},
  nativeTheme:new EventEmitter(),
  safeStorage:{isEncryptionAvailable:()=>process.env.TEST_KEYCHAIN !== 'false',
    encryptString:text=>Buffer.from(text).map(byte=>byte ^ 1),decryptString:bytes=>Buffer.from(bytes).map(byte=>byte ^ 1).toString()},
  Tray:class { on() {} setToolTip(text) { this.text = text } setContextMenu(menu) { trayMenu = menu } },
  Menu:{setApplicationMenu() {},buildFromTemplate:items=>items},
  nativeImage:{createFromPath:()=>({resize:()=>({})})}
}
const load = Module._load
Module._load = function(name,...rest) {
  return name === 'electron' ? electron : name === 'electron-updater' ? {MacUpdater:function() { return updater }} : load.call(this,name,...rest)
}
process.on('message',async({id,action,value})=>{
  if (action === 'quit') return app.quit()
  if (action === 'close' || action === 'reopen') {
    if (action === 'close') win.emit('close',{preventDefault() {}})
    else app.emit('second-instance',{},[])
    return process.send({id})
  }
  if (action === 'tray') {
    trayMenu.find(({label})=>label === value).click()
    return process.send({id})
  }
  process.send({id,...await handler({senderFrame:page},action,value)})
})
process.on('disconnect',()=>process.exit())
require('../../src/main/index')
