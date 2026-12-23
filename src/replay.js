// Runs the game again from a tape, one frame at a time, and says where the two runs stop being the same.
import { World, native, nextTask } from './world.js'
import { holdLoading, noticeRisks } from './loading.js'
import { pretend, shareSenses } from './senses.js'
import { INPUT_TYPES, find, unpack } from './input.js'
import { follower, unrun } from './tape.js'
import { browser } from './record.js'

export class Replay {
  /** The first difference of each sort: { kind, frame, name, was, now } */
  drift = []
  errors = []
  sample = null
  #counts = {}
  #arrived = new Map()
  #synthetic = new Map()
  #wake = () => {}
  #nextInput = 0
  #nextLoad = 0
  #clock = 0

  /** @param host {{ resize(width: number, height: number): void, patience?: number }} */
  constructor(tape, host) {
    Object.assign(this, { tape, host })
    this.randoms = unrun(tape.randoms)
    this.draws = tape.draws.split(' ').map((d) => parseInt(d, 36))
    this.watched = Object.fromEntries(Object.entries(tape.watches).map(([name, list]) => [name, follower(list)]))
    this.expected = new Set([...tape.loads.map(([, key]) => key), ...tape.pending])
    const reads = Object.fromEntries(Object.entries(tape.reads).map(([name, list]) => [name, follower(list)]))

    this.world = new World({ seed: tape.seed, epoch: tape.epoch, arrived: (item) => this.#arrive(item) })
    const { world } = this
    this.state = pretend(world, tape)
    this.#ignoreTheRealPlayer()
    shareSenses(world, (name, live) => {
      if (reads[name]) return reads[name](world.frame) ?? live()
      return live()
    }, { synthetic: (kind, run) => { const key = world.name(kind); this.#synthetic.set(key, run); return { key, done() {} } } })
    holdLoading(world)
    noticeRisks(world)
    const note = (text) => this.errors.push([world.frame, String(text)])
    window.addEventListener('error', (event) => { if (event.message !== undefined && event.target === window) note(event.message) }, true)
    window.addEventListener('unhandledrejection', (event) => note(event.reason?.message ?? event.reason), true)
    this.ready = new Promise((done) => {
      if (document.readyState === 'complete') done()
      else window.addEventListener('load', () => native.setTimeout(done, 0), { once: true })
    })
  }

  get frame() { return this.world.frame }
  get length() { return this.tape.times.length }
  get driftedAt() { return this.drift.length ? Math.min(...this.drift.map((d) => d.frame)) : null }
  driftCount(kind, name = '') { return this.#counts[`${kind} ${name}`] ?? 0 }

  /** @param {() => void} [look] called while the picture is still in the canvas
   *  @returns false when the tape is over */
  async step(look) {
    await this.ready
    const { world, tape } = this
    const frame = world.frame
    if (frame >= this.length) return false
    if (frame === 0) {
      this.#busy = true // from here on, only #deliver hands things out
      await this.#deliver(-1, (item) => item.run())
      world.started = true
    }
    while (tape.inputs[this.#nextInput]?.[0] === frame) {
      await this.#send(tape.inputs[this.#nextInput++])
      await nextTask() // what an input handler awaits is done before the frame runs, as in a real browser
    }
    const downloads = []
    await this.#deliver(frame, (item) => downloads.push(item))
    for (const [key, item] of this.#arrived) {
      if (this.expected.has(key)) continue
      this.#arrived.delete(key)
      this.#differ('extra-load', frame, key, null, null)
      downloads.push(item)
    }
    this.#clock += tape.times[frame]
    this.sample = world.run(this.#clock / 100, downloads)
    this.#compare(frame, this.sample)
    look?.()
    await nextTask()
    return true
  }

  async #deliver(frame, take) {
    const { loads } = this.tape
    for (; loads[this.#nextLoad]?.[0] === frame; this.#nextLoad++) {
      const [, key, size] = loads[this.#nextLoad]
      const item = this.#synthetic.has(key) ? { run: this.#synthetic.get(key), size: null } : await this.#waitFor(key)
      this.#synthetic.delete(key)
      if (!item) { this.#differ('missing-load', Math.max(0, frame), key, null, null); continue }
      this.world.open.delete(key)
      if (size !== null && item.size !== null && size !== item.size) this.#differ(size === -1 || item.size === -1 ? 'load-result' : 'load-size', Math.max(0, frame), key, size, item.size)
      take(item)
    }
  }

  #arrive(item) {
    this.#arrived.set(item.key, item)
    // The page may be waiting for this one before it can finish loading. Then the tape has it at frame -1
    if (!this.world.started) this.#early()
    this.#wake()
  }

  #busy = false
  #early() {
    if (this.#busy) return
    const { loads } = this.tape
    while (loads[this.#nextLoad]?.[0] === -1 && this.#arrived.has(loads[this.#nextLoad][1])) {
      const [, key, size] = loads[this.#nextLoad++]
      const item = this.#arrived.get(key)
      this.#arrived.delete(key)
      this.world.open.delete(key)
      if (size !== null && item.size !== null && size !== item.size) this.#differ('load-size', 0, key, size, item.size)
      item.run()
    }
  }

  /** Not asked for: give up at once. Asked for: give the download time. */
  async #waitFor(key) {
    const start = native.now()
    const end = start + (this.host.patience ?? 15000)
    while (!this.#arrived.has(key)) {
      if (!this.world.open.has(key) && (this.world.started || native.now() > start + 1000)) return null
      const left = end - native.now()
      if (left <= 0) return null
      let timer
      await new Promise((done) => { this.#wake = done; timer = native.setTimeout(done, Math.min(left, 250)) })
      native.clearTimeout(timer)
    }
    const item = this.#arrived.get(key)
    this.#arrived.delete(key)
    return item
  }

  async #send([frame, type, index, values]) {
    const { state, world, host } = this
    const path = this.tape.targets[index]
    const target = find(path)
    if (!target) return this.#differ('missing-target', frame, `${type} → ${path}`, null, null)
    if (INPUT_TYPES.includes(type)) return void world.send(target, unpack(type, values, target))
    if (type === 'resize') {
      const [width, height, ratio] = values
      state.ratio = ratio
      host.resize(width, height)
      for (let i = 0; i < 100 && (innerWidth !== width || innerHeight !== height); i++) await new Promise((done) => native.setTimeout(done, 10))
      if (innerWidth !== width || innerHeight !== height) this.#differ('window', frame, '', `${width}×${height}`, `${innerWidth}×${innerHeight}`)
    }
    if (type === 'blur' || type === 'focus') state.focused = type === 'focus'
    if (type === 'visibilitychange') state.hidden = values[0]
    if (type === 'pointerlockchange') state.pointerLockElement = values[0] ? find(values[0]) : null
    if (type === 'fullscreenchange') state.fullscreenElement = values[0] ? find(values[0]) : null
    const event = new Event(type, { bubbles: !/^(blur|focus|resize)$/.test(type) })
    if (type.startsWith('gamepad')) Object.defineProperty(event, 'gamepad', { value: navigator.getGamepads?.()[values[0]] ?? { index: values[0] } })
    world.send(target, event)
  }

  #ignoreTheRealPlayer() {
    const types = [...INPUT_TYPES, 'blur', 'focus', 'visibilitychange', 'resize', 'pointerlockchange', 'fullscreenchange', 'gamepadconnected', 'gamepaddisconnected']
    for (const type of types) {
      window.addEventListener(type, (event) => { if (event.isTrusted && !this.world.ours.has(event)) event.stopImmediatePropagation() }, true)
    }
  }

  get sameGpu() { return !this.tape.env.gpu || !this.world.drawing.gpu || this.tape.env.gpu === this.world.drawing.gpu }

  #compare(frame, sample) {
    if (sample.random !== this.randoms[frame]) this.#differ('random', frame, '', this.randoms[frame], sample.random)
    if (this.sameGpu && sample.draw !== this.draws[frame]) this.#differ('draw', frame, '', null, null)
    this.was = {}
    for (const [name, follow] of Object.entries(this.watched)) {
      const was = this.was[name] = follow(frame)
      const now = sample.watch[name]
      if (was !== now && was !== undefined) this.#differ('watch', frame, name, was, now ?? null)
    }
  }

  #differ(kind, frame, name, was, now) {
    const id = `${kind} ${kind === 'watch' ? name : ''}`
    this.#counts[id] = (this.#counts[id] ?? 0) + 1
    if (this.#counts[id] === 1 || kind.includes('load')) this.drift.push({ kind, frame, name, was, now })
  }

  /** What the player page shows once the tape has run. */
  report() {
    const { tape, world } = this
    const env = { browser: browser(), language: navigator.language, zone: Intl.DateTimeFormat().resolvedOptions().timeZone }
    const recorded = tape.marks.filter(([, kind]) => kind === 'error')
    return {
      frame: this.frame,
      drift: [...this.drift].sort((a, b) => a.frame - b.frame),
      driftedAt: this.driftedAt,
      risks: [...new Set([...tape.risks, ...world.risks])],
      comparesDrawing: this.sameGpu,
      differences: Object.keys(env).filter((name) => env[name] !== tape.env[name]).map((name) => ({ name, was: tape.env[name], now: env[name] })),
      errors: recorded.filter(([frame]) => frame < this.frame).map(([frame, , text]) => ({ frame, text, again: this.errors.some(([f, t]) => f === frame && t === text) })),
      newErrors: this.errors.filter(([frame, text]) => !recorded.some(([f, , t]) => f === frame && t === text)).map(([frame, text]) => ({ frame, text })),
    }
  }
}
