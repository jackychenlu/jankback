// Moves one replay back and forth. A game can only run forwards, so going back means starting again and running to the
// frame before. The last frames are also kept as pictures, which makes small steps back instant.
import { FRAME_NAME } from './tape.js'

const KEEP = 120
const LONG_EDGE = 640

export class Session {
  /** The frame on show; 0 is before the first one. */
  at = 0
  playing = false
  busy = false
  speed = 1
  pictures = new Map()
  #goal = 0
  #owed = 0
  #last = 0

  /** @param {{ tape: object, address: string, stage: HTMLElement, changed(): void }} options */
  constructor(options) { Object.assign(this, options) }

  get length() { return this.tape.times.length }
  get head() { return this.replay?.frame ?? 0 }

  async open() {
    this.replay = null
    this.iframe?.remove()
    const iframe = this.iframe = document.createElement('iframe')
    const size = (w, h) => { iframe.width = w; iframe.height = h; this.resized?.(w, h) }
    window.__jankbackHost = { tape: this.tape, resize: size }
    iframe.name = FRAME_NAME
    iframe.title = 'game'
    iframe.tabIndex = -1
    size(...this.tape.view)
    const loaded = new Promise((done) => iframe.addEventListener('load', done, { once: true }))
    iframe.src = this.address
    this.stage.append(iframe)
    await loaded
    this.replay = iframe.contentWindow?.jankback?.replay ?? null
    if (!this.replay) throw new Error('no-game')
  }

  /** Shows a frame, running the game as far as needed. */
  seek(frame, { live = false } = {}) {
    this.#goal = Math.max(live ? 1 : 0, Math.min(this.length, Math.round(frame) || 0))
    if (!live && !this.busy && this.pictures.has(this.#goal) && this.#goal < this.head) {
      this.at = this.#goal
      this.changed()
      return Promise.resolve()
    }
    if (live && this.#goal < this.head) this.#again = true
    return this.#work()
  }
  #again = false
  #working = Promise.resolve()

  #work() {
    if (this.busy) return this.#working
    this.busy = true
    this.#working = this.#pump().finally(() => { this.busy = false; this.changed() })
    return this.#working
  }

  async #pump() {
    let shown = performance.now()
    for (;;) {
      if (this.#goal < this.head && (this.#again || !this.pictures.has(this.#goal))) {
        this.#again = false
        this.pictures.clear()
        await this.open()
        continue
      }
      this.#again = false
      if (this.#goal <= this.head || this.closed) break
      const near = this.#goal - this.head <= KEEP
      if (!await this.replay.step(near ? () => this.#keepPicture() : undefined)) break
      if (performance.now() - shown > 80) { shown = performance.now(); this.changed() }
    }
    this.at = this.#goal
  }

  #keepPicture() {
    const { contentDocument } = this.iframe
    let from = null
    for (const canvas of contentDocument.querySelectorAll('canvas')) if (!from || canvas.width * canvas.height > from.width * from.height) from = canvas
    if (!from?.width || !from.height) return
    const scale = Math.min(1, LONG_EDGE / Math.max(from.width, from.height))
    const picture = document.createElement('canvas')
    picture.width = Math.round(from.width * scale)
    picture.height = Math.round(from.height * scale)
    const to = picture.getContext('2d')
    if (!to) return
    this.replay.world.drawing.quietly(() => to.drawImage(from, 0, 0, picture.width, picture.height))
    this.pictures.set(this.head, picture)
    this.pictures.delete(this.head - KEEP)
  }

  play() {
    if (this.at >= this.length) this.at = 0
    this.playing = true
    this.#owed = 0
    this.#last = performance.now()
    const beat = async () => {
      if (!this.playing) return
      const now = performance.now()
      if (!this.busy) {
        this.#owed = Math.min(this.#owed + (now - this.#last) * this.speed, 250) // a slow computer plays slowly, it does not skip
        let to = this.at
        while (to < this.length && this.#owed >= this.tape.times[to] / 100) this.#owed -= this.tape.times[to++] / 100
        if (to > this.at) await this.seek(to)
        if (this.at >= this.length) this.pause()
      }
      this.#last = now
      requestAnimationFrame(() => beat().catch((error) => this.failed?.(error)))
    }
    beat().catch((error) => this.failed?.(error))
    this.changed()
  }

  pause() { this.playing = false; this.changed() }
  close() { this.closed = true; this.playing = false }
}
