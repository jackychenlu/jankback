// Runs the game for a real player and writes down everything a replay needs.
import { World, native } from './world.js'
import { holdLoading, noticeRisks } from './loading.js'
import { shareSenses } from './senses.js'
import { INPUT_TYPES, isKey, isTextBox, pack, pathTo } from './input.js'
import { VERSION, runs } from './tape.js'

const STUCK = 3000 // ms without the page getting anywhere

export class Recorder {
  running = true
  #arrived = []
  #targets = []
  #times = []
  #inputs = []
  #loads = []
  #randoms = []
  #draws = []
  #reads = {}
  #watches = {}
  #marks = []
  #lastRead = {}
  #clock = 0 // hundredths of a millisecond

  /** @param {{ saveStorage?: boolean, late?: boolean, isOwn?(event: Event): boolean }} options */
  constructor({ saveStorage = false, late = false, isOwn = () => false } = {}) {
    this.seed = Math.floor(native.random() * 2 ** 32)
    this.epoch = native.dateNow.call(native.Date)
    this.isOwn = isOwn
    this.view = [innerWidth, innerHeight, devicePixelRatio]
    this.world = new World({ seed: this.seed, epoch: this.epoch, arrived: (item) => this.#arrive(item) })
    const { world } = this
    this.#storage(saveStorage)
    if (late) world.risk('late')
    this.#listen()
    shareSenses(world, (name, live) => this.#read(name, live), { synthetic: (kind, run) => ({ key: world.name(kind), done: (key) => this.#arrive({ key, size: null, run }) }) })
    holdLoading(world)
    noticeRisks(world)
    const start = () => native.raf((t) => { this.#begun = t; this.startedAt = native.now(); world.started = true; this.#loop(t) })
    if (document.readyState === 'complete') start()
    else window.addEventListener('load', () => native.setTimeout(start, 0), { once: true })
  }
  #begun = 0

  get seconds() { return this.#clock / 100000 }
  get frames() { return this.#times.length }
  mark(text = '') { if (this.running) this.#marks.push([this.world.frame, 'mark', String(text)]) }

  #loop = (t) => {
    native.raf(this.#loop)
    const clock = Math.max(this.#clock, Math.round((t - this.#begun) * 100))
    const frame = this.world.frame
    const ready = this.#arrived
    this.#arrived = []
    for (const { key, size } of ready) this.#log(frame, key, size)
    if (this.running) this.#times.push(clock - this.#clock)
    this.#clock = clock
    const sample = this.world.run(clock / 100, ready)
    if (!this.running) return
    this.#randoms.push(sample.random)
    this.#draws.push(sample.draw)
    for (const [name, value] of Object.entries(sample.watch)) this.#keep(this.#watches, name, frame, value)
  }

  /** Everything waits for a frame, also what is ready before the page is. Otherwise a fast file would sometimes reach the
   *  game before its other scripts have run, and sometimes after. */
  #arrive(item) {
    this.#arrived.push(item)
    if (this.world.started) return
    native.clearTimeout(this.#valve)
    this.#valve = native.setTimeout(() => this.#letGo(), STUCK)
  }
  #valve = 0

  /** The page does not finish loading. It may be waiting for something we hold. */
  #letGo() {
    if (this.world.started) return
    this.world.risk('slow-start')
    for (const item of this.#arrived.splice(0)) { this.#log(-1, item.key, item.size); item.run() }
  }

  #log(frame, key, size) {
    this.world.open.delete(key)
    if (this.running) this.#loads.push([frame, key, size])
  }

  #read(name, live) {
    const { frame } = this.world
    const last = this.#lastRead[name]
    if (last?.frame === frame) return last.value // one answer per frame, in the replay too
    const value = live()
    this.#lastRead[name] = { frame, value }
    if (this.running) this.#keep(this.#reads, name, frame, value)
    return value
  }

  #keep(where, name, frame, value) {
    const list = where[name] ??= []
    const same = list.length && (list.at(-1) === value || (typeof value === 'object' && JSON.stringify(list.at(-1)) === JSON.stringify(value)))
    if (!same) list.push(frame, value)
  }

  #input(type, target, values) {
    if (!this.running) return
    const path = pathTo(target)
    let i = this.#targets.indexOf(path)
    if (i < 0) i = this.#targets.push(path) - 1
    this.#inputs.push([this.world.frame, type, i, values])
  }

  #listen() {
    const on = (types, handler) => { for (const type of types) window.addEventListener(type, (event) => { if (event.isTrusted && !this.isOwn(event)) handler(event) }, { capture: true, passive: true }) }
    on(INPUT_TYPES, (event) => {
      if (isTextBox(event.target) && isKey(event.type)) return void this.world.risk('textbox')
      this.#input(event.type, event.target, pack(event))
    })
    on(['blur', 'focus'], (event) => { if (event.target === window) this.#input(event.type, window, []) })
    on(['visibilitychange'], () => this.#input('visibilitychange', document, [document.hidden]))
    on(['resize'], (event) => { if (event.target === window) this.#input('resize', window, [innerWidth, innerHeight, devicePixelRatio]) })
    for (const [type, name] of [['pointerlockchange', 'pointerLockElement'], ['fullscreenchange', 'fullscreenElement']]) {
      on([type], (event) => this.#input(type, event.target, [document[name] ? pathTo(document[name]) : '']))
    }
    on(['gamepadconnected', 'gamepaddisconnected'], (event) => this.#input(event.type, window, [event.gamepad?.index ?? 0]))
    window.addEventListener('error', (event) => { if (event.message !== undefined && event.target === window) this.#error(event.message) }, true)
    window.addEventListener('unhandledrejection', (event) => this.#error(event.reason?.message ?? event.reason), true)
  }

  #error(text) { if (this.running) this.#marks.push([this.world.frame, 'error', String(text)]) }

  #storage(save) {
    let items = {}
    try { items = { ...localStorage }; if (sessionStorage.length) this.world.risk('storage') } catch { /* blocked by the browser */ }
    if (save) this.saved = items
    else if (Object.keys(items).length) this.world.risk('storage')
  }

  /** Ends the recording. The game goes on. */
  stop() {
    this.running = false
    const lateCode = performance.getEntriesByType?.('resource').some((r) => r.startTime > this.startedAt && /\.m?js($|\?)/.test(r.name))
    if (lateCode) this.world.risk('late-code')
    const search = new URLSearchParams(location.search)
    search.delete('jankback')
    const n = this.#draws.length // a frame that is still running does not count
    return {
      jankback: VERSION,
      made: new native.Date(this.epoch).toISOString(),
      page: location.pathname.split('/').at(-1) + (search.size ? `?${search}` : ''),
      env: { browser: browser(), language: navigator.language, zone: Intl.DateTimeFormat().resolvedOptions().timeZone, gpu: this.world.drawing.gpu },
      seed: this.seed,
      epoch: this.epoch,
      view: this.view,
      times: this.#times.slice(0, n),
      targets: this.#targets,
      inputs: this.#inputs.filter(([frame]) => frame < n),
      loads: this.#loads.filter(([frame]) => frame < n),
      pending: [...this.world.open],
      randoms: runs(this.#randoms),
      draws: this.#draws.map((d) => d.toString(36)).join(' '),
      reads: this.#reads,
      watches: this.#watches,
      marks: this.#marks.map(([frame, ...rest]) => [Math.min(frame, n - 1), ...rest]),
      ...(this.saved && { storage: this.saved }),
      risks: [...this.world.risks],
    }
  }
}

/** Name and main version only. */
export function browser(ua = navigator.userAgent) {
  const [, name, version] = /(Edg|OPR|SamsungBrowser|Firefox|FxiOS|CriOS|Chrome)\/(\d+)/.exec(ua) ?? /(Version)\/(\d+).*Safari/.exec(ua) ?? []
  return name ? `${{ Edg: 'Edge', OPR: 'Opera', FxiOS: 'Firefox iOS', CriOS: 'Chrome iOS', Version: 'Safari', SamsungBrowser: 'Samsung Internet' }[name] ?? name} ${version}` : 'unknown'
}
