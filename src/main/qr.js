// Byte-mode QR encoder for the Blasto login payloads. Versions 1-10, ECC M.
const EXP = new Uint8Array(512)
const LOG = new Uint8Array(256)
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = x
  LOG[x] = i
  x <<= 1
  if (x & 0x100) x ^= 0x11d
}
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]

const ECC = [null,
  {ec:10,g1:1,d1:16,g2:0,d2:0},
  {ec:16,g1:1,d1:28,g2:0,d2:0},
  {ec:26,g1:1,d1:44,g2:0,d2:0},
  {ec:18,g1:2,d1:32,g2:0,d2:0},
  {ec:24,g1:2,d1:43,g2:0,d2:0},
  {ec:16,g1:4,d1:27,g2:0,d2:0},
  {ec:18,g1:4,d1:31,g2:0,d2:0},
  {ec:22,g1:2,d1:38,g2:2,d2:39},
  {ec:22,g1:3,d1:36,g2:2,d2:37},
  {ec:26,g1:4,d1:43,g2:1,d2:44}
]
const ALIGN = [null,[], [6,18],[6,22],[6,26],[6,30],[6,34],[6,22,38],[6,24,42],[6,26,46],[6,28,50]]

function mul(a,b) { return a && b ? EXP[LOG[a] + LOG[b]] : 0 }
function generator(degree) {
  let poly = [1]
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0)
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j]
      next[j + 1] ^= mul(poly[j], EXP[i])
    }
    poly = next
  }
  return poly
}
function remainder(data, degree) {
  const gen = generator(degree)
  const out = data.concat(new Array(degree).fill(0))
  for (let i = 0; i < data.length; i++) {
    const factor = out[i]
    if (!factor) continue
    for (let j = 0; j < gen.length; j++) out[i + j] ^= mul(gen[j], factor)
  }
  return out.slice(data.length)
}
function capacity(version) {
  const spec = ECC[version]
  return spec.g1 * spec.d1 + spec.g2 * spec.d2
}
function chooseVersion(length) {
  for (let version = 1; version <= 10; version++) {
    const bits = 4 + (version < 10 ? 8 : 16) + length * 8
    if (Math.ceil(bits / 8) <= capacity(version)) return version
  }
  throw Error('qr')
}
function bitsToBytes(bits) {
  const bytes = []
  for (let i = 0; i < bits.length; i += 8) {
    let value = 0
    for (let j = 0; j < 8; j++) value = (value << 1) | (bits[i + j] || 0)
    bytes.push(value)
  }
  return bytes
}
function encodeData(text, version) {
  const bytes = Buffer.from(String(text), 'utf8')
  const bits = []
  const push = (value, width) => { for (let i = width - 1; i >= 0; i--) bits.push((value >> i) & 1) }
  push(0b0100, 4)
  push(bytes.length, version < 10 ? 8 : 16)
  for (const byte of bytes) push(byte, 8)
  const total = capacity(version) * 8
  for (let i = 0; i < 4 && bits.length < total; i++) bits.push(0)
  while (bits.length % 8) bits.push(0)
  const data = bitsToBytes(bits)
  const pads = [0xec, 0x11]
  for (let i = 0; data.length < capacity(version); i++) data.push(pads[i % 2])
  return data
}
function interleave(data, version) {
  const spec = ECC[version]
  const blocks = []
  let offset = 0
  for (let i = 0; i < spec.g1; i++) {
    const block = data.slice(offset, offset + spec.d1)
    offset += spec.d1
    blocks.push({data:block, ecc:remainder(block, spec.ec)})
  }
  for (let i = 0; i < spec.g2; i++) {
    const block = data.slice(offset, offset + spec.d2)
    offset += spec.d2
    blocks.push({data:block, ecc:remainder(block, spec.ec)})
  }
  const out = []
  const maxData = Math.max(...blocks.map(block => block.data.length))
  for (let i = 0; i < maxData; i++) for (const block of blocks) if (i < block.data.length) out.push(block.data[i])
  for (let i = 0; i < spec.ec; i++) for (const block of blocks) out.push(block.ecc[i])
  return out
}
function sizeOf(version) { return 21 + (version - 1) * 4 }
function blank(size) { return Array.from({length:size}, () => Array(size).fill(null)) }
function reserved(size) { return Array.from({length:size}, () => Array(size).fill(false)) }
function setFinder(modules, reservedMap, row, col) {
  for (let r = -1; r <= 7; r++) for (let c = -1; c <= 7; c++) {
    const rr = row + r, cc = col + c
    if (rr < 0 || cc < 0 || rr >= modules.length || cc >= modules.length) continue
    const dark = r >= 0 && r <= 6 && c >= 0 && c <= 6 && (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4))
    modules[rr][cc] = dark
    reservedMap[rr][cc] = true
  }
}
function setAlign(modules, reservedMap, row, col) {
  for (let r = -2; r <= 2; r++) for (let c = -2; c <= 2; c++) {
    modules[row + r][col + c] = Math.max(Math.abs(r), Math.abs(c)) !== 1
    reservedMap[row + r][col + c] = true
  }
}
function placeFunction(modules, reservedMap, version) {
  const size = modules.length
  setFinder(modules, reservedMap, 0, 0)
  setFinder(modules, reservedMap, 0, size - 7)
  setFinder(modules, reservedMap, size - 7, 0)
  for (let i = 8; i < size - 8; i++) {
    modules[6][i] = i % 2 === 0
    modules[i][6] = i % 2 === 0
    reservedMap[6][i] = reservedMap[i][6] = true
  }
  for (const row of ALIGN[version]) for (const col of ALIGN[version]) {
    const overlapsFinder = (row < 9 && col < 9) || (row < 9 && col > size - 10) || (row > size - 10 && col < 9)
    if (overlapsFinder) continue
    setAlign(modules, reservedMap, row, col)
  }
  modules[size - 8][8] = true
  reservedMap[size - 8][8] = true
  for (let i = 0; i < 8; i++) {
    reservedMap[8][i] = reservedMap[i][8] = true
    reservedMap[8][size - 1 - i] = reservedMap[size - 1 - i][8] = true
  }
  reservedMap[8][8] = true
  if (version >= 7) placeVersion(modules, reservedMap, version)
}
function versionBits(version) {
  let bits = version << 12
  for (let i = 17; i >= 12; i--) if ((bits >> i) & 1) bits ^= 0b1111100100101 << (i - 12)
  return (version << 12) | bits
}
function placeVersion(modules, reservedMap, version) {
  const size = modules.length
  const bits = versionBits(version)
  for (let i = 0; i < 18; i++) {
    const dark = Boolean((bits >> i) & 1)
    const row = Math.floor(i / 3)
    const col = i % 3 + size - 11
    modules[row][col] = dark
    modules[col][row] = dark
    reservedMap[row][col] = reservedMap[col][row] = true
  }
}
function maskBit(mask, row, col) {
  switch (mask) {
    case 0: return (row + col) % 2 === 0
    case 1: return row % 2 === 0
    case 2: return col % 3 === 0
    case 3: return (row + col) % 3 === 0
    case 4: return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0
    case 5: return (row * col) % 2 + (row * col) % 3 === 0
    case 6: return ((row * col) % 2 + (row * col) % 3) % 2 === 0
    default: return ((row + col) % 2 + (row * col) % 3) % 2 === 0
  }
}
function placeData(modules, reservedMap, data, mask) {
  const size = modules.length
  const bits = []
  for (const byte of data) for (let i = 7; i >= 0; i--) bits.push((byte >> i) & 1)
  let index = 0, up = true
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--
    for (let i = 0; i < size; i++) {
      const row = up ? size - 1 - i : i
      for (const c of [col, col - 1]) {
        if (reservedMap[row][c]) continue
        const bit = bits[index++] || 0
        modules[row][c] = Boolean(bit) !== maskBit(mask, row, c)
      }
    }
    up = !up
  }
}
function formatBits(mask) {
  let data = (0b00 << 3) | mask
  let bits = data << 10
  for (let i = 14; i >= 10; i--) if ((bits >> i) & 1) bits ^= 0b10100110111 << (i - 10)
  return ((data << 10) | bits) ^ 0b101010000010010
}
function placeFormat(modules, mask) {
  const size = modules.length
  const bits = formatBits(mask)
  for (let i = 0; i < 15; i++) {
    const dark = Boolean((bits >> i) & 1)
    if (i < 6) modules[i][8] = dark
    else if (i < 8) modules[i + 1][8] = dark
    else modules[size - 15 + i][8] = dark
    if (i < 8) modules[8][size - i - 1] = dark
    else if (i < 9) modules[8][7] = dark
    else modules[8][14 - i] = dark
  }
}
function penalty(modules) {
  const size = modules.length
  let score = 0
  for (let r = 0; r < size; r++) {
    let run = 1
    for (let c = 1; c < size; c++) {
      if (modules[r][c] === modules[r][c - 1]) run++
      else { if (run >= 5) score += run - 2; run = 1 }
    }
    if (run >= 5) score += run - 2
  }
  for (let c = 0; c < size; c++) {
    let run = 1
    for (let r = 1; r < size; r++) {
      if (modules[r][c] === modules[r - 1][c]) run++
      else { if (run >= 5) score += run - 2; run = 1 }
    }
    if (run >= 5) score += run - 2
  }
  for (let r = 0; r < size - 1; r++) for (let c = 0; c < size - 1; c++) {
    const v = modules[r][c]
    if (v === modules[r][c + 1] && v === modules[r + 1][c] && v === modules[r + 1][c + 1]) score += 3
  }
  const pattern = [true,false,true,true,true,false,true]
  const match = (line, i) => pattern.every((bit, j) => line[i + j] === bit) &&
    ((i >= 4 && line.slice(i - 4, i).every(v => !v)) || (i + 11 <= line.length && line.slice(i + 7, i + 11).every(v => !v)))
  for (let r = 0; r < size; r++) for (let c = 0; c <= size - 7; c++) if (match(modules[r], c)) score += 40
  for (let c = 0; c < size; c++) {
    const line = modules.map(row => row[c])
    for (let r = 0; r <= size - 7; r++) if (match(line, r)) score += 40
  }
  const dark = modules.flat().filter(Boolean).length
  score += Math.floor(Math.abs(dark * 100 / (size * size) - 50) / 5) * 10
  return score
}
function matrix(text) {
  const version = chooseVersion(Buffer.byteLength(String(text), 'utf8'))
  const data = interleave(encodeData(text, version), version)
  const size = sizeOf(version)
  let best, bestScore = Infinity
  for (let mask = 0; mask < 8; mask++) {
    const modules = blank(size)
    const reservedMap = reserved(size)
    placeFunction(modules, reservedMap, version)
    placeData(modules, reservedMap, data, mask)
    placeFormat(modules, mask)
    const score = penalty(modules)
    if (score < bestScore) { best = modules; bestScore = score }
  }
  return best
}
function svg(text, scale = 6) {
  const modules = matrix(text)
  const size = modules.length
  const dim = (size + 8) * scale
  let path = ''
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) {
    if (modules[r][c]) path += `M${(c + 4) * scale} ${(r + 4) * scale}h${scale}v${scale}h-${scale}z`
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" width="${dim}" height="${dim}" role="img"><rect width="${dim}" height="${dim}" fill="#fff"/><path fill="#000" d="${path}"/></svg>`
}
function approvePayload(core, challengeId) {
  return 'blasto://qr-login?v=1&core=' + encodeURIComponent(core) + '&mode=approve&challenge=' + encodeURIComponent(challengeId)
}
function linkPayload(core, code) {
  return 'blasto://qr-login?v=1&core=' + encodeURIComponent(core) + '&mode=link&code=' + encodeURIComponent(code)
}
module.exports = {matrix, svg, approvePayload, linkPayload}
