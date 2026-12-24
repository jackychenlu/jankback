/* jankback, MIT, https://github.com/jackychenlu/jankback */
(() => {
  // src/random.js
  function randomFrom(seed) {
    let a = seed >>> 0;
    return () => {
      a = a + 1831565813 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  // src/drawing.js
  var D2 = `drawImage fillRect clearRect strokeRect fillText strokeText setTransform transform translate rotate scale
  moveTo lineTo arc arcTo bezierCurveTo quadraticCurveTo rect ellipse fill stroke`.split(/\s+/);
  var GL = `drawArrays drawElements drawArraysInstanced drawElementsInstanced drawRangeElements bufferData bufferSubData
  clearColor viewport`.split(/\s+/);
  var WHOLE = 256;
  var f64 = new Float64Array(1);
  var i32 = new Int32Array(f64.buffer);
  var h = 0;
  var mix = (n) => {
    h = Math.imul(h ^ n, 1540483477);
    h ^= h >>> 15;
  };
  function mixArray(view) {
    const { buffer, byteOffset, byteLength } = view.buffer ? view : { buffer: view, byteOffset: 0, byteLength: view.byteLength };
    const words = byteOffset % 4 === 0 && byteLength >= 4;
    const a = words ? new Int32Array(buffer, byteOffset, byteLength >> 2) : new Uint8Array(buffer, byteOffset, byteLength);
    mix(byteLength);
    const head = Math.min(a.length, WHOLE);
    for (let i = 0; i < head; i++) mix(a[i]);
    const stride = Math.max(1, Math.ceil((a.length - head) / WHOLE));
    for (let i = head; i < a.length; i += stride) mix(a[i]);
  }
  function mixValue(v) {
    if (typeof v === "number") {
      f64[0] = v;
      mix(i32[0]);
      mix(i32[1]);
    } else if (typeof v === "string") for (let i = 0; i < v.length; i++) mix(v.charCodeAt(i));
    else if (typeof v === "boolean") mix(v ? 1 : 2);
    else if (ArrayBuffer.isView(v) || v instanceof ArrayBuffer) mixArray(v);
    else if (Array.isArray(v)) v.forEach(mixValue);
  }
  function listen(proto, names, isActive) {
    for (const name of names) {
      const real = proto[name];
      if (typeof real !== "function") continue;
      const tag = [...name].reduce((n, c) => Math.imul(n, 31) + c.charCodeAt(0) | 0, 7);
      proto[name] = function(...args) {
        if (isActive()) {
          mix(tag);
          args.forEach(mixValue);
        }
        return real.apply(this, args);
      };
    }
  }
  function describeGpu(gl) {
    const keep = h;
    h = 1;
    for (const id of [34930, 35661, 3379, 36347, 36349, 36348]) mixValue(gl.getParameter(id) ?? 0);
    mixValue((gl.getSupportedExtensions() ?? []).sort().join());
    const gpu = h >>> 0;
    h = keep;
    return gpu;
  }
  function watchDrawing(onRisk) {
    const state = { gpu: 0, take() {
      const n = h >>> 0;
      h = 0;
      return n;
    } };
    let quiet = false;
    state.quietly = (f) => {
      quiet = true;
      try {
        return f();
      } finally {
        quiet = false;
      }
    };
    const isActive = () => !quiet;
    if (window.CanvasRenderingContext2D) listen(CanvasRenderingContext2D.prototype, D2, isActive);
    for (const C of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) {
      if (!C) continue;
      const uniforms = Object.getOwnPropertyNames(C.prototype).filter((n) => /^uniform(Matrix)?\d/.test(n));
      listen(C.prototype, [...GL, ...uniforms], isActive);
    }
    for (const C of [window.HTMLCanvasElement, window.OffscreenCanvas]) {
      const real = C?.prototype.getContext;
      if (!real) continue;
      C.prototype.getContext = function(type, ...rest) {
        const context = real.call(this, type, ...rest);
        if (context && /webgl/.test(type) && !state.gpu) state.gpu = describeGpu(context);
        if (context && type === "webgpu") onRisk("webgpu");
        return context;
      };
    }
    return state;
  }

  // src/world.js
  var native = {
    raf: window.requestAnimationFrame?.bind(window),
    setTimeout: window.setTimeout.bind(window),
    clearTimeout: window.clearTimeout.bind(window),
    now: performance.now.bind(performance),
    Date,
    dateNow: Date.now,
    random: Math.random,
    MessageChannel: window.MessageChannel,
    createElement: Document.prototype.createElement
  };
  var tasks = [];
  var channel = native.MessageChannel && new native.MessageChannel();
  if (channel) channel.port1.onmessage = () => tasks.shift()?.();
  var nextTask = () => new Promise((done) => {
    if (!channel) return void native.setTimeout(done, 0);
    tasks.push(done);
    channel.port2.postMessage(0);
  });
  var TICK = 1e-3;
  var World = class {
    frame = 0;
    // frames finished so far, which is also the number of the frame that comes next
    started = false;
    risks = /* @__PURE__ */ new Set();
    ours = /* @__PURE__ */ new WeakSet();
    // events we sent ourselves
    watches = /* @__PURE__ */ new Map();
    randoms = 0;
    #time = 0;
    #ticks = 0;
    #timers = /* @__PURE__ */ new Map();
    #rafs = /* @__PURE__ */ new Map();
    #nextId = 1;
    #names = /* @__PURE__ */ new Map();
    #stamps = /* @__PURE__ */ new WeakMap();
    /** @param {{ seed: number, epoch: number, arrived(item: { key: string, size: number | null, run(): void }): void }} options */
    constructor({ seed, epoch, arrived }) {
      this.epoch = epoch;
      this.arrived = arrived;
      this.random = randomFrom(seed);
      this.risk = (name) => this.risks.add(name);
      this.drawing = watchDrawing(this.risk);
      this.#clock();
      this.#timersAndFrames();
      this.#chance();
    }
    peek() {
      return this.#time + this.#ticks * TICK;
    }
    now() {
      this.#ticks++;
      return this.peek();
    }
    /** One frame: finished downloads, then due timers, then animation callbacks.
     *  @returns what can be compared between two runs */
    run(time, downloads) {
      this.#time = Math.max(time, this.peek());
      this.#ticks = 0;
      for (const { run } of downloads) this.guard(run);
      const due = [...this.#timers].filter(([, t]) => t.due <= this.#time).sort(([a, x], [b, y]) => x.due - y.due || a - b);
      for (const [id, timer] of due) {
        if (this.#timers.get(id) !== timer) continue;
        if (timer.every === void 0) this.#timers.delete(id);
        else timer.due = Math.max(timer.due + timer.every, this.#time + 0.01);
        this.guard(timer.run);
      }
      const callbacks = [...this.#rafs];
      for (const [id, callback] of callbacks) {
        if (!this.#rafs.delete(id)) continue;
        this.guard(() => callback(this.#time));
      }
      const sample = { random: this.randoms, draw: this.drawing.take(), watch: {} };
      this.randoms = 0;
      for (const [name, read] of this.watches) {
        let value;
        try {
          value = read();
        } catch {
          value = null;
        }
        sample.watch[name] = ["number", "string", "boolean"].includes(typeof value) ? Number.isFinite(value) || typeof value !== "number" ? value : String(value) : null;
      }
      this.frame++;
      return sample;
    }
    /** Like a browser: one broken callback does not stop the others. */
    guard(f) {
      try {
        f();
      } catch (error) {
        if (window.reportError) window.reportError(error);
        else native.setTimeout(() => {
          throw error;
        });
      }
    }
    /** A name for a request that is the same in every run: what it is for, and the how-manieth of its kind. */
    name(kind, url = "") {
      let path = String(url);
      if (/^(blob|data):/.test(path)) path = path.split(":")[0];
      else if (path) {
        try {
          const full = new URL(path, document.baseURI);
          const folder = new URL(".", document.baseURI).href;
          const plain = full.origin === "null" ? full.href.split(/[?#]/)[0] : full.origin + full.pathname;
          path = plain.startsWith(folder) ? plain.slice(folder.length) : plain;
        } catch {
        }
      }
      const base = `${kind} ${path}`.trim();
      const n = this.#names.get(base) ?? 0;
      this.#names.set(base, n + 1);
      const key = n ? `${base} #${n + 1}` : base;
      this.open.add(key);
      return key;
    }
    open = /* @__PURE__ */ new Set();
    // asked for, not delivered yet
    hold(kind, url, promise, sizeOf = () => null) {
      const key = this.name(kind, url);
      return new Promise((resolve, reject) => promise.then(
        (value) => this.arrived({ key, size: sizeOf(value), run: () => resolve(value) }),
        (error) => this.arrived({ key, size: -1, run: () => reject(error) })
      ));
    }
    send(target, event) {
      this.ours.add(event);
      return target.dispatchEvent(event);
    }
    #clock() {
      const world = this;
      const RealDate = native.Date;
      const wall = () => world.epoch + Math.floor(world.now());
      window.Date = new Proxy(RealDate, {
        construct: (D, args, self) => Reflect.construct(D, args.length ? args : [wall()], self),
        apply: () => new RealDate(wall()).toString()
      });
      RealDate.now = wall;
      RealDate.prototype.constructor = window.Date;
      Object.defineProperty(performance, "now", { configurable: true, value: () => world.now() });
      Object.defineProperty(performance, "timeOrigin", { configurable: true, value: world.epoch });
      Object.defineProperty(Event.prototype, "timeStamp", { configurable: true, get() {
        if (!world.#stamps.has(this)) world.#stamps.set(this, world.peek());
        return world.#stamps.get(this);
      } });
    }
    #timersAndFrames() {
      const add = (callback, delay, args, every) => {
        const id = this.#nextId++;
        const run = typeof callback === "function" ? () => callback.apply(window, args) : () => (0, eval)(String(callback));
        this.#timers.set(id, { due: this.peek() + delay, every, run });
        return id;
      };
      const ms = (n) => Math.max(1, Number(n) || 0);
      window.setTimeout = (f, delay, ...args) => add(f, ms(delay), args);
      window.setInterval = (f, delay, ...args) => add(f, ms(delay), args, ms(delay));
      window.clearTimeout = window.clearInterval = (id) => void this.#timers.delete(Number(id));
      window.requestAnimationFrame = (f) => {
        const id = this.#nextId++;
        this.#rafs.set(id, f);
        return id;
      };
      window.cancelAnimationFrame = (id) => void this.#rafs.delete(id);
      window.requestIdleCallback = (f) => add(() => f({ didTimeout: false, timeRemaining: () => 5 }), 1, []);
      window.cancelIdleCallback = window.clearTimeout;
    }
    #chance() {
      Math.random = () => {
        this.randoms++;
        return this.random();
      };
      const crypto = window.crypto;
      if (!crypto) return;
      const fill = (array) => {
        const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
        for (let i = 0; i < bytes.length; i++) bytes[i] = Math.random() * 256;
        return array;
      };
      Object.defineProperty(crypto, "getRandomValues", { configurable: true, value: fill });
      Object.defineProperty(crypto, "randomUUID", { configurable: true, value: () => {
        const b = fill(new Uint8Array(16));
        b[6] = b[6] & 15 | 64;
        b[8] = b[8] & 63 | 128;
        return [...b].map((n, i) => ([4, 6, 8, 10].includes(i) ? "-" : "") + n.toString(16).padStart(2, "0")).join("");
      } });
    }
  };

  // src/loading.js
  var patch = (proto, name, make) => {
    if (typeof proto?.[name] === "function") proto[name] = make(proto[name]);
  };
  function holdLoading(world) {
    const later = (proto, name, kind, url, sizeOf) => patch(proto, name, (real) => function(...args) {
      return world.hold(kind, url(this, args), real.apply(this, args), sizeOf);
    });
    const address = (input) => input instanceof window.Request ? input.url : input;
    if (window.fetch) {
      const real = window.fetch;
      window.fetch = (input, init) => world.hold("fetch", window.Request ? address(input) : input?.url ?? input, real.call(window, input, init));
    }
    const from = /* @__PURE__ */ new Map([["arrayBuffer", (v) => v.byteLength], ["bytes", (v) => v.byteLength], ["blob", (v) => v.size], ["text", (v) => v.length], ["json", void 0], ["formData", void 0]]);
    for (const [name, size] of from) later(window.Response?.prototype, name, name, (r) => r.url, size);
    for (const name of ["arrayBuffer", "bytes", "text"]) later(window.Blob?.prototype, name, `blob.${name}`, () => "", from.get(name));
    later(window, "createImageBitmap", "bitmap", () => "");
    later(window.FontFace?.prototype, "load", "font", (f) => f.family);
    later(document.fonts && Object.getPrototypeOf(document.fonts), "load", "font", (_, [font]) => font);
    later(window.HTMLImageElement?.prototype, "decode", "decode", (img) => img.src);
    for (const name of ["instantiate", "instantiateStreaming", "compile", "compileStreaming"]) later(window.WebAssembly, name, "wasm", () => "");
    patch(window.BaseAudioContext?.prototype, "decodeAudioData", (real) => function(data, ok, fail) {
      const promise = world.hold("sound", "", real.call(this, data));
      if (ok || fail) promise.then(ok, fail);
      return promise;
    });
    holdRequests(world);
    holdPictures(world);
  }
  function holdEvents(world, target, types, take) {
    for (const type of types) {
      target.addEventListener(type, (event) => {
        if (world.ours.has(event) || !event.isTrusted) return;
        if (take(event) !== false) event.stopImmediatePropagation();
      }, true);
    }
  }
  function holdRequests(world) {
    const { XMLHttpRequest, FileReader } = window;
    if (XMLHttpRequest) {
      const about = /* @__PURE__ */ new WeakMap();
      patch(XMLHttpRequest.prototype, "open", (real) => function(method, url, async = true, ...rest) {
        about.set(this, { url, async });
        return real.call(this, method, url, async, ...rest);
      });
      patch(XMLHttpRequest.prototype, "send", (real) => function(body) {
        const info = about.get(this);
        if (info?.async) info.key = world.name("xhr", info.url);
        return real.call(this, body);
      });
      window.XMLHttpRequest = new Proxy(XMLHttpRequest, {
        construct(X, args, self) {
          const xhr = Reflect.construct(X, args, self);
          const isLive = () => about.get(xhr)?.key !== void 0;
          holdEvents(world, xhr, ["readystatechange"], () => isLive() && xhr.readyState === 4);
          holdEvents(world, xhr, ["progress", "loadend"], isLive);
          holdEvents(world, xhr, ["load", "error", "timeout"], ({ type, loaded, total, lengthComputable }) => {
            if (!isLive()) return false;
            const progress = (name) => world.send(xhr, new ProgressEvent(name, { loaded, total, lengthComputable }));
            const { key } = about.get(xhr);
            world.arrived({ key, size: type === "load" ? loaded : -1, run() {
              world.send(xhr, new Event("readystatechange"));
              if (type === "load") progress("progress");
              progress(type);
              progress("loadend");
            } });
          });
          return xhr;
        }
      });
    }
    if (FileReader) {
      window.FileReader = new Proxy(FileReader, {
        construct(F, args, self) {
          const reader = Reflect.construct(F, args, self);
          const key = world.name("read");
          holdEvents(world, reader, ["progress", "loadend"], () => true);
          holdEvents(world, reader, ["load", "error"], ({ type, loaded }) => world.arrived({ key, size: type === "load" ? loaded : -1, run() {
            world.send(reader, new ProgressEvent(type, { loaded, total: loaded, lengthComputable: true }));
            world.send(reader, new ProgressEvent("loadend", { loaded, total: loaded, lengthComputable: true }));
          } }));
          return reader;
        }
      });
    }
  }
  function holdPictures(world) {
    const { HTMLImageElement } = window;
    if (!HTMLImageElement) return;
    const keys = /* @__PURE__ */ new WeakMap();
    const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src");
    if (src?.set) {
      Object.defineProperty(HTMLImageElement.prototype, "src", { ...src, set(url) {
        if (keys.has(this)) keys.set(this, world.name("picture", url));
        src.set.call(this, url);
      } });
    }
    const adopt = (img) => {
      keys.set(img, "");
      holdEvents(world, img, ["load", "error"], ({ type }) => {
        world.arrived({ key: keys.get(img) || world.name("picture", img.src), size: type === "load" ? img.naturalWidth * img.naturalHeight : -1, run: () => world.send(img, new Event(type)) });
      });
      return img;
    };
    if (window.Image) window.Image = new Proxy(window.Image, { construct: (I, args, self) => adopt(Reflect.construct(I, args, self)) });
    patch(Document.prototype, "createElement", (real) => function(name, ...rest) {
      const element = real.call(this, name, ...rest);
      return /^img$/i.test(name) ? adopt(element) : element;
    });
    patch(Document.prototype, "createElementNS", (real) => function(space, name, ...rest) {
      const element = real.call(this, space, name, ...rest);
      return /^img$/i.test(name) ? adopt(element) : element;
    });
  }
  function noticeRisks(world) {
    const names = { Worker: "worker", SharedWorker: "worker", WebSocket: "network", WebTransport: "network", RTCPeerConnection: "network", EventSource: "network", MessageChannel: "message", AudioWorkletNode: "worklet" };
    for (const [name, risk] of Object.entries(names)) {
      if (!window[name]) continue;
      window[name] = new Proxy(window[name], { construct: (C, args, self) => {
        world.risk(risk);
        return Reflect.construct(C, args, self);
      } });
    }
    patch(window.IDBFactory?.prototype, "open", (real) => function(...args) {
      world.risk("indexeddb");
      return real.apply(this, args);
    });
  }

  // src/senses.js
  var getter = (proto, name) => Object.getOwnPropertyDescriptor(proto ?? {}, name)?.get;
  function shareSenses(world, read, { synthetic }) {
    if (navigator.getGamepads) {
      const real = navigator.getGamepads.bind(navigator);
      const copy = (pad) => pad && { id: pad.id, index: pad.index, connected: pad.connected, mapping: pad.mapping, timestamp: 0, axes: [...pad.axes], buttons: [...pad.buttons].map((b) => ({ pressed: b.pressed, touched: b.touched, value: b.value })) };
      Object.defineProperty(navigator, "getGamepads", { configurable: true, value: () => read("gamepads", () => [...real()].map((pad) => copy(pad) || null)) });
    }
    const Context = window.BaseAudioContext?.prototype;
    if (Context) {
      const contexts = /* @__PURE__ */ new Map();
      const number = (context) => {
        if (!contexts.has(context)) contexts.set(context, contexts.size);
        return contexts.get(context);
      };
      for (const name of ["currentTime", "state"]) {
        const real = getter(Context, name);
        if (real) Object.defineProperty(Context, name, { configurable: true, get() {
          return read(`sound ${name} ${number(this)}`, () => real.call(this));
        } });
      }
      for (const name of ["createBufferSource", "createOscillator", "createConstantSource"]) {
        const real = Context[name];
        if (!real) continue;
        Context[name] = function(...args) {
          const source = real.apply(this, args);
          const { key, done } = synthetic("ended", () => world.send(source, new Event("ended")));
          source.addEventListener("ended", (event) => {
            if (world.ours.has(event)) return;
            event.stopImmediatePropagation();
            done(key);
          }, true);
          return source;
        };
      }
    }
    for (const [proto, name] of [[window.AudioContext?.prototype, "resume"], [window.AudioContext?.prototype, "suspend"], [window.HTMLMediaElement?.prototype, "play"]]) {
      const real = proto?.[name];
      if (!real) continue;
      proto[name] = function(...args) {
        if (name === "play") world.risk("media");
        return new Promise((resolve) => {
          const { key, done } = synthetic(name, resolve);
          Promise.resolve(real.apply(this, args)).then(() => done(key), () => {
          });
        });
      };
    }
  }
  function pretend(world, tape) {
    const state = { hidden: false, focused: true, pointerLockElement: null, fullscreenElement: null, ratio: tape.view[2] };
    const show = (target, name, get) => Object.defineProperty(target, name, { configurable: true, get });
    show(window, "devicePixelRatio", () => state.ratio);
    show(document, "hidden", () => state.hidden);
    show(document, "visibilityState", () => state.hidden ? "hidden" : "visible");
    show(document, "pointerLockElement", () => state.pointerLockElement);
    show(document, "fullscreenElement", () => state.fullscreenElement);
    document.hasFocus = () => state.focused;
    const E = Element.prototype;
    E.requestPointerLock = E.requestFullscreen = async () => {
    };
    document.exitPointerLock = document.exitFullscreen = async () => {
    };
    const captured = /* @__PURE__ */ new WeakMap();
    E.setPointerCapture = function(id) {
      captured.set(this, new Set(captured.get(this)).add(id));
    };
    E.releasePointerCapture = function(id) {
      captured.get(this)?.delete(id);
    };
    E.hasPointerCapture = function(id) {
      return Boolean(captured.get(this)?.has(id));
    };
    for (const [name, saved] of [["localStorage", tape.storage], ["sessionStorage", null]]) {
      const storage = memoryStorage(saved ?? {});
      show(window, name, () => storage);
    }
    if (window.AudioNode) {
      const connect = AudioNode.prototype.connect;
      const silence = /* @__PURE__ */ new WeakMap();
      AudioNode.prototype.connect = function(to, ...rest) {
        if (!window.AudioDestinationNode || !(to instanceof AudioDestinationNode)) return connect.call(this, to, ...rest);
        if (!silence.has(to.context)) {
          const off = to.context.createGain();
          off.gain.value = 0;
          connect.call(off, to);
          silence.set(to.context, off);
        }
        connect.call(this, silence.get(to.context));
        return to;
      };
    }
    if (window.HTMLMediaElement) {
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function() {
        this.muted = true;
        return play.call(this);
      };
    }
    return state;
  }
  function memoryStorage(saved) {
    const items = new Map(Object.entries(saved));
    const methods = {
      getItem: (k) => items.get(String(k)) ?? null,
      setItem: (k, v) => void items.set(String(k), String(v)),
      removeItem: (k) => void items.delete(String(k)),
      clear: () => items.clear(),
      key: (i) => [...items.keys()][i] ?? null
    };
    return new Proxy(methods, {
      get: (_, k) => k === "length" ? items.size : methods[k] ?? (typeof k === "string" ? items.get(k) : void 0),
      set: (_, k, v) => {
        items.set(String(k), String(v));
        return true;
      },
      deleteProperty: (_, k) => {
        items.delete(String(k));
        return true;
      },
      has: (_, k) => k in methods || items.has(k),
      ownKeys: () => [...items.keys()],
      getOwnPropertyDescriptor: (_, k) => items.has(k) ? { value: items.get(k), writable: true, enumerable: true, configurable: true } : void 0
    });
  }

  // src/input.js
  var MODS = ["ctrlKey", "shiftKey", "altKey", "metaKey"];
  var KEY = ["key", "code", "keyCode", "location", "repeat"];
  var MOUSE = ["clientX", "clientY", "screenX", "screenY", "button", "buttons", "movementX", "movementY", "detail"];
  var POINTER = [...MOUSE, "pointerId", "pointerType", "isPrimary", "pressure", "width", "height"];
  var WHEEL = [...MOUSE, "deltaX", "deltaY", "deltaZ", "deltaMode"];
  var TOUCH = ["identifier", "clientX", "clientY", "screenX", "screenY", "pageX", "pageY", "radiusX", "radiusY", "force"];
  var FIELDS = {};
  var kinds = (names, fields, Class) => names.split(" ").forEach((name) => {
    FIELDS[name] = { fields, Class };
  });
  kinds("keydown keyup keypress", KEY, "KeyboardEvent");
  kinds("mousedown mouseup mousemove mouseover mouseout mouseenter mouseleave click dblclick auxclick contextmenu", MOUSE, "MouseEvent");
  kinds("pointerdown pointerup pointermove pointerover pointerout pointerenter pointerleave pointercancel gotpointercapture lostpointercapture", POINTER, "PointerEvent");
  kinds("wheel", WHEEL, "WheelEvent");
  kinds("touchstart touchend touchmove touchcancel", [], "TouchEvent");
  var INPUT_TYPES = Object.keys(FIELDS);
  var isKey = (type) => type.startsWith("key");
  var tidy = (v) => typeof v === "number" ? Math.round(v * 1e3) / 1e3 : v ?? 0;
  var listOf = (touches) => [...touches].map((t) => TOUCH.map((name) => tidy(t[name])));
  function pack(event) {
    const { fields } = FIELDS[event.type];
    const mods = MODS.reduce((n, name, i) => n + (event[name] ? 1 << i : 0), 0);
    if (event.changedTouches) return [mods, listOf(event.changedTouches), listOf(event.touches), listOf(event.targetTouches)];
    return [mods, ...fields.map((name) => tidy(event[name]))];
  }
  function unpack(type, [mods, ...values], target) {
    const { fields, Class } = FIELDS[type];
    const init = { bubbles: !/enter|leave$/.test(type), cancelable: true, composed: true, view: window };
    MODS.forEach((name, i) => {
      init[name] = Boolean(mods & 1 << i);
    });
    fields.forEach((name, i) => {
      init[name] = values[i];
    });
    const set = {};
    if (Class === "TouchEvent") {
      const revive = (list) => Object.assign(list.map((t) => ({ target, ...Object.fromEntries(TOUCH.map((name, i) => [name, t[i]])) })), { item(i) {
        return this[i] ?? null;
      } });
      set.changedTouches = revive(values[0]);
      set.touches = revive(values[1]);
      set.targetTouches = revive(values[2]);
    }
    if (Class === "KeyboardEvent") {
      set.keyCode = init.keyCode;
      set.which = init.keyCode;
    }
    if ("movementX" in init) {
      set.movementX = init.movementX;
      set.movementY = init.movementY;
    }
    const Maker = window[Class] ?? { PointerEvent: window.MouseEvent }[Class] ?? window.UIEvent;
    const event = new Maker(type, init);
    if (Class === "PointerEvent" && !window.PointerEvent) POINTER.slice(MOUSE.length).forEach((name) => {
      set[name] = init[name];
    });
    for (const [name, value] of Object.entries(set)) Object.defineProperty(event, name, { configurable: true, value });
    return event;
  }
  function isTextBox(node) {
    return Boolean(node?.closest?.('textarea, select, [contenteditable=""], [contenteditable="true"], input:not([type=button], [type=submit], [type=reset], [type=image], [type=checkbox], [type=radio], [type=range])'));
  }
  function pathTo(node) {
    if (node === window) return "window";
    if (node === document) return "document";
    const steps = [];
    for (let at = node; at?.parentElement; at = at.parentElement) {
      if (at.id && document.querySelectorAll(`#${CSS_escape(at.id)}`).length === 1) return [`#${CSS_escape(at.id)}`, ...steps].join(" > ");
      steps.unshift(`${at.localName}:nth-child(${[...at.parentElement.children].indexOf(at) + 1})`);
    }
    return ["html", ...steps].join(" > ");
  }
  var CSS_escape = (id) => window.CSS?.escape ? window.CSS.escape(id) : id.replace(/[^\w-]/g, (c) => `\\${c}`);
  function find(path) {
    if (path === "window") return window;
    if (path === "document") return document;
    try {
      return document.querySelector(path);
    } catch {
      return null;
    }
  }

  // src/tape.js
  var VERSION = 1;
  var NOTE_LENGTH = 1e3;
  var FRAME_NAME = "jankback-replay";
  var runs = (list) => {
    const out = [];
    for (const n of list) {
      if (out.length && out.at(-2) === n) out[out.length - 1]++;
      else out.push(n, 1);
    }
    return out;
  };
  var unrun = (list) => {
    const out = [];
    for (let i = 0; i < list.length; i += 2) for (let k = 0; k < list[i + 1]; k++) out.push(list[i]);
    return out;
  };
  function follower(list) {
    let i = 0;
    let value;
    return (frame) => {
      while (i < list.length && list[i] <= frame) {
        value = list[i + 1];
        i += 2;
      }
      return value;
    };
  }
  var secondsAt = (tape, frame) => tape.times.slice(0, frame).reduce((a, b) => a + b, 0) / 1e5;
  function readTape(text) {
    let tape;
    try {
      tape = JSON.parse(text);
    } catch {
      throw new TapeError("not-json");
    }
    if (!tape || typeof tape !== "object" || !Number.isInteger(tape.jankback)) throw new TapeError("not-a-tape");
    if (tape.jankback !== VERSION) throw new TapeError("version");
    const lists = ["times", "inputs", "targets", "loads", "pending", "randoms", "marks", "risks", "view"];
    if (lists.some((name) => !Array.isArray(tape[name])) || typeof tape.draws !== "string" || typeof tape.page !== "string") throw new TapeError("damaged");
    if (!tape.times.length || !tape.times.every((n) => Number.isInteger(n) && n >= 0)) throw new TapeError("damaged");
    const frames = tape.randoms.reduce((sum, n, i) => sum + (i % 2 ? n : 0), 0);
    if (frames !== tape.times.length || tape.draws.split(" ").length !== tape.times.length) throw new TapeError("damaged");
    for (const name of ["reads", "watches", "env"]) if (!tape[name] || typeof tape[name] !== "object") throw new TapeError("damaged");
    if (tape.note !== void 0 && typeof tape.note !== "string") throw new TapeError("damaged");
    return tape;
  }
  var TapeError = class extends Error {
    constructor(code) {
      super(code);
      this.code = code;
    }
  };

  // src/record.js
  var STUCK = 3e3;
  var Recorder = class {
    running = true;
    #arrived = [];
    #targets = [];
    #times = [];
    #inputs = [];
    #loads = [];
    #randoms = [];
    #draws = [];
    #reads = {};
    #watches = {};
    #marks = [];
    #lastRead = {};
    #clock = 0;
    // hundredths of a millisecond
    /** @param {{ saveStorage?: boolean, late?: boolean, isOwn?(event: Event): boolean }} options */
    constructor({ saveStorage = false, late = false, isOwn = () => false } = {}) {
      this.seed = Math.floor(native.random() * 2 ** 32);
      this.epoch = native.dateNow.call(native.Date);
      this.isOwn = isOwn;
      this.view = [innerWidth, innerHeight, devicePixelRatio];
      this.world = new World({ seed: this.seed, epoch: this.epoch, arrived: (item) => this.#arrive(item) });
      const { world } = this;
      this.#storage(saveStorage);
      if (late) world.risk("late");
      this.#listen();
      shareSenses(world, (name, live) => this.#read(name, live), { synthetic: (kind, run) => ({ key: world.name(kind), done: (key) => this.#arrive({ key, size: null, run }) }) });
      holdLoading(world);
      noticeRisks(world);
      const start = () => native.raf((t) => {
        this.#begun = t;
        this.startedAt = native.now();
        world.started = true;
        this.#loop(t);
      });
      if (document.readyState === "complete") start();
      else window.addEventListener("load", () => native.setTimeout(start, 0), { once: true });
    }
    #begun = 0;
    get seconds() {
      return this.#clock / 1e5;
    }
    get frames() {
      return this.#times.length;
    }
    mark(text = "") {
      if (this.running) this.#marks.push([this.world.frame, "mark", String(text)]);
    }
    #loop = (t) => {
      native.raf(this.#loop);
      const clock = Math.max(this.#clock, Math.round((t - this.#begun) * 100));
      const frame = this.world.frame;
      const ready = this.#arrived;
      this.#arrived = [];
      for (const { key, size } of ready) this.#log(frame, key, size);
      if (this.running) this.#times.push(clock - this.#clock);
      this.#clock = clock;
      const sample = this.world.run(clock / 100, ready);
      if (!this.running) return;
      this.#randoms.push(sample.random);
      this.#draws.push(sample.draw);
      for (const [name, value] of Object.entries(sample.watch)) this.#keep(this.#watches, name, frame, value);
    };
    /** Everything waits for a frame, also what is ready before the page is. Otherwise a fast file would sometimes reach the
     *  game before its other scripts have run, and sometimes after. */
    #arrive(item) {
      this.#arrived.push(item);
      if (this.world.started) return;
      native.clearTimeout(this.#valve);
      this.#valve = native.setTimeout(() => this.#letGo(), STUCK);
    }
    #valve = 0;
    /** The page does not finish loading. It may be waiting for something we hold. */
    #letGo() {
      if (this.world.started) return;
      this.world.risk("slow-start");
      for (const item of this.#arrived.splice(0)) {
        this.#log(-1, item.key, item.size);
        item.run();
      }
    }
    #log(frame, key, size) {
      this.world.open.delete(key);
      if (this.running) this.#loads.push([frame, key, size]);
    }
    #read(name, live) {
      const { frame } = this.world;
      const last = this.#lastRead[name];
      if (last?.frame === frame) return last.value;
      const value = live();
      this.#lastRead[name] = { frame, value };
      if (this.running) this.#keep(this.#reads, name, frame, value);
      return value;
    }
    #keep(where, name, frame, value) {
      const list = where[name] ??= [];
      const same = list.length && (list.at(-1) === value || typeof value === "object" && JSON.stringify(list.at(-1)) === JSON.stringify(value));
      if (!same) list.push(frame, value);
    }
    #input(type, target, values) {
      if (!this.running) return;
      const path = pathTo(target);
      let i = this.#targets.indexOf(path);
      if (i < 0) i = this.#targets.push(path) - 1;
      this.#inputs.push([this.world.frame, type, i, values]);
    }
    #listen() {
      const on = (types, handler) => {
        for (const type of types) window.addEventListener(type, (event) => {
          if (event.isTrusted && !this.isOwn(event)) handler(event);
        }, { capture: true, passive: true });
      };
      on(INPUT_TYPES, (event) => {
        if (isTextBox(event.target) && isKey(event.type)) return void this.world.risk("textbox");
        this.#input(event.type, event.target, pack(event));
      });
      on(["blur", "focus"], (event) => {
        if (event.target === window) this.#input(event.type, window, []);
      });
      on(["visibilitychange"], () => this.#input("visibilitychange", document, [document.hidden]));
      on(["resize"], (event) => {
        if (event.target === window) this.#input("resize", window, [innerWidth, innerHeight, devicePixelRatio]);
      });
      for (const [type, name] of [["pointerlockchange", "pointerLockElement"], ["fullscreenchange", "fullscreenElement"]]) {
        on([type], (event) => this.#input(type, event.target, [document[name] ? pathTo(document[name]) : ""]));
      }
      on(["gamepadconnected", "gamepaddisconnected"], (event) => this.#input(event.type, window, [event.gamepad?.index ?? 0]));
      window.addEventListener("error", (event) => {
        if (event.message !== void 0 && event.target === window) this.#error(event.message);
      }, true);
      window.addEventListener("unhandledrejection", (event) => this.#error(event.reason?.message ?? event.reason), true);
    }
    #error(text) {
      if (this.running) this.#marks.push([this.world.frame, "error", String(text)]);
    }
    #storage(save) {
      let items = {};
      try {
        items = { ...localStorage };
        if (sessionStorage.length) this.world.risk("storage");
      } catch {
      }
      if (save) this.saved = items;
      else if (Object.keys(items).length) this.world.risk("storage");
    }
    /** Ends the recording. The game goes on. */
    stop() {
      this.running = false;
      const lateCode = performance.getEntriesByType?.("resource").some((r) => r.startTime > this.startedAt && /\.m?js($|\?)/.test(r.name));
      if (lateCode) this.world.risk("late-code");
      const search = new URLSearchParams(location.search);
      search.delete("jankback");
      const n = this.#draws.length;
      return {
        jankback: VERSION,
        made: new native.Date(this.epoch).toISOString(),
        page: location.pathname.split("/").at(-1) + (search.size ? `?${search}` : ""),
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
        draws: this.#draws.map((d) => d.toString(36)).join(" "),
        reads: this.#reads,
        watches: this.#watches,
        marks: this.#marks.map(([frame, ...rest]) => [Math.min(frame, n - 1), ...rest]),
        ...this.saved && { storage: this.saved },
        risks: [...this.world.risks]
      };
    }
  };
  function browser(ua = navigator.userAgent) {
    const [, name, version] = /(Edg|OPR|SamsungBrowser|Firefox|FxiOS|CriOS|Chrome)\/(\d+)/.exec(ua) ?? /(Version)\/(\d+).*Safari/.exec(ua) ?? [];
    return name ? `${{ Edg: "Edge", OPR: "Opera", FxiOS: "Firefox iOS", CriOS: "Chrome iOS", Version: "Safari", SamsungBrowser: "Samsung Internet" }[name] ?? name} ${version}` : "unknown";
  }

  // src/replay.js
  var Replay = class {
    /** The first difference of each sort: { kind, frame, name, was, now } */
    drift = [];
    errors = [];
    sample = null;
    #counts = {};
    #arrived = /* @__PURE__ */ new Map();
    #synthetic = /* @__PURE__ */ new Map();
    #wake = () => {
    };
    #nextInput = 0;
    #nextLoad = 0;
    #clock = 0;
    /** @param host {{ resize(width: number, height: number): void, patience?: number }} */
    constructor(tape, host2) {
      Object.assign(this, { tape, host: host2 });
      this.randoms = unrun(tape.randoms);
      this.draws = tape.draws.split(" ").map((d) => parseInt(d, 36));
      this.watched = Object.fromEntries(Object.entries(tape.watches).map(([name, list]) => [name, follower(list)]));
      this.expected = /* @__PURE__ */ new Set([...tape.loads.map(([, key]) => key), ...tape.pending]);
      const reads = Object.fromEntries(Object.entries(tape.reads).map(([name, list]) => [name, follower(list)]));
      this.world = new World({ seed: tape.seed, epoch: tape.epoch, arrived: (item) => this.#arrive(item) });
      const { world } = this;
      this.state = pretend(world, tape);
      this.#ignoreTheRealPlayer();
      shareSenses(world, (name, live) => {
        if (reads[name]) return reads[name](world.frame) ?? live();
        return live();
      }, { synthetic: (kind, run) => {
        const key = world.name(kind);
        this.#synthetic.set(key, run);
        return { key, done() {
        } };
      } });
      holdLoading(world);
      noticeRisks(world);
      const note = (text) => this.errors.push([world.frame, String(text)]);
      window.addEventListener("error", (event) => {
        if (event.message !== void 0 && event.target === window) note(event.message);
      }, true);
      window.addEventListener("unhandledrejection", (event) => note(event.reason?.message ?? event.reason), true);
      this.ready = new Promise((done) => {
        if (document.readyState === "complete") done();
        else window.addEventListener("load", () => native.setTimeout(done, 0), { once: true });
      });
    }
    get frame() {
      return this.world.frame;
    }
    get length() {
      return this.tape.times.length;
    }
    get driftedAt() {
      return this.drift.length ? Math.min(...this.drift.map((d) => d.frame)) : null;
    }
    driftCount(kind, name = "") {
      return this.#counts[`${kind} ${name}`] ?? 0;
    }
    /** @param {() => void} [look] called while the picture is still in the canvas
     *  @returns false when the tape is over */
    async step(look) {
      await this.ready;
      const { world, tape } = this;
      const frame = world.frame;
      if (frame >= this.length) return false;
      if (frame === 0) {
        this.#busy = true;
        await this.#deliver(-1, (item) => item.run());
        world.started = true;
      }
      while (tape.inputs[this.#nextInput]?.[0] === frame) {
        await this.#send(tape.inputs[this.#nextInput++]);
        await nextTask();
      }
      const downloads = [];
      await this.#deliver(frame, (item) => downloads.push(item));
      for (const [key, item] of this.#arrived) {
        if (this.expected.has(key)) continue;
        this.#arrived.delete(key);
        this.#differ("extra-load", frame, key, null, null);
        downloads.push(item);
      }
      this.#clock += tape.times[frame];
      this.sample = world.run(this.#clock / 100, downloads);
      this.#compare(frame, this.sample);
      look?.();
      await nextTask();
      return true;
    }
    async #deliver(frame, take) {
      const { loads } = this.tape;
      for (; loads[this.#nextLoad]?.[0] === frame; this.#nextLoad++) {
        const [, key, size] = loads[this.#nextLoad];
        const item = this.#synthetic.has(key) ? { run: this.#synthetic.get(key), size: null } : await this.#waitFor(key);
        this.#synthetic.delete(key);
        if (!item) {
          this.#differ("missing-load", Math.max(0, frame), key, null, null);
          continue;
        }
        this.world.open.delete(key);
        if (size !== null && item.size !== null && size !== item.size) this.#differ(size === -1 || item.size === -1 ? "load-result" : "load-size", Math.max(0, frame), key, size, item.size);
        take(item);
      }
    }
    #arrive(item) {
      this.#arrived.set(item.key, item);
      if (!this.world.started) this.#early();
      this.#wake();
    }
    #busy = false;
    #early() {
      if (this.#busy) return;
      const { loads } = this.tape;
      while (loads[this.#nextLoad]?.[0] === -1 && this.#arrived.has(loads[this.#nextLoad][1])) {
        const [, key, size] = loads[this.#nextLoad++];
        const item = this.#arrived.get(key);
        this.#arrived.delete(key);
        this.world.open.delete(key);
        if (size !== null && item.size !== null && size !== item.size) this.#differ("load-size", 0, key, size, item.size);
        item.run();
      }
    }
    /** Not asked for: give up at once. Asked for: give the download time. */
    async #waitFor(key) {
      const start = native.now();
      const end = start + (this.host.patience ?? 15e3);
      while (!this.#arrived.has(key)) {
        if (!this.world.open.has(key) && (this.world.started || native.now() > start + 1e3)) return null;
        const left = end - native.now();
        if (left <= 0) return null;
        let timer;
        await new Promise((done) => {
          this.#wake = done;
          timer = native.setTimeout(done, Math.min(left, 250));
        });
        native.clearTimeout(timer);
      }
      const item = this.#arrived.get(key);
      this.#arrived.delete(key);
      return item;
    }
    async #send([frame, type, index, values]) {
      const { state, world, host: host2 } = this;
      const path = this.tape.targets[index];
      const target = find(path);
      if (!target) return this.#differ("missing-target", frame, `${type} \u2192 ${path}`, null, null);
      if (INPUT_TYPES.includes(type)) return void world.send(target, unpack(type, values, target));
      if (type === "resize") {
        const [width, height, ratio] = values;
        state.ratio = ratio;
        host2.resize(width, height);
        for (let i = 0; i < 100 && (innerWidth !== width || innerHeight !== height); i++) await new Promise((done) => native.setTimeout(done, 10));
        if (innerWidth !== width || innerHeight !== height) this.#differ("window", frame, "", `${width}\xD7${height}`, `${innerWidth}\xD7${innerHeight}`);
      }
      if (type === "blur" || type === "focus") state.focused = type === "focus";
      if (type === "visibilitychange") state.hidden = values[0];
      if (type === "pointerlockchange") state.pointerLockElement = values[0] ? find(values[0]) : null;
      if (type === "fullscreenchange") state.fullscreenElement = values[0] ? find(values[0]) : null;
      const event = new Event(type, { bubbles: !/^(blur|focus|resize)$/.test(type) });
      if (type.startsWith("gamepad")) Object.defineProperty(event, "gamepad", { value: navigator.getGamepads?.()[values[0]] ?? { index: values[0] } });
      world.send(target, event);
    }
    #ignoreTheRealPlayer() {
      const types = [...INPUT_TYPES, "blur", "focus", "visibilitychange", "resize", "pointerlockchange", "fullscreenchange", "gamepadconnected", "gamepaddisconnected"];
      for (const type of types) {
        window.addEventListener(type, (event) => {
          if (event.isTrusted && !this.world.ours.has(event)) event.stopImmediatePropagation();
        }, true);
      }
    }
    get sameGpu() {
      return !this.tape.env.gpu || !this.world.drawing.gpu || this.tape.env.gpu === this.world.drawing.gpu;
    }
    #compare(frame, sample) {
      if (sample.random !== this.randoms[frame]) this.#differ("random", frame, "", this.randoms[frame], sample.random);
      if (this.sameGpu && sample.draw !== this.draws[frame]) this.#differ("draw", frame, "", null, null);
      this.was = {};
      for (const [name, follow] of Object.entries(this.watched)) {
        const was = this.was[name] = follow(frame);
        const now = sample.watch[name];
        if (was !== now && was !== void 0) this.#differ("watch", frame, name, was, now ?? null);
      }
    }
    #differ(kind, frame, name, was, now) {
      const id = `${kind} ${kind === "watch" ? name : ""}`;
      this.#counts[id] = (this.#counts[id] ?? 0) + 1;
      if (this.#counts[id] === 1 || kind.includes("load")) this.drift.push({ kind, frame, name, was, now });
    }
    /** What the player page shows once the tape has run. */
    report() {
      const { tape, world } = this;
      const env = { browser: browser(), language: navigator.language, zone: Intl.DateTimeFormat().resolvedOptions().timeZone };
      const recorded = tape.marks.filter(([, kind]) => kind === "error");
      return {
        frame: this.frame,
        drift: [...this.drift].sort((a, b) => a.frame - b.frame),
        driftedAt: this.driftedAt,
        risks: [.../* @__PURE__ */ new Set([...tape.risks, ...world.risks])],
        comparesDrawing: this.sameGpu,
        differences: Object.keys(env).filter((name) => env[name] !== tape.env[name]).map((name) => ({ name, was: tape.env[name], now: env[name] })),
        errors: recorded.filter(([frame]) => frame < this.frame).map(([frame, , text]) => ({ frame, text, again: this.errors.some(([f, t]) => f === frame && t === text) })),
        newErrors: this.errors.filter(([frame, text]) => !recorded.some(([f, , t]) => f === frame && t === text)).map(([frame, text]) => ({ frame, text }))
      };
    }
  };

  // src/text.js
  var en = {
    // on the game's page
    recording: "Recording",
    mark: "It broke!",
    marked: "Noted",
    save: "Save",
    saved: (file) => `Saved ${file}. Send this file to the developer.`,
    what: "What went wrong? What did you expect?",
    saveFile: "Save the file",
    share: "Send it\u2026",
    shared: "Sent. Thank you!",
    privacy: "Records your keys, pointer, touches and gamepad, and when each frame ran. Not your screen, your sound, or text you type into boxes.",
    // the player page
    title: "jankback",
    open: "Drop a recording here, or choose a file",
    choose: "Choose a file",
    page: "Game page",
    load: "Open",
    another: "Another recording",
    play: "Play",
    pause: "Pause",
    back: "One frame back",
    next: "One frame on",
    speed: "Speed",
    nextMark: "Next mark",
    frame: (n, all, s2) => `Frame ${n} of ${all} \xB7 ${s2} s`,
    working: (n) => `Running the game again to frame ${n}\u2026`,
    picture: (n) => `This is a kept picture. The running game is at frame ${n}.`,
    rerun: "Run the game to here",
    lanes: { marks: "Marks", input: "Input", time: "Frame time", loads: "Files" },
    same: "No difference so far. The replay matches the recording.",
    notYet: "Press play. Differences from the recording will be listed here.",
    drifted: (n) => `From frame ${n} on, this is not the same run any more`,
    since: "What you see after that frame may not be what the player saw.",
    drift: {
      random: (d) => `Random numbers asked for: ${d.was} when recorded, ${d.now} now`,
      draw: () => "The game drew something else",
      watch: (d) => `${d.name} was ${d.was} when recorded and is ${d.now} now`,
      "extra-load": (d) => `Asked for \u201C${d.name}\u201D, which the recording never received`,
      "missing-load": (d) => `\u201C${d.name}\u201D did not arrive this time`,
      "load-size": (d) => `\u201C${d.name}\u201D changed size: ${d.was} \u2192 ${d.now}`,
      "load-result": (d) => `\u201C${d.name}\u201D ${d.was === -1 ? "failed when recorded, but loads now" : "loaded when recorded, but fails now"}`,
      "missing-target": (d) => `The player\u2019s input had nowhere to go: ${d.name}`,
      window: (d) => `The window should be ${d.was} but is ${d.now}`
    },
    risksTitle: "Things that can make a replay differ",
    risk: {
      late: "jankback was not the first script on the page, so the start of the game is not covered",
      "slow-start": "The page took long to load, so some files were handed over before the first frame",
      "late-code": "The game loaded more code while running, and the moment it arrives is not controlled",
      worker: "Uses a Worker, which runs on its own time",
      worklet: "Uses an AudioWorklet, which runs on its own time",
      network: "Talks to a server. The answers are not in the recording",
      message: "Uses a MessageChannel, which runs on its own time",
      indexeddb: "Reads a browser database, which is not in the recording",
      storage: "The player had saved data, which is not in the recording",
      textbox: "The player typed into a text box, which is never recorded",
      media: "Plays a video or sound element, which runs on its own time",
      webgpu: "Draws with WebGPU, which is not compared"
    },
    differs: { browser: "Browser", language: "Language", zone: "Time zone" },
    noDrawing: "Different graphics card: drawing is not compared, everything else is",
    errors: "Errors",
    again: "happened again at the same frame",
    notAgain: "did not happen this time",
    fresh: "new, not in the recording",
    says: "The tester says",
    moments: "Go to",
    watches: "Watched values",
    was: "Recorded",
    now: "Now",
    bad: { "not-json": "This file is not a recording.", "not-a-tape": "This file is not a jankback recording.", version: "This recording is from another version of jankback.", damaged: "This recording is damaged.", file: "Open this page through a local web server. Browsers do not let a page opened from the disk look into another one.", page: "The game page must be on the same site as this player.", "no-game": "That page opened, but jankback is not on it. Is the script tag there, and is this the right page?" },
    mark_: "Mark",
    error: "Error"
  };
  var zh = {
    recording: "\u9304\u88FD\u4E2D",
    mark: "\u58DE\u6389\u4E86\uFF01",
    marked: "\u8A18\u4E0B\u4E86",
    save: "\u5B58\u6A94",
    saved: (file) => `\u5DF2\u5B58\u6210 ${file}\uFF0C\u628A\u9019\u500B\u6A94\u6848\u50B3\u7D66\u958B\u767C\u8005\u3002`,
    what: "\u51FA\u4E86\u4EC0\u9EBC\u554F\u984C\uFF1F\u4F60\u539F\u672C\u4EE5\u70BA\u6703\u600E\u6A23\uFF1F",
    saveFile: "\u5B58\u6210\u6A94\u6848",
    share: "\u50B3\u51FA\u53BB\u2026",
    shared: "\u50B3\u51FA\u53BB\u4E86\uFF0C\u8B1D\u8B1D\uFF01",
    privacy: "\u6703\u8A18\u9304\u4F60\u7684\u6309\u9375\u3001\u6E38\u6A19\u3001\u89F8\u63A7\u3001\u624B\u628A\uFF0C\u4EE5\u53CA\u6BCF\u4E00\u683C\u756B\u9762\u57F7\u884C\u7684\u6642\u9593\u3002\u4E0D\u6703\u8A18\u9304\u756B\u9762\u3001\u8072\u97F3\uFF0C\u6216\u4F60\u5728\u8F38\u5165\u6846\u88E1\u6253\u7684\u5B57\u3002",
    title: "jankback",
    open: "\u628A\u9304\u88FD\u6A94\u62D6\u5230\u9019\u88E1\uFF0C\u6216\u9078\u64C7\u6A94\u6848",
    choose: "\u9078\u64C7\u6A94\u6848",
    page: "\u904A\u6232\u9801\u9762",
    load: "\u958B\u555F",
    another: "\u63DB\u4E00\u500B\u9304\u88FD\u6A94",
    play: "\u64AD\u653E",
    pause: "\u66AB\u505C",
    back: "\u9000\u4E00\u683C",
    next: "\u9032\u4E00\u683C",
    speed: "\u901F\u5EA6",
    nextMark: "\u4E0B\u4E00\u500B\u6A19\u8A18",
    frame: (n, all, s2) => `\u7B2C ${n} \u683C\uFF0C\u5171 ${all} \u683C \xB7 ${s2} \u79D2`,
    working: (n) => `\u6B63\u5728\u91CD\u65B0\u57F7\u884C\u904A\u6232\u5230\u7B2C ${n} \u683C\u2026`,
    picture: (n) => `\u9019\u662F\u7559\u4E0B\u4F86\u7684\u756B\u9762\uFF0C\u57F7\u884C\u4E2D\u7684\u904A\u6232\u5728\u7B2C ${n} \u683C\u3002`,
    rerun: "\u8B93\u904A\u6232\u91CD\u65B0\u57F7\u884C\u5230\u9019\u88E1",
    lanes: { marks: "\u6A19\u8A18", input: "\u64CD\u4F5C", time: "\u6BCF\u683C\u6642\u9593", loads: "\u6A94\u6848" },
    same: "\u5230\u76EE\u524D\u70BA\u6B62\u6C92\u6709\u5DEE\u7570\uFF0C\u91CD\u64AD\u548C\u9304\u88FD\u6642\u4E00\u81F4\u3002",
    notYet: "\u6309\u4E0B\u64AD\u653E\u5F8C\uFF0C\u548C\u9304\u88FD\u6642\u7684\u5DEE\u7570\u6703\u5217\u5728\u9019\u88E1\u3002",
    drifted: (n) => `\u5F9E\u7B2C ${n} \u683C\u8D77\uFF0C\u548C\u9304\u88FD\u6642\u5DF2\u7D93\u4E0D\u4E00\u6A23`,
    since: "\u9019\u4E00\u683C\u4E4B\u5F8C\u770B\u5230\u7684\uFF0C\u4E0D\u4E00\u5B9A\u662F\u73A9\u5BB6\u7576\u6642\u770B\u5230\u7684\u3002",
    drift: {
      random: (d) => `\u53D6\u7528\u4E82\u6578\u7684\u6B21\u6578\uFF1A\u9304\u88FD\u6642 ${d.was} \u6B21\uFF0C\u73FE\u5728 ${d.now} \u6B21`,
      draw: () => "\u904A\u6232\u756B\u51FA\u4F86\u7684\u6771\u897F\u4E0D\u4E00\u6A23",
      watch: (d) => `${d.name} \u9304\u88FD\u6642\u662F ${d.was}\uFF0C\u73FE\u5728\u662F ${d.now}`,
      "extra-load": (d) => `\u8981\u6C42\u4E86\u300C${d.name}\u300D\uFF0C\u9304\u88FD\u6642\u6C92\u6709\u6536\u5230\u904E\u9019\u500B\u6A94\u6848`,
      "missing-load": (d) => `\u300C${d.name}\u300D\u9019\u6B21\u6C92\u6709\u8F09\u5165`,
      "load-size": (d) => `\u300C${d.name}\u300D\u7684\u5927\u5C0F\u8B8A\u4E86\uFF1A${d.was} \u2192 ${d.now}`,
      "load-result": (d) => `\u300C${d.name}\u300D${d.was === -1 ? "\u9304\u88FD\u6642\u8F09\u5165\u5931\u6557\uFF0C\u73FE\u5728\u6210\u529F" : "\u9304\u88FD\u6642\u8F09\u5165\u6210\u529F\uFF0C\u73FE\u5728\u5931\u6557"}`,
      "missing-target": (d) => `\u73A9\u5BB6\u7684\u64CD\u4F5C\u627E\u4E0D\u5230\u5C0D\u8C61\uFF1A${d.name}`,
      window: (d) => `\u8996\u7A97\u61C9\u8A72\u662F ${d.was}\uFF0C\u5BE6\u969B\u662F ${d.now}`
    },
    risksTitle: "\u53EF\u80FD\u8B93\u91CD\u64AD\u4E0D\u4E00\u81F4\u7684\u56E0\u7D20",
    risk: {
      late: "jankback \u4E0D\u662F\u9801\u9762\u4E0A\u7B2C\u4E00\u500B\u57F7\u884C\u7684\u7A0B\u5F0F\uFF0C\u904A\u6232\u525B\u958B\u59CB\u7684\u90E8\u5206\u6C92\u6709\u6DB5\u84CB\u5230",
      "slow-start": "\u9801\u9762\u8F09\u5165\u592A\u4E45\uFF0C\u6709\u4E9B\u6A94\u6848\u5728\u7B2C\u4E00\u683C\u4E4B\u524D\u5C31\u5148\u4EA4\u7D66\u904A\u6232\u4E86",
      "late-code": "\u904A\u6232\u57F7\u884C\u4E2D\u53C8\u8F09\u5165\u4E86\u7A0B\u5F0F\u78BC\uFF0C\u8F09\u5165\u5B8C\u6210\u7684\u6642\u9593\u9EDE\u4E0D\u53D7\u63A7\u5236",
      worker: "\u7528\u4E86 Worker\uFF0C\u5B83\u7167\u81EA\u5DF1\u7684\u6642\u9593\u57F7\u884C",
      worklet: "\u7528\u4E86 AudioWorklet\uFF0C\u5B83\u7167\u81EA\u5DF1\u7684\u6642\u9593\u57F7\u884C",
      network: "\u6703\u548C\u4F3A\u670D\u5668\u6E9D\u901A\uFF0C\u56DE\u61C9\u4E0D\u5728\u9304\u88FD\u6A94\u88E1",
      message: "\u7528\u4E86 MessageChannel\uFF0C\u5B83\u7167\u81EA\u5DF1\u7684\u6642\u9593\u57F7\u884C",
      indexeddb: "\u6703\u8B80\u700F\u89BD\u5668\u8CC7\u6599\u5EAB\uFF0C\u5167\u5BB9\u4E0D\u5728\u9304\u88FD\u6A94\u88E1",
      storage: "\u73A9\u5BB6\u7576\u6642\u6709\u5B58\u6A94\u8CC7\u6599\uFF0C\u4E0D\u5728\u9304\u88FD\u6A94\u88E1",
      textbox: "\u73A9\u5BB6\u5728\u8F38\u5165\u6846\u6253\u4E86\u5B57\uFF0C\u9019\u4E9B\u5B57\u4E0D\u6703\u88AB\u8A18\u9304",
      media: "\u6703\u64AD\u653E\u5F71\u7247\u6216\u8072\u97F3\u5143\u7D20\uFF0C\u5B83\u5011\u7167\u81EA\u5DF1\u7684\u6642\u9593\u57F7\u884C",
      webgpu: "\u7528 WebGPU \u7E6A\u5716\uFF0C\u4E0D\u6703\u6BD4\u5C0D"
    },
    differs: { browser: "\u700F\u89BD\u5668", language: "\u8A9E\u8A00", zone: "\u6642\u5340" },
    noDrawing: "\u986F\u793A\u5361\u4E0D\u540C\uFF1A\u4E0D\u6BD4\u5C0D\u7E6A\u5716\uFF0C\u5176\u4ED6\u9805\u76EE\u7167\u5E38\u6BD4\u5C0D",
    errors: "\u932F\u8AA4",
    again: "\u5728\u540C\u4E00\u683C\u518D\u6B21\u767C\u751F",
    notAgain: "\u9019\u6B21\u6C92\u6709\u767C\u751F",
    fresh: "\u65B0\u7684\u932F\u8AA4\uFF0C\u9304\u88FD\u6642\u6C92\u6709",
    says: "\u6E2C\u8A66\u8005\u8AAA",
    moments: "\u8DF3\u5230",
    watches: "\u76E3\u770B\u7684\u6578\u503C",
    was: "\u9304\u88FD\u6642",
    now: "\u73FE\u5728",
    bad: { "not-json": "\u9019\u500B\u6A94\u6848\u4E0D\u662F\u9304\u88FD\u6A94\u3002", "not-a-tape": "\u9019\u500B\u6A94\u6848\u4E0D\u662F jankback \u7684\u9304\u88FD\u6A94\u3002", version: "\u9019\u500B\u9304\u88FD\u6A94\u4F86\u81EA\u4E0D\u540C\u7248\u672C\u7684 jankback\u3002", damaged: "\u9019\u500B\u9304\u88FD\u6A94\u5DF2\u640D\u58DE\u3002", file: "\u8ACB\u900F\u904E\u672C\u6A5F\u7DB2\u9801\u4F3A\u670D\u5668\u958B\u555F\u9019\u500B\u9801\u9762\u3002\u76F4\u63A5\u5F9E\u786C\u789F\u958B\u555F\u6642\uFF0C\u700F\u89BD\u5668\u4E0D\u5141\u8A31\u9801\u9762\u8B80\u53D6\u53E6\u4E00\u500B\u9801\u9762\u3002", page: "\u904A\u6232\u9801\u9762\u5FC5\u9808\u548C\u9019\u500B\u64AD\u653E\u5668\u5728\u540C\u4E00\u500B\u7DB2\u7AD9\u3002", "no-game": "\u9801\u9762\u958B\u4E86\uFF0C\u4F46\u4E0A\u9762\u6C92\u6709 jankback\u3002script \u6A19\u7C64\u52A0\u4E86\u55CE\uFF1F\u9801\u9762\u5C0D\u55CE\uFF1F" },
    mark_: "\u6A19\u8A18",
    error: "\u932F\u8AA4"
  };
  var pickText = (lang = new URLSearchParams(location.search).get("lang") ?? navigator.language) => /^zh/i.test(lang) ? zh : en;

  // src/overlay.js
  var STYLE = `
  :host { all: initial; position: fixed; top: 8px; right: 8px; z-index: 2147483647; font: 14px/1.4 system-ui, sans-serif; }
  div { display: flex; gap: 8px; align-items: center; padding: 6px 6px 6px 12px; border-radius: 8px; background: #17191dee; color: #f4f1ea; max-width: min(90vw, 420px); }
  button { font: inherit; color: inherit; background: #3a3f48; border: 0; border-radius: 6px; padding: 6px 12px; min-height: 32px; cursor: pointer; }
  button:first-of-type { background: #b3372b; }
  button:focus-visible { outline: 2px solid #f4f1ea; outline-offset: 2px; }
  textarea { font: inherit; color: inherit; background: #0f1013; border: 1px solid #5a606b; border-radius: 6px; padding: 8px; width: 100%; height: 72px; resize: vertical; box-sizing: border-box; }
  .ask { flex-wrap: wrap; padding: 12px; width: 340px; }
  .ask label, .ask span { flex: 1 1 100%; }
  textarea:focus-visible { outline: 2px solid #f4f1ea; outline-offset: 1px; }
  span { font-variant-numeric: tabular-nums; }
`;
  function showOverlay(recorder, host2, download = downloadFile) {
    const text = pickText();
    const root = host2.attachShadow({ mode: "open" });
    const make = (name, content = "") => Object.assign(native.createElement.call(document, name), { textContent: content });
    const bar = make("div");
    bar.title = text.privacy;
    const status = make("span", text.recording);
    status.setAttribute("role", "status");
    const mark = make("button", text.mark);
    const save = make("button", text.save);
    mark.title = "F9";
    save.title = "F8";
    bar.append(status, mark, save);
    root.append(make("style", STYLE), bar);
    let note = 0;
    const onMark = () => {
      if (!recorder.running) return;
      recorder.mark();
      status.textContent = text.marked;
      note = recorder.seconds + 1;
    };
    let finish;
    const onSave = () => {
      if (!recorder.running) return void finish?.();
      const tape = recorder.stop();
      const name = `jankback-${tape.made.slice(0, 19).replace(/[T:]/g, "-")}.json`;
      const words = make("textarea");
      words.maxLength = NOTE_LENGTH;
      words.id = "note";
      const label = make("label", text.what);
      label.htmlFor = "note";
      const keep = make("button", text.saveFile);
      keep.title = "F8";
      const content = () => JSON.stringify({ ...tape, ...words.value.trim() && { note: words.value.trim() } });
      const stay = (event) => event.preventDefault();
      window.addEventListener("beforeunload", stay);
      const done = (message) => {
        window.removeEventListener("beforeunload", stay);
        status.textContent = message;
      };
      finish = () => {
        download(name, content());
        done(text.saved(name));
      };
      keep.addEventListener("click", finish);
      const buttons = [keep];
      if (canShare(name)) {
        const share = make("button", text.share);
        share.addEventListener("click", () => {
          navigator.share({ files: [asFile(name, content())] }).then(() => done(text.shared), (error) => {
            if (error.name !== "AbortError") finish();
          });
        });
        buttons.unshift(share);
      }
      status.textContent = "";
      bar.className = "ask";
      bar.replaceChildren(label, words, ...buttons, status);
      words.focus();
    };
    mark.addEventListener("click", onMark);
    save.addEventListener("click", onSave);
    const tick = () => {
      if (!recorder.running) return;
      if (recorder.seconds >= note) status.textContent = `${text.recording} ${Math.floor(recorder.seconds / 60)}:${String(Math.floor(recorder.seconds % 60)).padStart(2, "0")}`;
      native.setTimeout(tick, 250);
    };
    tick();
    const place = () => document.documentElement.append(host2);
    if (document.body) place();
    else document.addEventListener("DOMContentLoaded", place, { once: true });
    return { onMark, onSave };
  }
  var asFile = (name, content) => new File([content], name.replace(/json$/, "txt"), { type: "text/plain" });
  function canShare(name) {
    try {
      return Boolean(navigator.canShare?.({ files: [asFile(name, "{}")] }));
    } catch {
      return false;
    }
  }
  function downloadFile(name, content) {
    const link = native.createElement.call(document, "a");
    link.href = URL.createObjectURL(new Blob([content], { type: "application/json" }));
    link.download = name;
    link.click();
    native.setTimeout(() => URL.revokeObjectURL(link.href), 1e4);
  }

  // src/session.js
  var KEEP = 120;
  var LONG_EDGE = 640;
  var Session = class {
    /** The frame on show; 0 is before the first one. */
    at = 0;
    playing = false;
    busy = false;
    speed = 1;
    pictures = /* @__PURE__ */ new Map();
    #goal = 0;
    #owed = 0;
    #last = 0;
    /** @param {{ tape: object, address: string, stage: HTMLElement, changed(): void }} options */
    constructor(options) {
      Object.assign(this, options);
    }
    get length() {
      return this.tape.times.length;
    }
    get head() {
      return this.replay?.frame ?? 0;
    }
    async open() {
      this.replay = null;
      this.iframe?.remove();
      const iframe = this.iframe = document.createElement("iframe");
      const size = (w, h3) => {
        iframe.width = w;
        iframe.height = h3;
        this.resized?.(w, h3);
      };
      window.__jankbackHost = { tape: this.tape, resize: size };
      iframe.name = FRAME_NAME;
      iframe.title = "game";
      iframe.tabIndex = -1;
      size(...this.tape.view);
      const loaded = new Promise((done) => iframe.addEventListener("load", done, { once: true }));
      iframe.src = this.address;
      this.stage.append(iframe);
      await loaded;
      this.replay = iframe.contentWindow?.jankback?.replay ?? null;
      if (!this.replay) throw new Error("no-game");
    }
    /** Shows a frame, running the game as far as needed. */
    seek(frame, { live = false } = {}) {
      this.#goal = Math.max(live ? 1 : 0, Math.min(this.length, Math.round(frame) || 0));
      if (!live && !this.busy && this.pictures.has(this.#goal) && this.#goal < this.head) {
        this.at = this.#goal;
        this.changed();
        return Promise.resolve();
      }
      if (live && this.#goal < this.head) this.#again = true;
      return this.#work();
    }
    #again = false;
    #working = Promise.resolve();
    #work() {
      if (this.busy) return this.#working;
      this.busy = true;
      this.#working = this.#pump().finally(() => {
        this.busy = false;
        this.changed();
      });
      return this.#working;
    }
    async #pump() {
      let shown = performance.now();
      for (; ; ) {
        if (this.#goal < this.head && (this.#again || !this.pictures.has(this.#goal))) {
          this.#again = false;
          this.pictures.clear();
          await this.open();
          continue;
        }
        this.#again = false;
        if (this.#goal <= this.head || this.closed) break;
        const near = this.#goal - this.head <= KEEP;
        if (!await this.replay.step(near ? () => this.#keepPicture() : void 0)) break;
        if (performance.now() - shown > 80) {
          shown = performance.now();
          this.changed();
        }
      }
      this.at = this.#goal;
    }
    #keepPicture() {
      const { contentDocument } = this.iframe;
      let from = null;
      for (const canvas of contentDocument.querySelectorAll("canvas")) if (!from || canvas.width * canvas.height > from.width * from.height) from = canvas;
      if (!from?.width || !from.height) return;
      const scale = Math.min(1, LONG_EDGE / Math.max(from.width, from.height));
      const picture = document.createElement("canvas");
      picture.width = Math.round(from.width * scale);
      picture.height = Math.round(from.height * scale);
      const to = picture.getContext("2d");
      if (!to) return;
      this.replay.world.drawing.quietly(() => to.drawImage(from, 0, 0, picture.width, picture.height));
      this.pictures.set(this.head, picture);
      this.pictures.delete(this.head - KEEP);
    }
    play() {
      if (this.at >= this.length) this.at = 0;
      this.playing = true;
      this.#owed = 0;
      this.#last = performance.now();
      const beat = async () => {
        if (!this.playing) return;
        const now = performance.now();
        if (!this.busy) {
          this.#owed = Math.min(this.#owed + (now - this.#last) * this.speed, 250);
          let to = this.at;
          while (to < this.length && this.#owed >= this.tape.times[to] / 100) this.#owed -= this.tape.times[to++] / 100;
          if (to > this.at) await this.seek(to);
          if (this.at >= this.length) this.pause();
        }
        this.#last = now;
        requestAnimationFrame(() => beat().catch((error) => this.failed?.(error)));
      };
      beat().catch((error) => this.failed?.(error));
      this.changed();
    }
    pause() {
      this.playing = false;
      this.changed();
    }
    close() {
      this.closed = true;
      this.playing = false;
    }
  };

  // src/player.css
  var player_default = ':root { color-scheme: dark; --ground: #16181c; --panel: #1e2126; --line: #343941; --ink: #ece8df; --quiet: #a5a49d; --input: #7fb3d5; --time: #6f7681; --load: #8fbf8f; --bad: #ef8a6f; }\n* { box-sizing: border-box; }\n[hidden] { display: none !important; }\nbody { margin: 0; background: var(--ground); color: var(--ink); font: 15px/1.5 system-ui, "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", sans-serif; }\nbutton, select, input { font: inherit; color: inherit; background: var(--panel); border: 1px solid var(--line); border-radius: 6px; padding: 6px 12px; min-height: 36px; }\nbutton { cursor: pointer; white-space: nowrap; }\nbutton:hover:not(:disabled) { border-color: var(--quiet); }\nbutton:disabled { opacity: .4; cursor: default; }\n:focus-visible { outline: 2px solid var(--input); outline-offset: 2px; }\n.welcome { max-width: 520px; margin: 12vh auto; padding: 0 20px; }\n.welcome h1 { font-size: 28px; margin: 0 0 8px; }\n.welcome input[type=file] { width: 100%; padding: 28px 16px; border-style: dashed; height: auto; }\n.welcome form { display: grid; gap: 6px; margin-top: 20px; }\n.problem { color: var(--bad); }\n.player { display: grid; grid-template-columns: minmax(0, 1fr) 320px; gap: 16px; padding: 16px; }\n.view { min-width: 0; }\n.frame { position: relative; display: grid; justify-items: center; }\n.stage { overflow: hidden; background: #000; max-width: 100%; }\n.stage iframe { border: 0; display: block; transform-origin: 0 0; pointer-events: none; }\n.old { position: absolute; inset: 0; display: grid; place-items: center; background: var(--ground); }\n.old canvas { max-width: 100%; max-height: 100%; }\n.picture-note { color: var(--quiet); text-align: center; }\naside { overflow-wrap: anywhere; font-size: 14px; }\naside h2 { font-size: 16px; line-height: 1.35; margin: 0 0 8px; }\naside h3 { font-size: 14px; margin: 18px 0 4px; }\naside p { margin: 0 0 8px; color: var(--quiet); }\naside h3:first-child { margin-top: 0; }\nblockquote { margin: 0 0 16px; padding: 8px 12px; border-left: 3px solid var(--input); background: var(--panel); white-space: pre-wrap; font-size: 15px; }\naside .moments { list-style: none; padding: 0; margin-bottom: 18px; display: grid; gap: 4px; max-height: 240px; overflow: auto; }\n.moments button { width: 100%; text-align: left; white-space: normal; overflow-wrap: anywhere; padding: 4px 10px; }\naside ul { margin: 0; padding-left: 18px; }\n.bad { color: var(--bad); }\ntable { border-collapse: collapse; width: 100%; font-variant-numeric: tabular-nums; }\nth, td { text-align: left; font-weight: 400; padding: 3px 8px 3px 0; border-bottom: 1px solid var(--line); }\nth { color: var(--quiet); }\n.desk { grid-column: 1 / -1; }\n.controls { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 12px; }\n.play { min-width: 72px; background: var(--ink); color: var(--ground); }\n.where { font-variant-numeric: tabular-nums; }\n.another { margin-left: auto; }\n.lanes { position: relative; display: grid; grid-template-columns: 96px minmax(0, 1fr); gap: 3px 8px; cursor: pointer; touch-action: none; user-select: none; }\n.lanes span { color: var(--quiet); font-size: 12px; line-height: 20px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.lanes svg { width: 100%; height: 20px; background: var(--panel); display: block; }\n.input rect { fill: var(--input); }\n.time path { fill: var(--time); }\n.loads rect { fill: var(--load); }\n.marks rect { fill: var(--ink); }\n.marks .error { fill: var(--bad); }\n.track { position: absolute; inset: 0 0 0 104px; pointer-events: none; }\n.head { position: absolute; top: -4px; bottom: -4px; width: 2px; margin-left: -1px; background: var(--ink); }\n.lost { position: absolute; top: 0; bottom: 0; right: 0; background: repeating-linear-gradient(135deg, #ef8a6f44 0 4px, transparent 4px 9px); border-left: 1px solid var(--bad); }\n@media (max-width: 760px) { .player { grid-template-columns: minmax(0, 1fr); } .desk { order: 2; } aside { order: 3; } }\n';

  // src/player.js
  var SVG = "http://www.w3.org/2000/svg";
  var h2 = (name, props = {}, ...children) => {
    const element = document.createElement(name);
    for (const [key, value] of Object.entries(props)) {
      if (key.startsWith("on")) element.addEventListener(key.slice(2), value);
      else if (key in element && key !== "role") element[key] = value;
      else element.setAttribute(key, value);
    }
    element.append(...children.filter((c) => c !== null && c !== void 0));
    return element;
  };
  var s = (name, props) => {
    const e = document.createElementNS(SVG, name);
    for (const [k, v] of Object.entries(props)) e.setAttribute(k, v);
    return e;
  };
  function openPlayer(root) {
    const text = pickText();
    document.documentElement.lang = text === pickText("zh") ? "zh-Hant" : "en";
    document.title = text.title;
    root.append(h2("style", { textContent: player_default }));
    const main = h2("main");
    root.append(main);
    const player = { session: null, take, ready: Promise.resolve() };
    window.addEventListener("dragover", (event) => event.preventDefault());
    window.addEventListener("drop", (event) => {
      event.preventDefault();
      void takeFile(event.dataTransfer.files[0]);
    });
    welcome();
    return player;
    function welcome(problem = "", tape = null, page = tape?.page ?? "") {
      player.session?.close();
      player.session = null;
      const file = h2("input", { type: "file", accept: ".json,.txt,application/json,text/plain", id: "file", onchange: () => void takeFile(file.files[0]) });
      const address = h2("input", { type: "text", id: "page", value: page, spellcheck: false });
      main.className = "welcome";
      main.replaceChildren(
        h2("h1", { textContent: text.title }),
        h2("p", {}, h2("label", { htmlFor: "file", textContent: text.open })),
        file,
        ...tape ? [h2(
          "form",
          { onsubmit: (event) => {
            event.preventDefault();
            void take(tape, address.value);
          } },
          h2("label", { htmlFor: "page", textContent: text.page }),
          address,
          h2("button", { textContent: text.load })
        )] : [],
        h2("p", { role: "alert", className: "problem", textContent: problem })
      );
    }
    async function takeFile(file) {
      if (file) await take(await file.text());
    }
    async function take(given, page) {
      let tape;
      try {
        tape = typeof given === "string" ? readTape(given) : given;
        if (location.protocol === "file:") throw new TapeError("file");
        const address = new URL(page ?? tape.page, new URL(".", location.href));
        if (address.origin !== location.origin || !/^https?:$/.test(address.protocol)) throw new TapeError("page");
        await show(tape, address.href);
      } catch (error) {
        welcome(text.bad[error.code ?? error.message] ?? String(error), tape, page);
      }
    }
    async function show(tape, address) {
      const stage = h2("div", { className: "stage" });
      const session = player.session = new Session({ tape, address, stage, changed: () => update() });
      const inputs = heldKeys(tape);
      const watched = Object.entries(tape.watches);
      const button = (label, title, onclick, name = "") => h2("button", { type: "button", textContent: label, title, ariaLabel: title, onclick, className: name });
      const run = (promise) => promise.catch((error) => session.failed(error));
      const playButton = button("", "", () => session.playing ? session.pause() : session.play(), "play");
      const move = (n) => {
        session.pause();
        run(session.seek(session.at + n));
      };
      const jumps = tape.marks.map(([frame]) => frame + 1);
      const nextMark = button(text.nextMark, text.nextMark, () => {
        session.pause();
        run(session.seek(jumps.find((f) => f > session.at) ?? jumps[0]));
      });
      nextMark.disabled = !jumps.length;
      const speed = h2(
        "select",
        { ariaLabel: text.speed, onchange: () => {
          session.speed = Number(speed.value);
        } },
        ...[0.1, 0.25, 0.5, 1, 2, 4].map((n) => h2("option", { value: n, textContent: `${n}\xD7`, selected: n === 1 }))
      );
      const where = h2("output", { className: "where" });
      const pictureNote = h2("p", { className: "picture-note", hidden: true });
      const old = h2("div", { className: "old", hidden: true });
      const lanes = h2("div", { className: "lanes", tabIndex: 0, role: "slider", ariaLabel: text.title, ariaValueMin: 0, ariaValueMax: session.length });
      const head = h2("div", { className: "head" });
      const lost = h2("div", { className: "lost", hidden: true });
      const news = h2("div");
      const goTo = (frame) => {
        session.pause();
        run(session.seek(frame));
      };
      const moments = together(tape.marks).map(({ frame, kind, note, times }) => h2("li", {}, h2("button", {
        type: "button",
        className: kind === "error" ? "bad" : "",
        onclick: () => goTo(frame + 1),
        textContent: `${secondsAt(tape, frame + 1).toFixed(1)} s \xB7 ${kind === "error" ? text.error : text.mark_}${note ? `: ${note}` : ""}${times > 1 ? ` (${times}\xD7)` : ""}`
      })));
      const side = h2(
        "aside",
        {},
        ...tape.note ? [h2("h3", { textContent: text.says }), h2("blockquote", { textContent: tape.note.slice(0, NOTE_LENGTH) })] : [],
        ...moments.length ? [h2("h3", { textContent: text.moments }), h2("ul", { className: "moments" }, ...moments)] : [],
        news
      );
      main.className = "player";
      main.replaceChildren(
        h2("div", { className: "view" }, h2("div", { className: "frame" }, stage, old), pictureNote),
        side,
        h2(
          "section",
          { className: "desk" },
          h2("div", { className: "controls" }, button("\u22121", text.back, () => move(-1)), playButton, button("+1", text.next, () => move(1)), nextMark, speed, where, button(text.another, text.another, () => welcome(), "another")),
          lanes
        )
      );
      drawLanes(lanes, tape, inputs, text);
      const track = h2("div", { className: "track" }, lost, head);
      lanes.append(track);
      const frameAt = (event) => {
        const box = track.getBoundingClientRect();
        return (event.clientX - box.left) / box.width * session.length;
      };
      let drag = null;
      lanes.addEventListener("pointerdown", (event) => {
        session.pause();
        drag = frameAt(event);
        lanes.setPointerCapture?.(event.pointerId);
        placeHead(drag);
      });
      lanes.addEventListener("pointermove", (event) => {
        if (drag !== null) placeHead(drag = frameAt(event));
      });
      lanes.addEventListener("pointerup", () => {
        if (drag === null) return;
        const to = drag;
        drag = null;
        run(session.seek(to));
      });
      main.onkeydown = (event) => {
        if (/^(select|input|textarea)$/i.test(event.target.localName)) return;
        if (event.key === " ") {
          event.preventDefault();
          playButton.click();
        }
        const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
        if (step) {
          event.preventDefault();
          move(step * (event.shiftKey ? 10 : 1));
        }
      };
      const placeHead = (frame) => {
        head.style.left = `${Math.max(0, Math.min(session.length, frame)) / session.length * 100}%`;
      };
      session.failed = (error) => {
        if (player.session === session) welcome(text.bad[error.message] ?? String(error), tape, address);
      };
      session.resized = (w, hh) => {
        const scale = Math.min(1, (stage.parentElement?.clientWidth || w) / w, window.innerHeight * 0.62 / hh);
        session.iframe.style.transform = `scale(${scale})`;
        stage.style.width = `${w * scale}px`;
        stage.style.height = `${hh * scale}px`;
      };
      let shownNews = "";
      function update() {
        if (player.session !== session) return;
        const { at, playing, busy } = session;
        playButton.textContent = playing ? text.pause : text.play;
        const slow = busy && !playing;
        where.textContent = slow ? text.working(session.head) : text.frame(at, session.length, secondsAt(tape, at).toFixed(2));
        if (drag === null) placeHead(slow ? session.head : at);
        lanes.ariaValueNow = at;
        const isPicture = !busy && at < session.head;
        old.hidden = pictureNote.hidden = !isPicture;
        if (isPicture) {
          const picture = session.pictures.get(at);
          old.replaceChildren(...picture ? [picture] : []);
          pictureNote.replaceChildren(text.picture(session.head), " ", button(text.rerun, text.rerun, () => run(session.seek(at, { live: true }))));
        }
        const report = session.replay?.report();
        lost.hidden = !report || report.driftedAt === null;
        if (!lost.hidden) lost.style.left = `${report.driftedAt / session.length * 100}%`;
        const live = isPicture ? null : session.replay;
        const latest = report && JSON.stringify([report, live?.was, live?.sample?.watch]);
        if (report && latest !== shownNews) news.replaceChildren(...findings(report, live));
        shownNews = latest;
      }
      function findings(report, live) {
        const list = (items) => h2("ul", {}, ...items.map((item) => h2("li", { textContent: item })));
        const drifted = report.driftedAt !== null;
        return [
          h2("h2", { className: drifted ? "bad" : "", textContent: drifted ? text.drifted(report.driftedAt + 1) : report.frame ? text.same : text.notYet }),
          drifted ? h2("p", { textContent: text.since }) : null,
          drifted ? list(report.drift.slice(0, 12).map((d) => `${d.frame + 1} \xB7 ${text.drift[d.kind](d)}`)) : null,
          ...report.errors.length + report.newErrors.length ? [h2("h3", { textContent: text.errors }), list([
            ...report.errors.map((e) => `${e.frame + 1} \xB7 ${e.text} (${e.again ? text.again : text.notAgain})`),
            ...report.newErrors.map((e) => `${e.frame + 1} \xB7 ${e.text} (${text.fresh})`)
          ])] : [],
          ...live && watched.length && live.sample ? [h2("h3", { textContent: text.watches }), h2(
            "table",
            {},
            h2("tr", {}, h2("th"), h2("th", { textContent: text.was }), h2("th", { textContent: text.now })),
            ...watched.map(([name]) => h2("tr", {}, h2("th", { textContent: name }), h2("td", { textContent: shorten(live.was?.[name]) }), h2("td", { textContent: shorten(live.sample.watch[name]) })))
          )] : [],
          ...report.risks.length + report.differences.length || !report.comparesDrawing ? [h2("h3", { textContent: text.risksTitle }), list([
            ...report.risks.map((name) => text.risk[name] ?? String(name)),
            ...report.comparesDrawing ? [] : [text.noDrawing],
            ...report.differences.map((d) => `${text.differs[d.name]}: ${d.was} \u2192 ${d.now}`)
          ])] : []
        ].filter(Boolean);
      }
      await session.open();
      update();
    }
  }
  var shorten = (value) => typeof value === "number" ? String(Math.round(value * 1e3) / 1e3) : String(value ?? "\u2013");
  function together(marks) {
    const list = [];
    for (const [frame, kind, note] of marks) {
      const last = list.at(-1);
      if (kind === "error" && last?.kind === kind && last.note === note) last.times++;
      else list.push({ frame, kind, note, times: 1 });
    }
    return list;
  }
  function heldKeys(tape) {
    const lanes = /* @__PURE__ */ new Map();
    const down = /* @__PURE__ */ new Map();
    const lane = (name) => {
      if (!lanes.has(name)) lanes.set(name, []);
      return lanes.get(name);
    };
    for (const [frame, type, , values] of tape.inputs) {
      const name = isKey(type) ? values[2] || values[1] : /^(pointer|mouse|touch)(down|start|up|end|cancel)$/.test(type) ? type.startsWith("touch") ? "Touch" : "Pointer" : null;
      if (!name || type === "keypress") continue;
      if (/down$|start$/.test(type)) {
        if (!down.has(name)) down.set(name, frame);
      } else if (down.has(name)) {
        lane(name).push([down.get(name), frame]);
        down.delete(name);
      }
    }
    for (const [name, frame] of down) lane(name).push([frame, tape.times.length]);
    if (lanes.has("Pointer")) lanes.delete("Touch");
    return [...lanes].sort((a, b) => b[1].length - a[1].length);
  }
  function drawLanes(box, tape, inputs, text) {
    const n = tape.times.length;
    const lane = (name, kind, title, ...shapes) => {
      const svg = s("svg", { viewBox: `0 0 ${n} 20`, preserveAspectRatio: "none", class: kind, "aria-hidden": "true" });
      svg.append(...shapes);
      box.append(h2("span", { textContent: name, title }), svg);
    };
    const thin = Math.max(n / 500, 0.5);
    if (tape.marks.length) {
      lane(text.lanes.marks, "marks", "", ...tape.marks.map(([frame, kind, note]) => {
        const flag = s("rect", { x: frame, y: 1, width: thin * 2, height: 18, class: kind });
        const title = s("title", {});
        title.textContent = `${frame + 1} \xB7 ${kind === "error" ? text.error : text.mark_}${note ? `: ${note}` : ""}`;
        flag.append(title);
        return flag;
      }));
    }
    for (const [name, bars] of inputs.slice(0, 6)) lane(name, "input", "", ...bars.map(([from, to]) => s("rect", { x: from, y: 4, width: Math.max(to - from, thin), height: 12 })));
    const bin = Math.max(1, Math.floor(n / 600));
    let line = `M0 20`;
    for (let i = 0; i < n; i += bin) {
      const y = 20 - Math.min(Math.max(...tape.times.slice(i, i + bin)) / 100, 50) * 0.4;
      line += `L${i} ${y.toFixed(1)}L${Math.min(i + bin, n)} ${y.toFixed(1)}`;
    }
    lane(text.lanes.time, "time", "0\u201350 ms", s("path", { d: `${line}L${n} 20Z` }));
    if (tape.loads.length) lane(text.lanes.loads, "loads", "", ...tape.loads.map(([frame]) => s("rect", { x: Math.max(0, frame), y: 5, width: thin, height: 10 })));
  }

  // src/index.js
  var script = document.currentScript;
  var settings = script?.dataset ?? {};
  var api = { mode: "off", watch() {
  }, mark() {
  } };
  window.jankback = api;
  var host = parentHost();
  if ("player" in settings) {
    api.mode = "player";
    const start = () => {
      api.player = openPlayer(document.body);
    };
    if (document.body) start();
    else document.addEventListener("DOMContentLoaded", start, { once: true });
  } else if (host) {
    const replay = new Replay(host.tape, host);
    Object.assign(api, { mode: "replay", replay, watch: (name, read) => void replay.world.watches.set(name, read) });
  } else if ("record" in settings || new URLSearchParams(location.search).get("jankback") === "record") {
    const box = document.createElement("jankback-bar");
    let keys;
    const isOwn = (event) => {
      if (event.code !== "F8" && event.code !== "F9") {
        if (!event.composedPath().includes(box)) return false;
        if (isKey(event.type)) event.stopImmediatePropagation();
        return true;
      }
      event.stopImmediatePropagation();
      if (event.type === "keydown" && !event.repeat) keys[event.code === "F9" ? "onMark" : "onSave"]();
      return true;
    };
    const recorder = new Recorder({ saveStorage: "storage" in settings, late: document.readyState !== "loading", isOwn });
    Object.assign(api, { mode: "record", recorder, watch: (name, read) => void recorder.world.watches.set(name, read), mark: (text) => recorder.mark(text) });
    keys = showOverlay(recorder, box);
  }
  function parentHost() {
    try {
      return window.frameElement?.name === FRAME_NAME ? window.parent.__jankbackHost : void 0;
    } catch {
      return void 0;
    }
  }
})();
