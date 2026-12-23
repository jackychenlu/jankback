// Makes the two files a game needs: dist/jankback.js and dist/jankback.html. With --serve it also shows the examples.
import { build } from 'esbuild'
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize } from 'node:path'

const root = import.meta.dirname
const PAGE = `<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>jankback</title>
<body><script src="jankback.js" data-player></script></body>
`

export async function bundle(options = {}) {
  const { outputFiles } = await build({
    entryPoints: [join(root, 'src/index.js')], bundle: true, format: 'iife', target: 'es2022', write: false, // plain ASCII, so it works in a page of any encoding
   
    loader: { '.css': 'text' }, banner: { js: '/* jankback, MIT, https://github.com/jackychenlu/jankback */' }, ...options,
  })
  return outputFiles[0].text
}

if (process.argv[1] === import.meta.filename) {
  const code = await bundle()
  mkdirSync(join(root, 'dist'), { recursive: true })
  writeFileSync(join(root, 'dist/jankback.js'), code)
  writeFileSync(join(root, 'dist/jankback.html'), PAGE)
  console.log(`dist/jankback.js, ${Math.round(code.length / 1024)} KB`)
  if (process.argv.includes('--serve')) {
    // The player has to sit beside the game, so every example folder also serves the two files
    const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png' }
    createServer((req, res) => {
      const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname))
      const own = /\/(jankback\.(?:js|html))$/.exec(path)
      const lib = /^\/lib\/(phaser|three)\/([\w.]+)$/.exec(path)
      let file = own ? join(root, 'dist', own[1]) : lib ? join(root, 'node_modules', lib[1], lib[1] === 'three' ? 'build' : 'dist', lib[2]) : join(root, 'examples', path)
      if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html')
      if (!file.startsWith(root) || !existsSync(file)) return res.writeHead(404).end('Not found')
      res.setHeader('content-type', types[extname(file)] ?? 'application/octet-stream')
      createReadStream(file).pipe(res)
    }).listen(8080, '127.0.0.1', () => console.log('http://localhost:8080/phaser/?jankback=record\nhttp://localhost:8080/three/?jankback=record'))
  }
}
