const guid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const present = /\S/
const required = {
  darwin: {
    MACOS_CERTIFICATE_P12: present,
    MACOS_CERTIFICATE_PASSWORD: present,
    APPLE_API_KEY_P8: /BEGIN PRIVATE KEY/,
    APPLE_API_KEY_ID: /^[A-Z0-9]{10}$/,
    APPLE_API_ISSUER_ID: guid,
    APPLE_TEAM_ID: /^[A-Z0-9]{10}$/
  },
  linux: {
    LINUX_GPG_PRIVATE_KEY: /BEGIN PGP PRIVATE KEY BLOCK/,
    LINUX_GPG_PASSPHRASE: present,
    LINUX_GPG_FINGERPRINT: /^([0-9a-f]{40}|[0-9a-f]{64})$/i
  },
  win32: {
    AZURE_SIGNING_ENDPOINT: /^https:\/\/[a-z0-9-]+\.codesigning\.azure\.net\/?$/,
    AZURE_SIGNING_ACCOUNT: present,
    AZURE_CERTIFICATE_PROFILE: present,
    AZURE_CLIENT_ID: guid,
    AZURE_TENANT_ID: guid,
    AZURE_SUBSCRIPTION_ID: guid
  }
}

function check(platform = process.platform, env = process.env) {
  const rules = required[platform]
  if (!rules) throw Error('Signing is not supported on ' + platform)
  const names = Object.keys(rules)
  const missing = names.filter(name => !present.test(env[name] || ''))
  const invalid = names.filter(name => !missing.includes(name) && !rules[name].test(env[name].trim()))
  const problems = []
  if (missing.length) problems.push('Missing: ' + missing.join(', ') + '.')
  if (invalid.length) problems.push('Invalid format: ' + invalid.join(', ') + '.')
  if (problems.length) throw Error('Signing is on, but its settings are incomplete. ' + problems.join(' ') + ' See docs/CODE_SIGNING.md.')
}

if (require.main === module) {
  try { check() }
  catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
module.exports = check
