// Everything that finishes "some time later": files, pictures, fonts, decoded sound. Each one is caught when it is ready
// and handed to the game at the start of a frame. A recording writes down which frame, and a replay waits for that frame.

const patch = (proto, name, make) => {
  if (typeof proto?.[name] === 'function') proto[name] = make(proto[name])
}

export function holdLoading(world) {
  const later = (proto, name, kind, url, sizeOf) => patch(proto, name, (real) => function (...args) {
    return world.hold(kind, url(this, args), real.apply(this, args), sizeOf)
  })

  // fetch
  const address = (input) => (input instanceof window.Request ? input.url : input)
  if (window.fetch) {
    const real = window.fetch
    window.fetch = (input, init) => world.hold('fetch', window.Request ? address(input) : input?.url ?? input, real.call(window, input, init))
  }
  const from = new Map([['arrayBuffer', (v) => v.byteLength], ['bytes', (v) => v.byteLength], ['blob', (v) => v.size], ['text', (v) => v.length], ['json', undefined], ['formData', undefined]])
  for (const [name, size] of from) later(window.Response?.prototype, name, name, (r) => r.url, size)
  for (const name of ['arrayBuffer', 'bytes', 'text']) later(window.Blob?.prototype, name, `blob.${name}`, () => '', from.get(name))

  // Things that answer with one promise
  later(window, 'createImageBitmap', 'bitmap', () => '')
  later(window.FontFace?.prototype, 'load', 'font', (f) => f.family)
  later(document.fonts && Object.getPrototypeOf(document.fonts), 'load', 'font', (_, [font]) => font)
  later(window.HTMLImageElement?.prototype, 'decode', 'decode', (img) => img.src)
  for (const name of ['instantiate', 'instantiateStreaming', 'compile', 'compileStreaming']) later(window.WebAssembly, name, 'wasm', () => '')
  patch(window.BaseAudioContext?.prototype, 'decodeAudioData', (real) => function (data, ok, fail) {
    const promise = world.hold('sound', '', real.call(this, data))
    if (ok || fail) promise.then(ok, fail)
    return promise
  })

  holdRequests(world)
  holdPictures(world)
}

/** Swallows the browser's own events and lets `deliver` send them again in the right frame. */
function holdEvents(world, target, types, take) {
  for (const type of types) {
    target.addEventListener(type, (event) => {
      if (world.ours.has(event) || !event.isTrusted) return
      if (take(event) !== false) event.stopImmediatePropagation()
    }, true)
  }
}

function holdRequests(world) {
  const { XMLHttpRequest, FileReader } = window
  if (XMLHttpRequest) {
    const about = new WeakMap()
    patch(XMLHttpRequest.prototype, 'open', (real) => function (method, url, async = true, ...rest) {
      about.set(this, { url, async })
      return real.call(this, method, url, async, ...rest)
    })
    patch(XMLHttpRequest.prototype, 'send', (real) => function (body) {
      const info = about.get(this)
      if (info?.async) info.key = world.name('xhr', info.url)
      return real.call(this, body)
    })
    window.XMLHttpRequest = new Proxy(XMLHttpRequest, {
      construct(X, args, self) {
        const xhr = Reflect.construct(X, args, self)
        const isLive = () => about.get(xhr)?.key !== undefined
        holdEvents(world, xhr, ['readystatechange'], () => isLive() && xhr.readyState === 4)
        holdEvents(world, xhr, ['progress', 'loadend'], isLive)
        holdEvents(world, xhr, ['load', 'error', 'timeout'], ({ type, loaded, total, lengthComputable }) => {
          if (!isLive()) return false
          const progress = (name) => world.send(xhr, new ProgressEvent(name, { loaded, total, lengthComputable }))
          const { key } = about.get(xhr)
          world.arrived({ key, size: type === 'load' ? loaded : -1, run() {
            world.send(xhr, new Event('readystatechange'))
            if (type === 'load') progress('progress')
            progress(type)
            progress('loadend')
          } })
        })
        return xhr
      },
    })
  }
  if (FileReader) {
    window.FileReader = new Proxy(FileReader, {
      construct(F, args, self) {
        const reader = Reflect.construct(F, args, self)
        const key = world.name('read')
        holdEvents(world, reader, ['progress', 'loadend'], () => true)
        holdEvents(world, reader, ['load', 'error'], ({ type, loaded }) => world.arrived({ key, size: type === 'load' ? loaded : -1, run() {
          world.send(reader, new ProgressEvent(type, { loaded, total: loaded, lengthComputable: true }))
          world.send(reader, new ProgressEvent('loadend', { loaded, total: loaded, lengthComputable: true }))
        } }))
        return reader
      },
    })
  }
}

function holdPictures(world) {
  const { HTMLImageElement } = window
  if (!HTMLImageElement) return
  const keys = new WeakMap() // named when the address is set: which of two pictures arrives first can change
  const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')
  if (src?.set) {
    Object.defineProperty(HTMLImageElement.prototype, 'src', { ...src, set(url) {
      if (keys.has(this)) keys.set(this, world.name('picture', url))
      src.set.call(this, url)
    } })
  }
  const adopt = (img) => {
    keys.set(img, '')
    holdEvents(world, img, ['load', 'error'], ({ type }) => {
      world.arrived({ key: keys.get(img) || world.name('picture', img.src), size: type === 'load' ? img.naturalWidth * img.naturalHeight : -1, run: () => world.send(img, new Event(type)) })
    })
    return img
  }
  if (window.Image) window.Image = new Proxy(window.Image, { construct: (I, args, self) => adopt(Reflect.construct(I, args, self)) })
  patch(Document.prototype, 'createElement', (real) => function (name, ...rest) {
    const element = real.call(this, name, ...rest)
    return /^img$/i.test(name) ? adopt(element) : element
  })
  patch(Document.prototype, 'createElementNS', (real) => function (space, name, ...rest) {
    const element = real.call(this, space, name, ...rest)
    return /^img$/i.test(name) ? adopt(element) : element
  })
}

/** Parts of a browser that answer on their own time and that we do not hold. Games that use them may drift. */
export function noticeRisks(world) {
  const names = { Worker: 'worker', SharedWorker: 'worker', WebSocket: 'network', WebTransport: 'network', RTCPeerConnection: 'network', EventSource: 'network', MessageChannel: 'message', AudioWorkletNode: 'worklet' }
  for (const [name, risk] of Object.entries(names)) {
    if (!window[name]) continue
    window[name] = new Proxy(window[name], { construct: (C, args, self) => { world.risk(risk); return Reflect.construct(C, args, self) } })
  }
  patch(window.IDBFactory?.prototype, 'open', (real) => function (...args) { world.risk('indexeddb'); return real.apply(this, args) })
}
