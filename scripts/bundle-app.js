const fs = require('node:fs')
const path = require('node:path')
const {execFileSync} = require('node:child_process')
const root = path.join(__dirname,'..')
const windows = process.platform === 'win32'

// Windows can only start npx through a shell. Every argument is a fixed string without spaces.
function esbuild(...args) {
  execFileSync(windows ? 'npx.cmd' : 'npx',['--yes','esbuild@0.25.12',...args,
    '--bundle','--minify','--legal-comments=none','--log-level=warning'],{cwd:root,stdio:'inherit',shell:windows})
}

fs.rmSync(path.join(root,'dist-app'),{recursive:true,force:true})
const node = ['--platform=node','--target=node22','--format=cjs','--external:electron']
esbuild('src/main/index.js',...node,'--external:electron-updater','--outfile=dist-app/main.js')
esbuild('src/preload/index.js',...node,'--outfile=dist-app/preload/index.js')
esbuild('src/renderer/app.js','src/renderer/styles.css','--format=iife','--outdir=dist-app/renderer','--loader:.woff2=copy','--loader:.ttf=copy','--asset-names=fonts/[name]')
fs.copyFileSync(path.join(root,'src/renderer/index.html'),path.join(root,'dist-app/renderer/index.html'))
fs.copyFileSync(path.join(root,'src/renderer/theme.js'),path.join(root,'dist-app/renderer/theme.js'))
fs.copyFileSync(path.join(root,'src/renderer/markdown.js'),path.join(root,'dist-app/renderer/markdown.js'))
fs.mkdirSync(path.join(root,'dist-app/renderer/fonts'),{recursive:true})
for (const file of ['Outfit.ttf','Geist.woff2','GeistMono.woff2'])
  fs.copyFileSync(path.join(root,'src/renderer/fonts',file),path.join(root,'dist-app/renderer/fonts',file))
