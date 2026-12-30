// Updates an installed app for real. It builds the packaged app twice, once with a higher version, offers the newer one
// at a local address and waits until the installed app runs it. This changes the build in dist and installs the app on
// this computer, so it runs only on a disposable GitHub Actions runner.
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const {createHash,createSign,generateKeyPairSync} = require('node:crypto')
const {execFileSync,spawn} = require('node:child_process')
const {setTimeout:wait} = require('node:timers/promises')
const {RELEASE_KEY} = require('../src/main/release-signature')
const {service} = require('../src/main/service-installer')
const {HEADERS} = require('../src/main/updater')
const {readAsar} = require('./verify-compiled')
const {version} = require('../package.json')
const newer = version.replace(/^\d/,'9')
const windows = process.platform === 'win32'
const unpacked = path.resolve('dist',windows ? 'win-unpacked' : 'linux-unpacked')
const sha256 = file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const say = text=>console.log(text)

const keys = ()=>{
  const {publicKey,privateKey} = generateKeyPairSync('rsa',{modulusLength:4096})
  return {publicKey:publicKey.export({type:'spki',format:'der'}).toString('base64'),privateKey}
}
// The same kind of signature that GnuPG writes for a release.
function sign(data,privateKey) {
  const head = Buffer.from([4,0,1,10,0,0])
  const value = createSign('sha512').update(data).update(head).update(Buffer.from([4,0xff,0,0,0,head.length])).sign(privateKey)
  const body = Buffer.concat([head,Buffer.from([0,0,0,0,value.length >> 5,value.length << 3 & 0xff]),value])
  const packet = Buffer.concat([Buffer.from([0x89,body.length >> 8,body.length & 0xff]),body])
  return `-----BEGIN PGP SIGNATURE-----\n\n${packet.toString('base64')}\n=AAAA\n-----END PGP SIGNATURE-----\n`
}

// Text of the same length keeps the archive valid.
function change(from,to) {
  const file = path.join(unpacked,'resources','app.asar')
  const text = fs.readFileSync(file,'latin1')
  const changed = text.replaceAll(from,to)
  if (changed === text || changed.length !== text.length) throw Error('Could not change the packaged app')
  fs.writeFileSync(file,changed,'latin1')
}
function build(dir,number,address) {
  const options = [windows ? '--win' : '--linux',windows ? 'nsis' : 'AppImage','--prepackaged',path.relative('.',unpacked),
    '--publish','never','-c.compression=store','-c.extraMetadata.version=' + number,'-c.publish.protocol=http',
    '-c.publish.host=' + address,'-c.directories.output=' + dir]
  execFileSync(windows ? 'npx.cmd' : 'npx',['--no-install','electron-builder',...options],{stdio:'inherit',shell:windows})
  return path.resolve(dir,`Blasto-Node-${number}-${windows ? 'x64.exe' : 'x86_64.AppImage'}`)
}
// Offers files like GitHub Releases does.
async function site() {
  const seen = {files:new Map(),asked:[],ids:new Set()}
  const server = http.createServer((req,res)=>{
    const name = req.url.split('?')[0]
    const body = seen.files.get(name)
    seen.asked.push(name)
    // The check of the signature sends no ID at all.
    seen.ids.add(req.headers['x-user-staging-id'] ?? HEADERS['x-user-staging-id'])
    res.writeHead(body ? 200 : 404,body ? {'Content-Length':body.length} : {})
    res.end(body)
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  return Object.assign(seen,{address:'127.0.0.1:' + server.address().port,close(){ server.closeAllConnections(); server.close() }})
}

// The main processes of the app, without its helpers, and the version each one runs.
function running() {
  if (windows) {
    const list = execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
      `Get-CimInstance Win32_Process -Filter "Name='Blasto Node.exe'" | ForEach-Object { "$($_.ProcessId)|$($_.ExecutablePath)|$($_.CommandLine)" }`],
    {encoding:'utf8'})
    return list.split(/\r?\n/).filter(line=>line && !line.includes('--type=')).flatMap(line=>{
      const [pid,exe] = line.split('|')
      return versionOf(pid,exe)
    })
  }
  return fs.readdirSync('/proc').filter(name=>/^\d+$/.test(name)).flatMap(pid=>{
    try {
      if (fs.readFileSync(`/proc/${pid}/cmdline`,'utf8').includes('--type=')) return []
      return versionOf(pid,fs.readlinkSync(`/proc/${pid}/exe`))
    } catch { return [] }
  })
}
function versionOf(pid,exe) {
  if (!['node-desktop','Blasto Node.exe'].includes(path.basename(exe))) return []
  // The installer replaces this file while the check runs.
  try { return [{pid:Number(pid),version:JSON.parse(readAsar(path.join(path.dirname(exe),'resources','app.asar')).get('package.json')()).version}] }
  catch { return [] }
}
async function until(what,ready,ms = 120000) {
  const end = Date.now() + ms
  for (;;) {
    const seen = await ready()
    if (seen) return seen
    if (Date.now() > end) throw Error('Timed out: ' + what + ' ' + JSON.stringify(running()))
    await wait(500)
  }
}
async function stop() {
  if (!windows) execFileSync('systemctl',['--user','stop','blasto-node.service'])
  for (const {pid} of running()) try { process.kill(pid,'SIGKILL') } catch {}
  await until('the app ends',()=>!running().length)
}

