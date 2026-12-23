// Stand-ins for the parts of a browser that jsdom lacks. WebGL is real (ANGLE on the CPU) and so is the 2D canvas (Skia);
// only the screen is made up: a test decides when each frame comes and how long it was.
import createGL from 'gl'
import { createCanvas } from '@napi-rs/canvas'
import { build } from 'esbuild'
import { JSDOM, VirtualConsole } from 'jsdom'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { bundle } from '../build.mjs'

const root = join(import.meta.dirname, '..')

// jsdom marks every event a script sends as untrusted, as it should. The tests need events that count as the player's own.
const targets = createRequire(import.meta.url)(join(root, 'node_modules/jsdom/lib/jsdom/living/events/EventTarget-impl.js')).implementation.prototype
const dispatch = targets._dispatch
let asPlayer = false
targets._dispatch = function (event, ...rest) {
  if (asPlayer) { event.isTrusted = true; asPlayer = false }
  return dispatch.call(this, event, ...rest)
}
const code = await bundle()
const three = await build({ entryPoints: [join(root, 'examples/three/game.js')], bundle: true, format: 'esm', write: false, target: 'es2022' })
const threeGame = `(async () => {${three.outputFiles[0].text}\n})()` // jsdom has no ES modules

export const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

/** Serves the examples and any extra pages. Every answer takes a different time, as on a real network. */
export async function site(extra = {}, delay = () => Math.random() * 25) {
  const prepare = '<script>top.prepare(window)</script>'
  const files = { ...extra }
  const server = createServer(async (req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname)
    await sleep(delay(path))
    let body
    if (files[path] !== undefined) body = files[path]
    else if (path.endsWith('/jankback.js')) body = code
    else if (path.endsWith('/jankback.html')) body = '<!doctype html><body><script src="jankback.js" data-player></script></body>'
    else if (path === '/three/game.js') body = threeGame
    else if (path.startsWith('/lib/phaser/')) body = readFileSync(join(root, 'node_modules/phaser/dist/phaser.min.js'))
    else try { body = readFileSync(join(root, 'examples', path.endsWith('/') ? `${path}index.html` : path)) } catch { return res.writeHead(404).end() }
    if (/\/$|\.html$/.test(path)) body = String(body).replace(/<script type="importmap">.*?<\/script>/, '').replace('type="module" ', '').replace(/<script/, `${prepare}<script`)
    res.setHeader('content-type', /\/$|html$/.test(path) ? 'text/html; charset=utf-8' : path.endsWith('.js') ? 'text/javascript' : 'application/json')
    res.end(body)
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  const open = []
  return {
    files,
    url: `http://127.0.0.1:${server.address().port}`,
    async open(path, options) { const page = await openPage(this.url + path, options); open.push(page); return page },
    close() { for (const page of open) page.window.close(); server.closeAllConnections(); server.close() },
  }
}

/** Gives one window (the page itself, or a frame in it) what jsdom lacks. */
function prepare(window, page) {
  const contexts = new WeakMap()
  window.HTMLCanvasElement.prototype.getContext = function (type) {
    if (contexts.has(this)) return contexts.get(this).type === type ? contexts.get(this).context : null
    let context = null
    if (type === '2d') {
      const real = createCanvas(this.width, this.height)
      context = real.getContext('2d')
      this.real = real
      for (const side of ['width', 'height']) {
        Object.defineProperty(this, side, { configurable: true, get: () => real[side], set(v) { real[side] = v } })
      }
      const draw = context.drawImage // it only knows its own canvases
      context.drawImage = (image, ...rest) => draw.call(context, pixelsOf(image) ?? image, ...rest)
    } else if (/^webgl2?$/.test(type) && page.webgl) {
      const raw = createGL(this.width || 300, this.height || 150, { preserveDrawingBuffer: true }, { contextType: type })
      context = Object.assign(Object.create((type === 'webgl' ? window.WebGLRenderingContext : window.WebGL2RenderingContext).prototype), { raw, canvas: this })
      const resize = raw.getExtension('STACKGL_resize_drawingbuffer')
      const size = [this.width, this.height]
      ;['width', 'height'].forEach((side, i) => Object.defineProperty(this, side, { configurable: true, get: () => size[i], set(v) { size[i] = v; resize?.resize(...size) } }))
      this.gl = raw
      page.gl = context
    }
    contexts.set(this, { type, context })
    return context
  }
  window.HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,'
  if (page.webgl) {
    window.WebGLRenderingContext = contextClass('webgl')
    window.WebGL2RenderingContext = contextClass('webgl2')
  }
  window.CanvasRenderingContext2D = createCanvas(1, 1).getContext('2d').constructor
  window.fetch = async (url) => {
    const response = await fetch(new URL(url, window.document.baseURI))
    if (response.ok !== undefined) return Object.assign(Object.create(window.Response.prototype), { real: response, ok: response.ok, status: response.status, url: response.url })
  }
  window.Response = class { json() { return this.real.json().then((v) => window.JSON.parse(JSON.stringify(v))) } text() { return this.real.text() } arrayBuffer() { return this.real.arrayBuffer() } }
  window.focus = () => {}
  window.MessageChannel = class {
    port1 = { postMessage: (data) => setImmediate(() => !window.closed && this.port2.onmessage?.({ data })), close() {} }
    port2 = { postMessage: (data) => setImmediate(() => !window.closed && this.port1.onmessage?.({ data })), close() {} }
  }
  if (window.frameElement) {
    Object.defineProperty(window, 'innerWidth', { get: () => Number(window.frameElement.width) })
    Object.defineProperty(window, 'innerHeight', { get: () => Number(window.frameElement.height) })
  } else {
    page.resize = (width, height) => {
      Object.assign(window, { innerWidth: width, innerHeight: height })
      page.trusted(window, 'resize')
    }
    if (page.manual) { // the test is the screen
      let waiting = []
      window.requestAnimationFrame = (f) => waiting.push(f)
      page.tick = (time) => { const due = waiting; waiting = []; for (const f of due) f(time); return due.length }
    }
  }
}

/** In a browser the methods sit on the class, where jankback listens. Here each context has its own, so they are moved. */
function contextClass(contextType) {
  const Context = class {}
  const model = createGL(1, 1, {}, { contextType })
  for (let at = model; at !== Object.prototype; at = Object.getPrototypeOf(at)) {
    for (const name of Object.getOwnPropertyNames(at)) {
      if (name === 'constructor' || name === 'canvas' || name in Context.prototype) continue
      if (typeof model[name] === 'function') Context.prototype[name] = function (...args) { return this.raw[name](...(/^tex(Sub)?Image2D/.test(name) ? pixelArgs(args) : args)) }
      else Object.defineProperty(Context.prototype, name, { get() { return this.raw?.[name] ?? model[name] } })
    }
  }
  return Context
}

/** Turns "upload this canvas" into "upload these pixels". */
function pixelArgs(args) {
  const canvas = args.at(-1)?.localName && pixelsOf(args.at(-1))
  if (!canvas) return args
  const { width, height } = canvas
  const pixels = new Uint8Array(canvas.getContext('2d').getImageData(0, 0, width, height).data)
  return args.length === 6 ? [args[0], args[1], args[2], width, height, 0, args[3], args[4], pixels] : [...args.slice(0, 4), width, height, args[4], args[5], pixels]
}

function pixelsOf(canvas) {
  if (canvas.real) return canvas.real
  if (canvas.localName === 'img' && canvas.naturalWidth) { // jsdom does not decode pictures: a white one of the right size
    const white = createCanvas(canvas.naturalWidth, canvas.naturalHeight)
    white.getContext('2d').fillStyle = '#fff'
    white.getContext('2d').fillRect(0, 0, white.width, white.height)
    return white
  }
  if (!canvas.gl) return null
  const { gl, width, height } = canvas
  const copy = createCanvas(width, height)
  const to = copy.getContext('2d')
  const data = to.createImageData(width, height)
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, data.data)
  to.putImageData(data, 0, 0)
  return copy
}
export const picture = (canvas) => { const c = pixelsOf(canvas); return Buffer.from(c.getContext('2d').getImageData(0, 0, c.width, c.height).data) }

