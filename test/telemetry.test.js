const test = require('node:test')
const assert = require('node:assert/strict')
const {collect,reclaimable} = require('../src/main/telemetry')

const vmStat = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                                5000.
Pages active:                            300000.
Pages inactive:                          190000.
Pages speculative:                         5000.
Pages throttled:                              0.
Pages wired down:                        215000.
`

test('macOS counts reclaimable cache as available memory',() => {
  assert.equal(reclaimable(vmStat),200000*16384)
  assert.equal(reclaimable('unexpected output'),null)
  assert.equal(reclaimable(vmStat.replace(/^Pages inactive.*\n/m,'')),null)
})
test('reported memory pressure stays within the range Core accepts',async () => {
  const {ram_pressure_pct,telemetry} = await collect()
  assert.ok(ram_pressure_pct >= 0 && ram_pressure_pct <= 100)
  assert.ok(telemetry.mem_free_bytes > 0 && telemetry.mem_free_bytes <= telemetry.mem_total_bytes)
})
