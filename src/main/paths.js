const path = require('node:path')

// Source runs from src/main. The bundle runs from dist-app, which keeps renderer and preload beside main.js.
const base = path.basename(__dirname) === 'main' ? path.join(__dirname,'..') : __dirname
module.exports = {
  page:path.join(base,'renderer/index.html'),
  preload:path.join(base,'preload/index.js'),
  asset:name=>path.join(base,'../assets',name),
  // Installed apps keep the job worker beside the archive.
  workerPython:(resources = process.resourcesPath)=>resources &&
    path.join(resources,process.platform === 'win32' ? 'worker/python.exe' : 'worker/bin/python3.13')
}
