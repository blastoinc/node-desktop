const {createHash} = require('node:crypto')
const {execFile} = require('node:child_process')
const {readFile} = require('node:fs/promises')
const {promisify} = require('node:util')

const run = promisify(execFile)
const OS = {darwin:'macos',win32:'windows',linux:'linux'}
const HASH = /^[a-f0-9]{64}$/

function osName(platform = process.platform) {
  return OS[platform] || null
}

function parseMac(stdout) {
  const match = String(stdout || '').match(/"IOPlatformUUID"\s*=\s*"([^"]+)"/)
  return match ? match[1] : null
}

function parseWindows(stdout) {
  const match = String(stdout || '').match(/MachineGuid\s+REG_SZ\s+(\S+)/i)
  return match ? match[1] : null
}

function parseLinux(text) {
  const id = String(text || '').trim()
  return id || null
}

function hashMachine(os, uuid) {
  if (!os || typeof uuid !== 'string') return null
  const normalized = uuid.trim().toLowerCase()
  if (!normalized) return null
  return createHash('sha256').update('blasto-machine-v1:' + os + ':' + normalized).digest('hex')
}

async function defaultExec(file, args) {
  return run(file, args, {timeout:4000, windowsHide:true, encoding:'utf8'})
}

async function readUuid(platform = process.platform, io = {}) {
  const exec = io.exec || defaultExec
  const read = io.read || readFile
  try {
    if (platform === 'darwin') {
      const {stdout} = await exec('ioreg', ['-rd1','-c','IOPlatformExpertDevice'])
      return parseMac(stdout)
    }
    if (platform === 'win32') {
      const {stdout} = await exec('reg', ['query','HKLM\\SOFTWARE\\Microsoft\\Cryptography','/v','MachineGuid','/reg:64'])
      return parseWindows(stdout)
    }
    if (platform === 'linux') {
      for (const file of ['/etc/machine-id','/var/lib/dbus/machine-id']) {
        try {
          const id = parseLinux(await read(file, 'utf8'))
          if (id) return id
        } catch {}
      }
    }
  } catch {}
  return null
}

async function machineHash(platform = process.platform, io) {
  try {
    const os = osName(platform)
    if (!os) return null
    const uuid = await readUuid(platform, io)
    const hash = hashMachine(os, uuid)
    return HASH.test(hash) ? hash : null
  } catch {
    return null
  }
}

module.exports = {machineHash,hashMachine,parseMac,parseWindows,parseLinux,readUuid,osName}
