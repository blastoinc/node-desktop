const {spawnSync} = require('node:child_process')
const check = require('./check-signing')
const prepare = require('./prepare-macos-signing')

function run(command, args, env) {
  const result = spawnSync(command, args, {stdio:'inherit', env, shell: process.platform === 'win32'})
  if (result.error) throw result.error
  if (result.status) process.exit(result.status)
}

const env = {...process.env}
check(process.platform, env)
if (process.platform === 'darwin') Object.assign(env, prepare(env))
run(process.execPath, ['scripts/bundle-app.js'], env)
run(process.execPath, ['scripts/bundle-worker.js'], env)
run(process.platform === 'win32' ? 'npx.cmd' : 'npx',
  ['--no-install','electron-builder','--config','electron-builder.signed.yml','--publish','never'], env)
if (process.platform === 'darwin') run(process.execPath, ['scripts/notarize-macos.js'], env)
