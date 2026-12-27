// Temporary: how often does each kind of program miss the one SIGINT that the supervisor sends?
const {spawn} = require('node:child_process')
const {SUPERVISOR} = require('../src/main/worker-process')
const kinds = {
  shell:['/bin/sh','-c',"trap 'echo stopped; exit 0' INT; echo started; while :; do sleep 0.1; done"],
  node:[process.execPath,'-e',"process.on('SIGINT',()=>{console.log('stopped');process.exit()});console.log('started');setInterval(()=>{},1000)"],
  python:['python3','-c',"import time\nprint('started',flush=True)\ntry:\n while True: time.sleep(0.1)\nexcept KeyboardInterrupt: print('stopped',flush=True)"]
}
const once = args=>new Promise(resolve=>{
  const p = spawn('/bin/sh',['-c',SUPERVISOR,'x',...args],{detached:true,stdio:['ignore','pipe','ignore','pipe']})
  let out = ''
  p.stdout.on('data',d=>{
    out += d
    if (String(d).includes('started')) setTimeout(()=>p.stdio[3].end(),Math.random() * 300)
  })
  p.on('exit',()=>{ try { process.kill(-p.pid,'SIGKILL') } catch {}; resolve(out.includes('stopped')) })
})
async function main() {
  for (const [name,args] of Object.entries(kinds)) {
    let missed = 0, total = 0
    const end = Date.now() + 45000
    await Promise.all(Array.from({length:12},async()=>{
      while (Date.now() < end) { total++; if (!await once(args)) missed++ }
    }))
    console.log(name + ': missed ' + missed + ' of ' + total)
  }
}
main()
