const fs = require('node:fs')
const path = require('node:path')
const {spawnSync} = require('node:child_process')
const check = require('./check-signing')
const prepare = require('./prepare-macos-signing')

function run(command, args) {
  const result = spawnSync(command, args, {stdio:'inherit'})
  if (result.error) throw result.error
  if (result.status) throw Error(command + ' failed with exit code ' + result.status)
}

function collect(dir, pattern) {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir).filter(name => pattern.test(name)).map(name => path.join(dir, name)).sort()
}

function notarize(env = process.env, dist = 'dist') {
  check('darwin', env)
  const mapped = prepare(env)
  const credentials = ['--key', mapped.APPLE_API_KEY, '--key-id', mapped.APPLE_API_KEY_ID, '--issuer', mapped.APPLE_API_ISSUER]
  const dmgs = collect(dist, /\.dmg$/)
  if (dmgs.length !== 2) throw Error('Expected arm64 and x64 disk images, found ' + dmgs.length)
  for (const dmg of dmgs) {
    run('codesign', ['--verify', '--strict', '--verbose=2', dmg])
    run('xcrun', ['notarytool', 'submit', dmg, ...credentials, '--wait', '--timeout', '30m'])
    run('xcrun', ['stapler', 'staple', dmg])
  }
  const apps = [
    ...collect(path.join(dist, 'mac'), /\.app$/),
    ...collect(path.join(dist, 'mac-arm64'), /\.app$/)
  ]
  if (apps.length !== 2) throw Error('Expected arm64 and x64 apps, found ' + apps.length)
  for (const app of apps) run('xcrun', ['stapler', 'staple', app])
}

if (require.main === module) {
  try { notarize() }
  catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}

module.exports = notarize
