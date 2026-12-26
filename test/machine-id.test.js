const test = require('node:test')
const assert = require('node:assert/strict')
const {createHash} = require('node:crypto')
const {machineHash,hashMachine,parseMac,parseWindows,parseLinux,readUuid,osName} = require('../src/main/machine-id')

const macOut = `+-o J316sAP  <class IOPlatformExpertDevice, id 0x100000112, registered, matched, active, busy 0 (0 ms), retain 8>
    "IOPlatformUUID" = "A1B2C3D4-E5F6-7890-ABCD-EF1234567890"
    "IOPlatformSerialNumber" = "C02TEST"
`
const winOut = `
HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Cryptography
    MachineGuid    REG_SZ    12345678-1234-1234-1234-1234567890AB
`
const linuxId = '0123456789abcdef0123456789abcdef\n'

function digest(os, uuid) {
  return createHash('sha256').update('blasto-machine-v1:' + os + ':' + uuid.trim().toLowerCase()).digest('hex')
}

test('parses hardware IDs from macOS, Windows and Linux sources', () => {
  assert.equal(parseMac(macOut), 'A1B2C3D4-E5F6-7890-ABCD-EF1234567890')
  assert.equal(parseWindows(winOut), '12345678-1234-1234-1234-1234567890AB')
  assert.equal(parseLinux(linuxId), '0123456789abcdef0123456789abcdef')
  assert.equal(parseMac('no uuid here'), null)
  assert.equal(parseWindows('missing'), null)
  assert.equal(parseLinux('   \n'), null)
  assert.equal(osName('darwin'), 'macos')
  assert.equal(osName('win32'), 'windows')
  assert.equal(osName('linux'), 'linux')
})

test('hashes the normalized OS and UUID and never returns the raw ID', () => {
  assert.equal(hashMachine('macos', ' A1B2C3D4-E5F6-7890-ABCD-EF1234567890 '), digest('macos', 'A1B2C3D4-E5F6-7890-ABCD-EF1234567890'))
  assert.equal(hashMachine('windows', '12345678-1234-1234-1234-1234567890AB'), digest('windows', '12345678-1234-1234-1234-1234567890AB'))
  assert.equal(hashMachine('linux', linuxId), digest('linux', linuxId))
  assert.equal(hashMachine('linux', ''), null)
  assert.equal(hashMachine('linux', null), null)
  for (const hash of [
    hashMachine('macos', 'A1B2C3D4-E5F6-7890-ABCD-EF1234567890'),
    hashMachine('windows', '12345678-1234-1234-1234-1234567890AB'),
    hashMachine('linux', linuxId)
  ]) {
    assert.match(hash, /^[a-f0-9]{64}$/)
    assert.equal(hash.includes('a1b2c3d4'), false)
  }
})

test('reads each OS source and falls back when the ID is missing', async () => {
  assert.equal(await readUuid('darwin', {exec: async () => ({stdout: macOut})}), 'A1B2C3D4-E5F6-7890-ABCD-EF1234567890')
  assert.equal(await readUuid('win32', {exec: async (file, args) => {
    assert.equal(file, 'reg')
    assert.deepEqual(args, ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid', '/reg:64'])
    return {stdout: winOut}
  }}), '12345678-1234-1234-1234-1234567890AB')
  assert.equal(await readUuid('linux', {read: async file => {
    if (file === '/etc/machine-id') throw Error('missing')
    assert.equal(file, '/var/lib/dbus/machine-id')
    return linuxId
  }}), '0123456789abcdef0123456789abcdef')
  assert.equal(await readUuid('linux', {read: async file => {
    assert.equal(file, '/etc/machine-id')
    return linuxId
  }}), '0123456789abcdef0123456789abcdef')
  assert.equal(await machineHash('darwin', {exec: async () => ({stdout: macOut})}), digest('macos', 'A1B2C3D4-E5F6-7890-ABCD-EF1234567890'))
  assert.equal(await machineHash('win32', {exec: async () => ({stdout: winOut})}), digest('windows', '12345678-1234-1234-1234-1234567890AB'))
  assert.equal(await machineHash('linux', {read: async () => linuxId}), digest('linux', linuxId))
  assert.equal(await machineHash('darwin', {exec: async () => { throw Error('denied') }}), null)
  assert.equal(await machineHash('win32', {exec: async () => ({stdout: ''})}), null)
  assert.equal(await machineHash('linux', {read: async () => { throw Error('enoent') }}), null)
  assert.equal(await machineHash('freebsd'), null)
})
