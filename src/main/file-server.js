const http = require('node:http')
const fs = require('node:fs/promises')
const path = require('node:path')
const {createHash,createHmac,timingSafeEqual,randomUUID} = require('node:crypto')
const {normalizeUrl} = require('./core-client')

function storageAddress({filePort=9001,fileUrl=''}) {
  const port = Number(filePort)
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('invalid')
  const local = 'http://127.0.0.1:' + port
  const url = fileUrl ? normalizeUrl(fileUrl) : local
  if (url !== local && (!url.startsWith('https://') || new URL(url).pathname !== '/')) throw Error('url')
  return {filePort:port,fileUrl:url}
}
function equal(a,b) {
  const x = Buffer.from(a), y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x,y)
}
function authorized(req,query,key,token) {
  if (equal(req.headers.authorization || '','Bearer ' + token)) return true
  const exp = Number(query.get('exp'))
  if (!Number.isSafeInteger(exp) || exp < Date.now()/1000) return false
  const signature = createHmac('sha256',token).update([req.method,key,exp].join('\n')).digest('hex')
  return equal(query.get('sig') || '',signature)
}

// Keep keys out of filesystem paths, including on case-insensitive disks. Each object
// contains its key on the first line so listing needs no separately updated index.
const nameOf = key=>createHash('sha256').update(key).digest('hex')
async function readKey(file) {
  const handle = await fs.open(file,'r')
  try {
    const {buffer,bytesRead} = await handle.read(Buffer.alloc(1025))
    const end = buffer.subarray(0,bytesRead).indexOf(10)
    if (end < 1) throw Error('invalid')
    return buffer.toString('ascii',0,end)
  } finally { await handle.close() }
}
async function serve(dir,token,req,res) {
  const send = (code,body,mime='application/octet-stream')=>{
    res.writeHead(code,{'Content-Type':mime,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'})
    res.end(body)
  }
  const [route,query] = req.url.split('?')
  if (route !== '/objects' && !route.startsWith('/objects/')) return send(404)
  const key = decodeURIComponent(route.slice('/objects/'.length))
  if (!authorized(req,new URLSearchParams(query),key,token)) return send(401)
  if (!key) {
    if (req.method !== 'GET') return send(405)
    const keys = []
    for (const entry of await fs.readdir(dir,{withFileTypes:true})) {
      if (!entry.isFile() || !/^[a-f0-9]{64}$/.test(entry.name)) continue
      const item = await readKey(path.join(dir,entry.name))
      if (nameOf(item) === entry.name) keys.push(item)
    }
    return send(200,JSON.stringify(keys.sort()),'application/json')
  }
  if (key.length > 1024 || key.split('/').some(s=>!/^[-a-zA-Z0-9_.]+$/.test(s) || s === '.' || s === '..')) return send(400)
  const file = path.join(dir,nameOf(key))
  if (req.method === 'PUT') {
    const chunks = [Buffer.from(key+'\n')]
    let length = 0
    for await (const chunk of req) {
      length += chunk.length
      if (length > 16000000) return send(413)
      chunks.push(chunk)
    }
    const temp = path.join(dir,randomUUID())
    try {
      await fs.writeFile(temp,Buffer.concat(chunks),{flag:'wx',mode:0o600})
      await fs.rename(temp,file)
    } finally { await fs.rm(temp,{force:true}) }
    return send(204)
  }
  if (req.method === 'DELETE') {
    await fs.rm(file,{force:true})
    return send(204)
  }
  if (!['HEAD','GET'].includes(req.method)) return send(405)
  if (!(await fs.lstat(file)).isFile()) return send(404)
  if (req.method === 'HEAD') return send(200)
  const data = await fs.readFile(file)
  if (!data.subarray(0,key.length+1).equals(Buffer.from(key+'\n'))) return send(404)
  send(200,data.subarray(key.length+1))
}

function fileServer(profile,token) {
  const dir = path.join(profile.storage,'.blasto-objects',nameOf(profile.node_id))
  let server
  return {
    async start() {
      if (server?.listening) return
      const current = server = http.createServer((req,res)=>{
        serve(dir,token,req,res).catch(err=>{
          res.statusCode = err.code === 'ENOENT' ? 404 : 400
          res.end()
        })
      })
      await fs.mkdir(dir,{recursive:true,mode:0o700})
      if (server !== current) return
      await new Promise((resolve,reject)=>{
        current.once('error',reject)
        current.listen(storageAddress(profile).filePort,'127.0.0.1',resolve)
      })
    },
    stop() {
      server?.close()
      server?.closeAllConnections()
      server = null
    }
  }
}
module.exports = {fileServer,storageAddress}
