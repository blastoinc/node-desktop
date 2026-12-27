const test = require('node:test')
const assert = require('node:assert/strict')
const {readFileSync} = require('node:fs')
const {join} = require('node:path')

test('automatic mode choice does not conceal required worker inputs', () => {
  const html = readFileSync(join(__dirname, '../src/renderer/index.html'), 'utf8')
  const disclosed = html.replace(/<details\b[^>]*>[\s\S]*?<\/details>/g, '')
  assert.match(html, /<details id="modeOptions">/)
  assert.match(disclosed, /id="selectedMode"/)
  assert.match(disclosed, /<input id="workspace"/)
  assert.match(disclosed, /<fieldset id="providers"/)
  assert.match(disclosed, /id="providerChoices"/)
})
