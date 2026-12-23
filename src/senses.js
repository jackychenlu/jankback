// Things a game looks at instead of waiting for: gamepads, the sound clock, the window. `read(name, live)` answers each of
// them. A recording asks the browser and writes the answer down; a replay gives the answer from the tape.

const getter = (proto, name) => Object.getOwnPropertyDescriptor(proto ?? {}, name)?.get

export function shareSenses(world, read, { synthetic }) {
  if (navigator.getGamepads) {
    const real = navigator.getGamepads.bind(navigator)
    const copy = (pad) => pad && { id: pad.id, index: pad.index, connected: pad.connected, mapping: pad.mapping, timestamp: 0, axes: [...pad.axes], buttons: [...pad.buttons].map((b) => ({ pressed: b.pressed, touched: b.touched, value: b.value })) }
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => read('gamepads', () => [...real()].map((pad) => copy(pad) || null)) })
  }

  const Context = window.BaseAudioContext?.prototype
  if (Context) {
    const contexts = new Map()
    const number = (context) => { if (!contexts.has(context)) contexts.set(context, contexts.size); return contexts.get(context) }
    for (const name of ['currentTime', 'state']) {
      const real = getter(Context, name)
      if (real) Object.defineProperty(Context, name, { configurable: true, get() { return read(`sound ${name} ${number(this)}`, () => real.call(this)) } })
    }
    for (const name of ['createBufferSource', 'createOscillator', 'createConstantSource']) {
      const real = Context[name]
      if (!real) continue
      Context[name] = function (...args) {
        const source = real.apply(this, args)
        const { key, done } = synthetic('ended', () => world.send(source, new Event('ended')))
        source.addEventListener('ended', (event) => {
          if (world.ours.has(event)) return
          event.stopImmediatePropagation()
          done(key)
        }, true)
        return source
      }
    }
  }
  // Promises that only say "the sound may start now". Nothing in them has to be waited for.
  for (const [proto, name] of [[window.AudioContext?.prototype, 'resume'], [window.AudioContext?.prototype, 'suspend'], [window.HTMLMediaElement?.prototype, 'play']]) {
    const real = proto?.[name]
    if (!real) continue
    proto[name] = function (...args) {
      if (name === 'play') world.risk('media')
      return new Promise((resolve) => {
        const { key, done } = synthetic(name, resolve)
        Promise.resolve(real.apply(this, args)).then(() => done(key), () => {})
      })
    }
  }
}

/** Replay only: the window looks the way it did for the player, and nothing the replay does is heard or saved. */
export function pretend(world, tape) {
  const state = { hidden: false, focused: true, pointerLockElement: null, fullscreenElement: null, ratio: tape.view[2] }
  const show = (target, name, get) => Object.defineProperty(target, name, { configurable: true, get })
  show(window, 'devicePixelRatio', () => state.ratio)
  show(document, 'hidden', () => state.hidden)
  show(document, 'visibilityState', () => (state.hidden ? 'hidden' : 'visible'))
  show(document, 'pointerLockElement', () => state.pointerLockElement)
  show(document, 'fullscreenElement', () => state.fullscreenElement)
  document.hasFocus = () => state.focused

  const E = Element.prototype
  E.requestPointerLock = E.requestFullscreen = async () => {}
  document.exitPointerLock = document.exitFullscreen = async () => {}
  const captured = new WeakMap()
  E.setPointerCapture = function (id) { captured.set(this, new Set(captured.get(this)).add(id)) }
  E.releasePointerCapture = function (id) { captured.get(this)?.delete(id) }
  E.hasPointerCapture = function (id) { return Boolean(captured.get(this)?.has(id)) }

  for (const [name, saved] of [['localStorage', tape.storage], ['sessionStorage', null]]) {
    const storage = memoryStorage(saved ?? {})
    show(window, name, () => storage)
  }

  if (window.AudioNode) {
    const connect = AudioNode.prototype.connect
    const silence = new WeakMap()
    AudioNode.prototype.connect = function (to, ...rest) {
      if (!window.AudioDestinationNode || !(to instanceof AudioDestinationNode)) return connect.call(this, to, ...rest)
      if (!silence.has(to.context)) {
        const off = to.context.createGain()
        off.gain.value = 0
        connect.call(off, to)
        silence.set(to.context, off)
      }
      connect.call(this, silence.get(to.context))
      return to
    }
  }
  if (window.HTMLMediaElement) {
    const play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function () { this.muted = true; return play.call(this) }
  }
  return state
}

export function memoryStorage(saved) {
  const items = new Map(Object.entries(saved))
  const methods = {
    getItem: (k) => items.get(String(k)) ?? null,
    setItem: (k, v) => void items.set(String(k), String(v)),
    removeItem: (k) => void items.delete(String(k)),
    clear: () => items.clear(),
    key: (i) => [...items.keys()][i] ?? null,
  }
  return new Proxy(methods, {
    get: (_, k) => (k === 'length' ? items.size : methods[k] ?? (typeof k === 'string' ? items.get(k) : undefined)),
    set: (_, k, v) => { items.set(String(k), String(v)); return true },
    deleteProperty: (_, k) => { items.delete(String(k)); return true },
    has: (_, k) => k in methods || items.has(k),
    ownKeys: () => [...items.keys()],
    getOwnPropertyDescriptor: (_, k) => (items.has(k) ? { value: items.get(k), writable: true, enumerable: true, configurable: true } : undefined),
  })
}
