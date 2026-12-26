const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const {renderMarkdown,safeHref,escapeHtml} = require('../src/renderer/markdown')
const {guides} = require('../src/shared/help')

test('renders full Markdown for Help and Docs',()=>{
  const html = renderMarkdown([
    '# Title',
    '',
    'A **bold** and *italic* and ~~gone~~ word with `code`.',
    '',
    '- one',
    '- two',
    '',
    '1. first',
    '2. second',
    '',
    '> quoted',
    '',
    '```js',
    'const n = 1',
    '```',
    '',
    '| Name | Port |',
    '| --- | ---: |',
    '| Core | 8765 |',
    '',
    'See [docs](https://blasto.dev) and <https://example.org>.'
  ].join('\n'))
  assert.match(html,/<h1>Title<\/h1>/)
  assert.match(html,/<strong>bold<\/strong>/)
  assert.match(html,/<em>italic<\/em>/)
  assert.match(html,/<del>gone<\/del>/)
  assert.match(html,/<code>code<\/code>/)
  assert.match(html,/<ul><li>one<\/li><li>two<\/li><\/ul>/)
  assert.match(html,/<ol><li>first<\/li><li>second<\/li><\/ol>/)
  assert.match(html,/<blockquote><p>quoted<\/p><\/blockquote>/)
  assert.match(html,/<pre><code class="language-js">const n = 1<\/code><\/pre>/)
  assert.match(html,/<table>.*<th>Name<\/th>.*<td style="text-align:right">8765<\/td>.*<\/table>/)
  assert.match(html,/<a href="https:\/\/blasto.dev\/" rel="noopener noreferrer">docs<\/a>/)
  assert.match(html,/<a href="https:\/\/example.org\/" rel="noopener noreferrer">https:\/\/example.org<\/a>/)
  assert.equal(renderMarkdown('**use `code` and [docs](https://blasto.dev)**'),
    '<p><strong>use <code>code</code> and <a href="https://blasto.dev/" rel="noopener noreferrer">docs</a></strong></p>')
})