async function main() {
  if (process.env.GITHUB_ACTIONS !== 'true') throw Error('Run this only on a disposable GitHub Actions runner.')
  const work = fs.mkdtempSync(path.join(os.tmpdir(),'blasto-node-update-'))
  const feed = windows ? 'latest.yml' : 'latest-linux.yml'
  const right = keys(), wrong = keys()
  const web = await site()
  if (windows) fs.writeFileSync(path.join(unpacked,'resources','app-update.yml'),
    `provider: github\nowner: blastoinc\nrepo: node-desktop\nprotocol: http\nhost: ${web.address}\nupdaterCacheDirName: node-desktop-updater\n`)
  change(RELEASE_KEY,right.publicKey)
  const old = build('dist/update/old',version,web.address)
  change(new RegExp(`(?<="version": ?")${version.replaceAll('.','\\.')}(?=")`,'g'),newer)
  const next = build('dist/update/new',newer,web.address)

  const releases = '/blastoinc/node-desktop/releases', folder = `${releases}/download/v${newer}/`
  // electron-updater reads the list of releases, asks which one is the latest and then reads the feed in it.
  web.files.set(releases + '.atom',Buffer.from('<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom"><entry>' +
    `<link rel="alternate" type="text/html" href="http://${web.address}${releases}/tag/v${newer}"/><title>v${newer}</title><content>x</content></entry></feed>`))
  web.files.set('/api/v3/repos/blastoinc/node-desktop/releases/latest',Buffer.from(JSON.stringify({tag_name:'v' + newer})))
  web.files.set(folder + feed,fs.readFileSync(path.join(path.dirname(next),feed)))
  web.files.set(folder + path.basename(next),fs.readFileSync(next))
  const sums = Buffer.from(`${sha256(next)}  ${path.basename(next)}\n`)
  web.files.set(folder + 'SHA256SUMS',sums)

  if (!windows) execFileSync('systemctl',['--user','import-environment','DISPLAY','XAUTHORITY'])
  const app = path.join(work,windows ? 'app/Blasto Node.exe' : path.basename(old))
  const install = async()=>{
    if (windows) return execFileSync(old,['/S','/currentuser','/D=' + path.dirname(app)],{windowsVerbatimArguments:true})
    fs.copyFileSync(old,app)
    fs.chmodSync(app,0o755)
    await service('install',false,app)
  }
  const direct = ()=>{ spawn(app,['--background'],{detached:true,stdio:'ignore'}).unref() }
  const login = windows ? direct : ()=>service('start',false)
  const opened = async()=>(await until('the installed version opens',()=>running().find(one=>one.version === version))).pid

  try {
    await install()
    web.files.set(folder + 'SHA256SUMS.asc',Buffer.from(sign(sums,wrong.privateKey)))
    await login()
    const pid = await opened()
    await until('the app asks for the signature',()=>web.asked.includes(folder + 'SHA256SUMS.asc'))
    await wait(10000)
    const [same] = running()
    if (same?.pid !== pid || same.version !== version) throw Error('An update with a wrong signature changed the app: ' + JSON.stringify(same))
    if (!windows && sha256(app) !== sha256(old)) throw Error('An update with a wrong signature replaced the file')
    say('Refused an update with a wrong signature')
    await stop()

    web.files.set(folder + 'SHA256SUMS.asc',Buffer.from(sign(sums,right.privateKey)))
    for (const [name,start] of windows ? [['login',login]] : [['the login service',login],['another start',direct]]) {
      await install()
      await start()
      const before = await opened()
      const {pid} = await until('the newer version opens after ' + name,()=>running().find(one=>one.version === newer),240000)
      await wait(10000)
      const now = running()
      if (pid === before || now.length !== 1 || now[0].pid !== pid) throw Error('The newer version did not stay open: ' + JSON.stringify(now))
      if (!windows && sha256(app) !== sha256(next)) throw Error('The app has a new file name')
      const settings = path.join(windows ? process.env.APPDATA : path.join(os.homedir(),'.config'),'Blasto Node','settings.json')
      if (JSON.parse(fs.readFileSync(settings,'utf8')).update) throw Error('The newer version did not finish the update')
      say(`Updated ${version} to ${newer} after ${name}`)
      await stop()
    }
    if (web.ids.size !== 1 || !web.ids.has(HEADERS['x-user-staging-id'])) throw Error('A request identified this computer')
  } catch (err) {
    say('Requests: ' + web.asked.join(' '))
    if (!windows) try { execFileSync('journalctl',['--user','--unit','blasto-node.service','--lines','60','--no-pager'],{stdio:'inherit'}) } catch {}
    throw err
  } finally { web.close() }
}
module.exports = {sign}

if (require.main === module) main().then(()=>process.exit(),err=>{
  console.error(err)
  process.exit(1)
})
