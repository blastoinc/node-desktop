const os = require('node:os')
const {statfs} = require('node:fs/promises')
const exec = require('node:util').promisify(require('node:child_process').execFile)
const {version} = require('../../package.json')

function times() {
  return os.cpus().reduce(([idle,total],cpu) =>
    [idle+cpu.times.idle,total+Object.values(cpu.times).reduce((a,b)=>a+b,0)], [0,0])
}
let previous = times()
async function gpu() {
  if (process.platform === 'darwin' && process.arch === 'arm64') return os.cpus()[0]?.model || 'Apple Silicon'
  try {
    const {stdout} = await exec('nvidia-smi',['--query-gpu=name,utilization.gpu','--format=csv,noheader'],{timeout:2000,windowsHide:true})
    return stdout.trim()
  } catch { return null }
}
// os.freemem() on macOS leaves out inactive pages, which hold cache the system reclaims on demand.
// Core stops sending jobs at 95% memory use, so count those pages as available.
function reclaimable(text) {
  const size = Number(text.match(/page size of (\d+) bytes/)?.[1])
  const pages = ['free','inactive','speculative'].map(name => Number(text.match(new RegExp(`^Pages ${name}:\\s+(\\d+)`,'m'))?.[1]))
  const bytes = size * pages.reduce((a,b)=>a+b,0)
  return Number.isFinite(bytes) ? bytes : null
}
async function availableMemory(total) {
  if (process.platform !== 'darwin') return os.freemem()
  try {
    const {stdout} = await exec('/usr/bin/vm_stat',{timeout:2000,env:{LC_ALL:'C'}})
    return Math.min(total,reclaimable(stdout) ?? os.freemem())
  } catch { return os.freemem() }
}
async function collect(workspace) {
  const disk = await statfs(workspace || os.homedir())
  const free = disk.bavail * disk.bsize
  const total = disk.blocks * disk.bsize
  const [idle,sum] = times()
  const cpu = Math.round(100*(1-(idle-previous[0])/Math.max(1,sum-previous[1])))
  previous = [idle,sum]
  const mem = os.totalmem(), available = await availableMemory(mem)
  const telemetry = {disk_total_bytes:total,disk_free_bytes:free,disk_used_bytes:total-free,
    disk_free_pct:total ? 100*free/total : 0,mem_total_bytes:mem,mem_free_bytes:available,
    cpu_count:os.cpus().length,uptime_seconds:os.uptime(),load_avg:os.loadavg(),collected_at:new Date().toISOString()}
  return {telemetry,cpu_percent:cpu,cpu_cores:telemetry.cpu_count,memory_used_mb:Math.round((mem-available)/1048576),
    memory_total_mb:Math.round(mem/1048576),disk_free_gb:Math.round(free/1073741824),
    disk_free_pct:telemetry.disk_free_pct,ram_pressure_pct:100*(1-available/mem),
    gpu:await gpu(),active_jobs:0,models:[],active_requests:0,platform:process.platform,arch:process.arch,app_version:version}
}
module.exports = {collect,reclaimable}
