const {createPublicKey,createVerify} = require('node:crypto')

// The public part of the key that signs every release, the same one as in blasto-release-key.asc. Installed apps accept
// no other key, so a version that knows a new key has to be released before that key signs anything.
const RELEASE_KEY = 'MIICIjANBgkqhkiG9w0BAQEFAAOCAg8AMIICCgKCAgEA24TVBWiv/WBpaMVNV0CFZOfIh7momp2lJAv9cG06dXZmv5DLXql5EVIwP0codap57V2eM6xqsEuyHwW1TydAXdNXU/iJxhhcij2xJpvktYSnj5z560fXwGf3HfIfgmxoYpFmR9J3To72bY1Tvl1vgZSi5ueMH+F8Ul1Sepbr97oMX5pK9ZC5Qnm9YJOVmG98hq+j222tReVVesUiqAt6SGAWj+tznUckgbZUNHwyNSQM9IsJ0QltkHdkOvcVhSdBlwo+GlyPLp6EyI4yOxGMJbdpKIrWA+PM4QuBDrJwcOa3UOAYuOGG9kbD/hxpvAUWiL1XR2pKftHhQMXkKTtHrHEKdIkhTZ4Rg/lLGwUFatPS01MEKtwKzCDiHnErA+M4aNZIdUsGJqPciM0GLHCtZGfWZLssPOfilKvBxcwtQKtR/J1tFSkQn43+m8IKTLOJMN/NeAcFGnEwNyhDcShO3R+exw0nAyrjYIjxqDKsXSunACEhp/Ve+c3f+nNj1MIFGoy9d82C/jQjCOsz+Rj/6ryRsCF3ISwOAUbr5GefDixGv4c1f8Xr6Js3gwxJiJjDoWwT7SGDZA+BCE80bI8FOlYVY0jOdpvTlMlVut7cTf2EPHu/AGYGVHt3sibZIg4xO3RPRIRQ7N0hYaXcLfsurDX/GcVioxE/KgoskG4UofkCAwEAAQ=='
const HASHES = {8:'sha256',10:'sha512'}

/** Tells whether the release key made this armored OpenPGP signature for these bytes. */
function signed(data,armored,key = RELEASE_KEY) {
  try {
    const packet = Buffer.from(armored.split(/\r?\n\r?\n/)[1].split(/\r?\n=/)[0],'base64')
    // GnuPG writes a detached RSA signature as one packet of version 4 with a length of two bytes.
    const body = packet.subarray(3,3 + packet.readUInt16BE(1))
    const [version,type,algorithm,hash] = body
    if (packet[0] !== 0x89 || version !== 4 || type !== 0 || algorithm !== 1 || !HASHES[hash]) return false
    const end = 6 + body.readUInt16BE(4)
    // After the part that is not signed come two check bytes and the length of the signature in bits.
    const value = body.subarray(end + 2 + body.readUInt16BE(end) + 4)
    const publicKey = createPublicKey({key:Buffer.from(key,'base64'),format:'der',type:'spki'})
    const size = publicKey.asymmetricKeyDetails.modulusLength / 8
    const trailer = Buffer.from([4,0xff,0,0,0,0])
    trailer.writeUInt32BE(end,2)
    return createVerify(HASHES[hash]).update(data).update(body.subarray(0,end)).update(trailer)
      .verify(publicKey,Buffer.concat([Buffer.alloc(size - value.length),value]))
  } catch { return false }
}
module.exports = {signed,RELEASE_KEY}
