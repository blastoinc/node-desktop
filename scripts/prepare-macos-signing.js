const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const check = require('./check-signing')

function prepare(env = process.env, dir = fs.mkdtempSync(path.join(os.tmpdir(),'macos-sign-'))) {
  check('darwin', env)
  fs.mkdirSync(dir,{recursive:true,mode:0o700})
  const key = path.join(dir,'AuthKey.p8')
  fs.writeFileSync(key, env.APPLE_API_KEY_P8.trim() + '\n', {mode:0o600})
  return {
    CSC_LINK: env.MACOS_CERTIFICATE_P12.trim(),
    CSC_KEY_PASSWORD: env.MACOS_CERTIFICATE_PASSWORD,
    APPLE_API_KEY: key,
    APPLE_API_KEY_ID: env.APPLE_API_KEY_ID.trim(),
    APPLE_API_ISSUER: env.APPLE_API_ISSUER_ID.trim(),
    APPLE_TEAM_ID: env.APPLE_TEAM_ID.trim()
  }
}

if (require.main === module) {
  try { prepare() }
  catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}

module.exports = prepare