async function openPage(url, { manual = false, webgl = true, renderer, seed, setup } = {}) {
  const page = { manual, webgl, errors: [] }
  const virtualConsole = new VirtualConsole()
  virtualConsole.on('jsdomError', (e) => page.errors.push(e.cause?.message ?? e.message))
  const dom = await JSDOM.fromURL(url, {
    runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole,
    beforeParse(window) {
      if (seed !== undefined) window.Math.random = () => seed
      window.prepare = (target) => { if (renderer) target.EXAMPLE_RENDERER = renderer; prepare(target, page); setup?.(target, page) }
      page.window = window
      /** An event that looks as if it came from the browser itself. */
      page.trusted = (target, type, init = {}, Class = 'Event') => {
        const event = new window[Class](type, { bubbles: !/^(resize|blur|focus)$/.test(type), cancelable: true, view: Class === 'Event' ? undefined : window, ...init })
        for (const [name, value] of Object.entries(init)) if (event[name] !== value) Object.defineProperty(event, name, { value })
        asPlayer = true
        target.dispatchEvent(event)
      }
    },
  })
  page.window = dom.window
  await new Promise((done) => (dom.window.document.readyState === 'complete' ? done() : dom.window.addEventListener('load', done)))
  return page
}

/** Plays a page by hand. `act(frame, page)` is the player; `length(frame)` is how long each frame took, in ms. */
export async function record(site, path, { frames, act = () => {}, length = () => 1000 / 60, ...options }) {
  const page = await site.open(`${path}?jankback=record`, { manual: true, ...options })
  const { recorder } = page.window.jankback
  while (!recorder.world.started) { page.tick(0); await sleep(1) }
  await options.after?.(0, page) // the first frame has just run
  let time = 0
  for (let i = recorder.frames; i < frames; i++) {
    await act(i, page)
    await new Promise(setImmediate) // in a browser, input is a task of its own
    time += length(i)
    page.tick(time)
    await options.after?.(i, page)
    await sleep(0)
  }
  page.tape = JSON.parse(JSON.stringify(recorder.stop()))
  return page
}

/** Objects made inside a page have their own Array and Object, which strict comparisons notice. */
export const plain = (value) => JSON.parse(JSON.stringify(value))

/** Opens the player page and gives it a tape. */
export async function replay(site, path, tape, options = {}) {
  const page = await site.open(`${path}jankback.html`, options)
  await page.window.jankback.player.take(typeof tape === 'string' ? tape : JSON.stringify(tape), options.page)
  page.session = page.window.jankback.player.session
  return page
}
