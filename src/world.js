// The time, chance and loading that a game sees. A recording and a replay both run on this file, so that a game cannot
// tell them apart. Nothing here happens "whenever": it happens in a numbered frame.
import { randomFrom } from './random.js'
import { watchDrawing } from './drawing.js'

export const native = {
  raf: window.requestAnimationFrame?.bind(window),
  setTimeout: window.setTimeout.bind(window),
  clearTimeout: window.clearTimeout.bind(window),
  now: performance.now.bind(performance),
  Date,
  dateNow: Date.now,
  random: Math.random,
  MessageChannel: window.MessageChannel,
  createElement: Document.prototype.createElement,
}

const tasks = []
const channel = native.MessageChannel && new native.MessageChannel()
if (channel) channel.port1.onmessage = () => tasks.shift()?.()

/** Lets promises settle, and the browser breathe, before going on. */
export const nextTask = () => new Promise((done) => {
  if (!channel) return void native.setTimeout(done, 0)
  tasks.push(done)
  channel.port2.postMessage(0)
})

const TICK = 0.001 // each look at the clock moves it this many ms, so that a loop waiting for time to pass ends

export class World {
  frame = 0 // frames finished so far, which is also the number of the frame that comes next
  started = false
  risks = new Set()
  ours = new WeakSet() // events we sent ourselves
  watches = new Map()
  randoms = 0
  #time = 0
  #ticks = 0
  #timers = new Map()
  #rafs = new Map()
  #nextId = 1
  #names = new Map()
  #stamps = new WeakMap()

  /** @param {{ seed: number, epoch: number, arrived(item: { key: string, size: number | null, run(): void }): void }} options */
  constructor({ seed, epoch, arrived }) {
    this.epoch = epoch
    this.arrived = arrived
    this.random = randomFrom(seed)
    this.risk = (name) => this.risks.add(name)
    this.drawing = watchDrawing(this.risk)
    this.#clock()
    this.#timersAndFrames()
    this.#chance()
  }

  peek() { return this.#time + this.#ticks * TICK }
  now() { this.#ticks++; return this.peek() }

  /** One frame: finished downloads, then due timers, then animation callbacks.
   *  @returns what can be compared between two runs */
  run(time, downloads) {
    this.#time = Math.max(time, this.peek())
    this.#ticks = 0
    for (const { run } of downloads) this.guard(run)
    const due = [...this.#timers].filter(([, t]) => t.due <= this.#time).sort(([a, x], [b, y]) => x.due - y.due || a - b)
    for (const [id, timer] of due) {
      if (this.#timers.get(id) !== timer) continue // an earlier one cancelled it
      if (timer.every === undefined) this.#timers.delete(id)
      else timer.due = Math.max(timer.due + timer.every, this.#time + 0.01) // after a long pause, catch up once
      this.guard(timer.run)
    }
    const callbacks = [...this.#rafs]
    for (const [id, callback] of callbacks) {
      if (!this.#rafs.delete(id)) continue
      this.guard(() => callback(this.#time))
    }
    const sample = { random: this.randoms, draw: this.drawing.take(), watch: {} }
    this.randoms = 0
    for (const [name, read] of this.watches) {
      let value
      try { value = read() } catch { value = null }
      sample.watch[name] = ['number', 'string', 'boolean'].includes(typeof value) ? (Number.isFinite(value) || typeof value !== 'number' ? value : String(value)) : null
    }
    this.frame++
    return sample
  }

  /** Like a browser: one broken callback does not stop the others. */
  guard(f) {
    try { f() } catch (error) {
      if (window.reportError) window.reportError(error)
      else native.setTimeout(() => { throw error })
    }
  }

  /** A name for a request that is the same in every run: what it is for, and the how-manieth of its kind. */
  name(kind, url = '') {
    let path = String(url)
    if (/^(blob|data):/.test(path)) path = path.split(':')[0]
    else if (path) {
      try {
        const full = new URL(path, document.baseURI)
        const folder = new URL('.', document.baseURI).href
        const plain = full.origin === 'null' ? full.href.split(/[?#]/)[0] : full.origin + full.pathname // never the query: it can hold a key
        path = plain.startsWith(folder) ? plain.slice(folder.length) : plain
      } catch { /* keep it as it was written */ }
    }
    const base = `${kind} ${path}`.trim()
    const n = this.#names.get(base) ?? 0
    this.#names.set(base, n + 1)
    const key = n ? `${base} #${n + 1}` : base
    this.open.add(key)
    return key
  }
  open = new Set() // asked for, not delivered yet

  hold(kind, url, promise, sizeOf = () => null) {
    const key = this.name(kind, url)
    return new Promise((resolve, reject) => promise.then(
      (value) => this.arrived({ key, size: sizeOf(value), run: () => resolve(value) }),
      (error) => this.arrived({ key, size: -1, run: () => reject(error) }),
    ))
  }

  send(target, event) {
    this.ours.add(event)
    return target.dispatchEvent(event)
  }

  #clock() {
    const world = this
    const RealDate = native.Date
    const wall = () => world.epoch + Math.floor(world.now())
    window.Date = new Proxy(RealDate, {
      construct: (D, args, self) => Reflect.construct(D, args.length ? args : [wall()], self),
      apply: () => new RealDate(wall()).toString(),
    })
    RealDate.now = wall
    RealDate.prototype.constructor = window.Date
    Object.defineProperty(performance, 'now', { configurable: true, value: () => world.now() })
    Object.defineProperty(performance, 'timeOrigin', { configurable: true, value: world.epoch })
    Object.defineProperty(Event.prototype, 'timeStamp', { configurable: true, get() {
      if (!world.#stamps.has(this)) world.#stamps.set(this, world.peek())
      return world.#stamps.get(this)
    } })
  }

  #timersAndFrames() {
    const add = (callback, delay, args, every) => {
      const id = this.#nextId++
      const run = typeof callback === 'function' ? () => callback.apply(window, args) : () => (0, eval)(String(callback))
      this.#timers.set(id, { due: this.peek() + delay, every, run })
      return id
    }
    const ms = (n) => Math.max(1, Number(n) || 0)
    window.setTimeout = (f, delay, ...args) => add(f, ms(delay), args)
    window.setInterval = (f, delay, ...args) => add(f, ms(delay), args, ms(delay))
    window.clearTimeout = window.clearInterval = (id) => void this.#timers.delete(Number(id))
    window.requestAnimationFrame = (f) => { const id = this.#nextId++; this.#rafs.set(id, f); return id }
    window.cancelAnimationFrame = (id) => void this.#rafs.delete(id)
    window.requestIdleCallback = (f) => add(() => f({ didTimeout: false, timeRemaining: () => 5 }), 1, [])
    window.cancelIdleCallback = window.clearTimeout
  }

  #chance() {
    Math.random = () => { this.randoms++; return this.random() }
    const crypto = window.crypto
    if (!crypto) return
    const fill = (array) => {
      const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength)
      for (let i = 0; i < bytes.length; i++) bytes[i] = Math.random() * 256
      return array
    }
    Object.defineProperty(crypto, 'getRandomValues', { configurable: true, value: fill })
    Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: () => {
      const b = fill(new Uint8Array(16))
      b[6] = (b[6] & 15) | 64
      b[8] = (b[8] & 63) | 128
      return [...b].map((n, i) => ([4, 6, 8, 10].includes(i) ? '-' : '') + n.toString(16).padStart(2, '0')).join('')
    } })
  }
}