test('escapes raw HTML before Markdown and blocks unsafe links',()=>{
  const html = renderMarkdown([
    '<script>alert(1)</script>',
    '<img src=x onerror=alert(1)>',
    '[xss](javascript:alert(1))',
    '[data](data:text/html,hi)',
    '[file](file:///etc/passwd)',
    '[ok](https://example.org)',
    '[mail](mailto:support@blasto.dev)',
    '`<b>code</b>`',
    '```',
    '<iframe src="https://evil.test"></iframe>',
    '```'
  ].join('\n\n'))
  assert.equal(escapeHtml('<b a="c">'),'&lt;b a=&quot;c&quot;&gt;')
  assert.equal(safeHref('javascript:alert(1)'),null)
  assert.equal(safeHref('https://user:pass@example.org'),null)
  assert.doesNotMatch(html,/<script/i)
  assert.doesNotMatch(html,/<img/i)
  assert.doesNotMatch(html,/<iframe/i)
  assert.doesNotMatch(html,/href="javascript:/i)
  assert.doesNotMatch(html,/href="data:/i)
  assert.doesNotMatch(html,/href="file:/i)
  assert.match(html,/&lt;script&gt;alert\(1\)&lt;\/script&gt;/)
  assert.match(html,/&lt;img src=x onerror=alert\(1\)&gt;/)
  assert.match(html,/\[xss\]\(javascript:alert\(1\)\)/)
  assert.match(html,/<a href="https:\/\/example.org\/" rel="noopener noreferrer">ok<\/a>/)
  assert.match(html,/<a href="mailto:support@blasto.dev" rel="noopener noreferrer">mail<\/a>/)
  assert.match(html,/<code>&lt;b&gt;code&lt;\/b&gt;<\/code>/)
  assert.match(html,/<pre><code>[\s\S]*&lt;iframe src=&quot;https:\/\/evil.test&quot;&gt;&lt;\/iframe&gt;[\s\S]*<\/code><\/pre>/)
})

test('Docs guides keep headings, code and the core-safety link',()=>{
  const html = renderMarkdown(guides.en.find(doc=>doc.id==='getting-started').body)
  assert.match(html,/<h2>Prepare the machine<\/h2>/)
  assert.match(html,/<code>CORE_SECRET_KEY<\/code>/)
  assert.match(html,/<a href="https:\/\/github.com\/blastoinc\/core-safety" rel="noopener noreferrer">core-safety<\/a>/)
  assert.doesNotMatch(html,/<script/i)
})

test('Help chat and Docs viewer share the Markdown renderer',()=>{
  const html = fs.readFileSync('src/renderer/index.html','utf8')
  const app = fs.readFileSync('src/renderer/app.js','utf8')
  const main = fs.readFileSync('src/main/index.js','utf8')
  const service = JSON.parse(fs.readFileSync('spec/service.blastospec','utf8'))
  const catalog = JSON.parse(fs.readFileSync('spec/i18n.blastospec','utf8'))
  assert.match(html,/<script defer src="markdown.js"><\/script>/)
  assert.match(app,/markdownView\(doc\.body\)/)
  assert.match(app,/markdownView\(result\.answer\)/)
  assert.match(app,/openLink/)
  assert.doesNotMatch(app,/element\('p',result\.answer\)/)
  assert.match(main,/case 'openLink': return shell\.openExternal\(safeExternalUrl\(value\)\)/)
  assert.match(fs.readFileSync('scripts/bundle-app.js','utf8'),/esbuild\('src\/renderer\/markdown\.js'/)
  assert.deepEqual(service.markdown.links,['http','https','mailto'])
  assert.equal(service.markdown.escapeHtml,true)
  assert.match(catalog.markdown,/HTML escaping/)
})

test('Link parentheses, escaped table pipes and very deep quotes render whole',()=>{
  const {renderMarkdown} = require('../src/renderer/markdown.js')
  const wiki = 'https://en.wikipedia.org/wiki/Function_(mathematics)'
  assert.ok(renderMarkdown('[entry](' + wiki + ')').includes('<a href="' + wiki + '" rel="noopener noreferrer">entry</a></p>'))
  assert.ok(renderMarkdown('See (' + wiki + ').').includes('>' + wiki + '</a>).</p>'))
  assert.ok(renderMarkdown('See https://example.org/a, then').includes('>https://example.org/a</a>, then'))
  assert.match(renderMarkdown('| a | b |\n| --- | --- |\n| x \\| y | z |'),/<td>x \| y<\/td><td>z<\/td>/)
  const deep = renderMarkdown('> '.repeat(8000) + 'end')
  assert.equal(deep.match(/<blockquote>/g).length,12)
  assert.match(deep,/end<\/p>/)
})

test('Emphasis around a bare address stays out of the link',()=>{
  const {renderMarkdown} = require('../src/renderer/markdown.js')
  const link = '<a href="https://example.org/a" rel="noopener noreferrer">https://example.org/a</a>'
  for (const [mark,tag] of [['**','strong'],['__','strong'],['*','em'],['_','em'],['~~','del']])
    assert.equal(renderMarkdown(mark + 'Visit https://example.org/a' + mark + ', then'),'<p><' + tag + '>Visit ' + link + '</' + tag + '>, then</p>')
})

test('The page can reach the renderer when a bundler loads it as a module',()=>{
  const page = {URL,module:{exports:{}}}
  require('node:vm').runInNewContext(fs.readFileSync('src/renderer/markdown.js','utf8'),page)
  assert.equal(page.BlastoMarkdown.renderMarkdown('**Ready**'),'<p><strong>Ready</strong></p>')
  assert.equal(page.module.exports,page.BlastoMarkdown)
})

test('Code blocks stay inside their list item and lists keep their first number',()=>{
  for (const gap of ['','\n'])
    assert.equal(renderMarkdown('1. Install\n' + gap + '   ```sh\n   npm ci\n\n     npm test\n   ```\n2. Apply'),
      '<ol><li>Install<pre><code class="language-sh">npm ci\n\n  npm test</code></pre></li><li>Apply</li></ol>')
  assert.equal(renderMarkdown('- Run\n  ```\n  <b>'),'<ul><li>Run<pre><code>&lt;b&gt;</code></pre></li></ul>')
  assert.equal(renderMarkdown('- One\n\nText'),'<ul><li>One</li></ul><p>Text</p>')
  assert.equal(renderMarkdown('3. Deploy\n4. Check'),'<ol start="3"><li>Deploy</li><li>Check</li></ol>')
})

test('Nested lists keep their items and bare addresses keep trailing underscores',()=>{
  assert.equal(renderMarkdown('- Parent\n  - First\n  - Second'),
    '<ul><li>Parent<ul><li>First</li><li>Second</li></ul></li></ul>')
  assert.equal(renderMarkdown('1. Parent\n   1. Child\n2. Next'),
    '<ol><li>Parent<ol><li>Child</li></ol></li><li>Next</li></ol>')
  assert.equal(renderMarkdown('See https://example.org/user_'),
    '<p>See <a href="https://example.org/user_" rel="noopener noreferrer">https://example.org/user_</a></p>')
  assert.equal(renderMarkdown('See https://example.org/path~'),
    '<p>See <a href="https://example.org/path~" rel="noopener noreferrer">https://example.org/path~</a></p>')
})

test('Indented list items form a nested list',()=>{
  assert.equal(renderMarkdown('- Parent\n  - First\n    more\n  - Second\n- Next'),
    '<ul><li>Parent<ul><li>First more</li><li>Second</li></ul></li><li>Next</li></ul>')
  assert.equal(renderMarkdown('1. Step\n   - Detail\n2. Step'),'<ol><li>Step<ul><li>Detail</li></ul></li><li>Step</li></ol>')
  const deep = renderMarkdown(Array.from({length:3000},(_,n)=>' '.repeat(n * 2) + '- a').join('\n'))
  let depth = 0, deepest = 0
  for (const tag of deep.match(/<\/?ul>/g)) deepest = Math.max(deepest,depth += tag === '<ul>' ? 1 : -1)
  assert.ok(deepest < 20)
})

test('A bare address keeps its own last character unless emphasis is open',()=>{
  for (const url of ['https://example.org/user_','https://example.org/~','https://example.org/a*'])
    assert.ok(renderMarkdown('See ' + url + ' now').includes('>' + url + '</a> now'),url)
  assert.ok(renderMarkdown('**Bold** then https://example.org/user_.').includes('>https://example.org/user_</a>.'))
  assert.ok(renderMarkdown('_See https://example.org/a_').startsWith('<p><em>See '))
})

test('Items with blank lines between them stay in one list',()=>{
  assert.equal(renderMarkdown('1. First\n\n1. Second\n\n1. Third'),'<ol><li>First</li><li>Second</li><li>Third</li></ol>')
  assert.equal(renderMarkdown('- A\n\n  - B\n\n- C\n\nText'),'<ul><li>A<ul><li>B</li></ul></li><li>C</li></ul><p>Text</p>')
})

test('A code span closes only with a run of the same length',()=>{
  assert.equal(renderMarkdown('Use `a `` b` here'),'<p>Use <code>a `` b</code> here</p>')
  assert.equal(renderMarkdown('Use ``a ` b`` and `c`'),'<p>Use <code>a ` b</code> and <code>c</code></p>')
  assert.equal(renderMarkdown('Use ``a` here'),'<p>Use ``a` here</p>')
})

test('Every list-like line is consumed, so a long number cannot hang the app',()=>{
  assert.equal(renderMarkdown('1234567890. text'),'<p>1234567890. text</p>')
  assert.equal(renderMarkdown('123456789. text'),'<ol start="123456789"><li>text</li></ol>')
  assert.equal(renderMarkdown('- a\u2028b'),'<ul><li>a\u2028b</li></ul>')
  assert.equal(renderMarkdown('See this\n1234567890. Still text'),'<p>See this 1234567890. Still text</p>')
})

test('A code block closes only at a fence at least as long as its opening one',()=>{
  assert.equal(renderMarkdown('````text\nexample\n````\n\nNext'),'<pre><code class="language-text">example</code></pre><p>Next</p>')
  assert.equal(renderMarkdown('````md\n```sh\nls\n```\n````\n\nNext'),'<pre><code class="language-md">```sh\nls\n```</code></pre><p>Next</p>')
  assert.equal(renderMarkdown('- A\n  ````md\n  ```\n  x\n  ```\n  ````\n\nNext'),'<ul><li>A<pre><code class="language-md">```\nx\n```</code></pre></li></ul><p>Next</p>')
  assert.equal(renderMarkdown('```\na\n````\nNext'),'<pre><code>a</code></pre><p>Next</p>')
})

test('Link labels can hold brackets',()=>{
  assert.equal(renderMarkdown('[Read [v2] docs](https://e.test/)'),'<p>'+'<a href="https://e.test/" rel="noopener noreferrer">Read [v2] docs</a></p>');
  assert.equal(renderMarkdown('[a [b](https://e.test/)'),'<p>[a '+'<a href="https://e.test/" rel="noopener noreferrer">b</a></p>');
})

test('A new block ends a table',()=>{
  const table='Name | Value\n--- | ---\na | b\n'
  const html='<table><thead><tr><th>Name</th><th>Value</th></tr></thead><tbody><tr><td>a</td><td>b</td></tr></tbody></table>'
  assert.equal(renderMarkdown(table+'## Yes | No'),html+'<h2>Yes | No</h2>');
  assert.equal(renderMarkdown(table+'> q | r'),html+'<blockquote><p>q | r</p></blockquote>');
  assert.equal(renderMarkdown(table+'- x | y'),html+'<ul><li>x | y</li></ul>');
})

test('Bold italic text and spaced signs read as written',()=>{
  assert.equal(renderMarkdown('***both***'),'<p><em><strong>both</strong></em></p>')
  assert.equal(renderMarkdown('**use *only***'),'<p><strong>use <em>only</em></strong></p>')
  assert.equal(renderMarkdown('a ** b ** c'),'<p>a ** b ** c</p>')
  assert.equal(renderMarkdown('[a](<https://e.test/>)'),'<p><a href="https://e.test/" rel="noopener noreferrer">a</a></p>')
})

test('A link label that is an address opens the link address',()=>{
  const link=label=>'<p><a href="https://e.test/docs" rel="noopener noreferrer">'+label+'</a></p>'
  assert.equal(renderMarkdown('[https://e.test](https://e.test/docs)'),link('https://e.test'))
  assert.equal(renderMarkdown('[**https://e.test**](https://e.test/docs)'),link('<strong>https://e.test</strong>'))
  assert.equal(renderMarkdown('[<https://e.test>](https://e.test/docs)'),link('&lt;https://e.test&gt;'))
})

test('A table can have one column',()=>{
  assert.equal(renderMarkdown('| Status |\n| --- |\n| Ready |'),'<table><thead><tr><th>Status</th></tr></thead><tbody><tr><td>Ready</td></tr></tbody></table>')
  assert.equal(renderMarkdown('a | b\n---'),'<p>a | b ---</p>')
})

test('Blocks can be indented by up to three spaces',()=>{
  assert.equal(renderMarkdown('  ```sh\n  npm ci\n    npm test\n  ```\nThen'),'<pre><code class="language-sh">npm ci\n  npm test</code></pre><p>Then</p>')
  assert.equal(renderMarkdown('text\n   ## Next'),'<p>text</p><h2>Next</h2>')
  assert.equal(renderMarkdown('  > a\n > b'),'<blockquote><p>a b</p></blockquote>')
})

test('Tilde fences hold code, and only a matching fence closes them',()=>{
  assert.equal(renderMarkdown('text\n~~~sh\necho first\n```\necho second\n~~~\nThen'),'<p>text</p><pre><code class="language-sh">echo first\n```\necho second</code></pre><p>Then</p>')
  assert.equal(renderMarkdown('- a\n  ~~~~\n  ~~~\n  ~~~~\n- b'),'<ul><li>a<pre><code>~~~</code></pre></li><li>b</li></ul>')
  assert.equal(renderMarkdown('~~old~~ new'),'<p><del>old</del> new</p>')
})

test('A backslash keeps punctuation as plain text',()=>{
  const cases={
    'Use \\*prod\\* now':'Use *prod* now',
    'a\\_b\\_c':'a_b_c',
    '\\[a](b)':'[a](b)',
    '\\`a\\`':'`a`',
    '`a\\`b':'<code>a\\</code>b',
    '\\<b\\>':'&lt;b&gt;',
    '**a\\*b**':'<strong>a*b</strong>',
    'C:\\Users':'C:\\Users'
  }
  for(const [text,html] of Object.entries(cases)) assert.equal(renderMarkdown(text),'<p>'+html+'</p>')
  assert.match(renderMarkdown('[a](https://e.test/x\\_y)'),/href="https:\/\/e\.test\/x_y"/)
})

test('Text next to code never reads as a placeholder',()=>{
  for(const text of ['L1','C1','M0','E42','7'])
    assert.equal(renderMarkdown('`a`'+text+'`b`'),'<p><code>a</code>'+text+'<code>b</code></p>')
  assert.equal(renderMarkdown('x\u0000E60\u0001y'),'<p>xE60y</p>')
})

test('Code can open right after a list marker',()=>{
  assert.equal(renderMarkdown('- ```sh\n  echo first\n  ```\n- Next'),'<ul><li><pre><code class="language-sh">echo first</code></pre></li><li>Next</li></ul>')
  assert.equal(renderMarkdown('1. ~~~\n   x\n\n     y\n   ~~~\n   more\n2. Next'),'<ol><li><pre><code>x\n\n  y</code></pre>more</li><li>Next</li></ol>')
})

test('Three backticks closed on the same line are a code span',()=>{
  assert.equal(renderMarkdown('```ls``` lists\nmore'),'<p><code>ls</code> lists more</p>')
  assert.equal(renderMarkdown('- a\n  ```ls``` b\n- c'),'<ul><li>a <code>ls</code> b</li><li>c</li></ul>')
})

test('Two spaces or a backslash at the end of a line break it',()=>{
  assert.equal(renderMarkdown('One  \nTwo\\\nThree\nfour  '),'<p>One<br>Two<br>Three four</p>')
  assert.equal(renderMarkdown('- a  \n  b\n- **c  \n  d**'),'<ul><li>a<br>b</li><li><strong>c<br>d</strong></li></ul>')
  assert.equal(renderMarkdown('`a  \nb` c\\\\\nd'),'<p><code>a b</code> c\\ d</p>')
})

test('Code left open in a list item ends with the item',()=>{
  assert.equal(renderMarkdown('- Run:\n  ```\n  echo one\n- Verify'),'<ul><li>Run:<pre><code>echo one</code></pre></li><li>Verify</li></ul>')
  assert.equal(renderMarkdown('- ```\n  a\n\n  b\n\n# Next'),'<ul><li><pre><code>a\n\nb</code></pre></li></ul><h1>Next</h1>')
  assert.equal(renderMarkdown('- a\n  - b\n    ```\n    x\n  - c\n- d'),'<ul><li>a<ul><li>b<pre><code>x</code></pre></li><li>c</li></ul></li><li>d</li></ul>')
})

test('Marks inside a link do not close emphasis around it',()=>{
  assert.match(renderMarkdown('_Get [build](https://e.test/release_) here_'),/^<p><em>Get <a href="https:\/\/e\.test\/release_"[^>]*>build<\/a> here<\/em><\/p>$/)
})

test('Indented code keeps its lines',()=>{
  assert.equal(renderMarkdown('Run:\n\n    npm ci\n      npm test\n\n    x\n\nThen'),'<p>Run:</p><pre><code>npm ci\n  npm test\n\nx</code></pre><p>Then</p>')
  assert.equal(renderMarkdown('# H\n\ta <b>\n\tc'),'<h1>H</h1><pre><code>a &lt;b&gt;\nc</code></pre>')
  assert.equal(renderMarkdown('- a\n\n      npm ci\n      npm test\n- b'),'<ul><li>a<pre><code>npm ci\nnpm test</code></pre></li><li>b</li></ul>')
  assert.equal(renderMarkdown('text\n    more'),'<p>text more</p>')
})

test('A list item can hold paragraphs, headings, quotes and tables',()=>{
  assert.equal(renderMarkdown('1. a\n\n   more\n\n   again\n2. b'),'<ol><li>a<p>more</p><p>again</p></li><li>b</li></ol>')
  assert.equal(renderMarkdown('- a\n  ## H\n- b\n\n  > q\n- c'),'<ul><li>a<h2>H</h2></li><li>b<blockquote><p>q</p></blockquote></li><li>c</li></ul>')
  assert.match(renderMarkdown('- x\n\n  | a |\n  |---|\n  | 1 |\n- y'),/^<ul><li>x.*<th>a<\/th>.*<td>1<\/td>.*<\/li><li>y<\/li><\/ul>$/)
})

test('Text on the line after a list item belongs to it',()=>{
  assert.equal(renderMarkdown('- a\nb\n- c\n\nd'),'<ul><li>a b</li><li>c</li></ul><p>d</p>')
  assert.equal(renderMarkdown('  1. a\n  b'),'<ol><li>a b</li></ol>')
  assert.equal(renderMarkdown('- a\n# H'),'<ul><li>a</li></ul><h1>H</h1>')
})

test('Indented lines that look like a list are code after a blank line',()=>{
  assert.equal(renderMarkdown('    - first\n    - second'),'<pre><code>- first\n- second</code></pre>')
  assert.equal(renderMarkdown('- a\n\n      1. x\n- b'),'<ul><li>a<pre><code>1. x</code></pre></li><li>b</li></ul>')
  assert.equal(renderMarkdown('Steps:\n    - a\n    - b'),'<p>Steps:</p><ul><li>a</li><li>b</li></ul>')
  assert.equal(renderMarkdown('- a\n\n    - b\n\n        - c'),'<ul><li>a<ul><li>b<ul><li>c</li></ul></li></ul></li></ul>')
})

test('A slightly indented marker starts the next item',()=>{
  assert.equal(renderMarkdown('1. First\n 1. Second\n1. Third'),'<ol><li>First</li><li>Second</li><li>Third</li></ol>')
  assert.equal(renderMarkdown('  - a\n - b\n\n- c'),'<ul><li>a</li><li>b</li><li>c</li></ul>')
  assert.equal(renderMarkdown('1. a\n   - x\n  2. b\n3. c'),'<ol><li>a<ul><li>x</li></ul></li><li>b</li><li>c</li></ol>')
  assert.equal(renderMarkdown('1. a\n  - b\n2. c'),'<ol><li>a<ul><li>b</li></ul></li><li>c</li></ol>')
  assert.equal(renderMarkdown('- a\n\t- b\n- c'),'<ul><li>a<ul><li>b</li></ul></li><li>c</li></ul>')
})
