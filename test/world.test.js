// Small pages, each with one thing that usually differs from run to run. `out` is what the page saw.
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { plain, record, replay, site, sleep } from './browser.js'

const page = (script, head = '') => `<!doctype html><head>${head}<script src="jankback.js"></script></head><body><div id="box"></div><script>
  const out = window.out = []
  const frames = (f) => { const loop = (t) => { f(t); requestAnimationFrame(loop) }; requestAnimationFrame(loop) }
  ${script}</script></body>`

const open = []
const website = async (...args) => { const web = await site(...args); open.push(web); return web }
after(() => open.forEach((web) => web.close()))

/** Records a page, replays it, and checks that it saw the same things. */
async function twice(script, { frames = 40, delay, drift = false, head, between, changed, ...options } = {}) {
  const web = await website({ '/t/index.html': page(script, head), '/t/': page(script, head), '/t/a.txt': 'first', '/t/b.txt': 'second file' }, delay)
  try {
    const first = await record(web, '/t/', { frames, webgl: false, ...options })
    const saw = JSON.stringify(first.window.out)
    await between?.(web, first)
    if (changed) web.files['/t/'] = page(changed, head)
    const second = await replay(web, '/t/', first.tape, { webgl: false, setup: options.setupReplay ?? options.setup })
    await second.session.seek(frames)
    const report = plain(second.session.replay.report())
    const game = second.session.iframe.contentWindow
    if (!drift) {
      assert.deepEqual(report.drift, [])
      assert.equal(JSON.stringify(game.out), saw)
    }
    return { tape: first.tape, report, out: JSON.parse(saw), first, second, game, now: JSON.parse(JSON.stringify(game.out)) }
  } finally { web.close() }
}

test('clocks, dates, random numbers and ids', async () => {
  const { out } = await twice(`
    out.push(performance.now(), Date.now(), new Date().toISOString(), Date(), new Date(5).getTime(), new Date() instanceof Date, crypto.randomUUID?.(), [...crypto.getRandomValues(new Uint8Array(4))])
    frames((t) => { if (out.length < 60) out.push(t, performance.now(), Date.now(), Math.random(), new Event('x').timeStamp) })`, { length: (i) => 5 + (i % 9) * 6 })
  assert.equal(out[4], 5)
  assert.equal(out[5], true)
  assert.match(out[6], /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
})

test('timers run in the order they are due, can be cancelled, and can start more', async () => {
  const { out } = await twice(`
    setTimeout(() => out.push('b'), 30); setTimeout((x) => out.push(x), 20, 'a')
    const no = setTimeout(() => out.push('never'), 25); setTimeout(() => clearTimeout(no), 10)
    let n = 0; const id = setInterval(() => { out.push('i' + ++n); if (n === 3) clearInterval(id) }, 50)
    setTimeout(() => setTimeout(() => out.push('later'), 0), 0)`)
  assert.deepEqual(out.filter((x) => x.length === 1), ['a', 'b'])
  assert.deepEqual(out.filter((x) => x[0] === 'i'), ['i1', 'i2', 'i3'])
  assert.ok(!out.includes('never') && out.includes('later'))
})

test('two files that race arrive in the recorded order, even when the other one is faster now', async () => {
  let slow = 'a.txt'
  const delay = (path) => (path.endsWith(slow) ? 150 : 2)
  const { out, tape } = await twice(`
    let frame = 0; frames(() => frame++)
    for (const f of ['a.txt', 'b.txt']) fetch(f).then((r) => r.text()).then((t) => out.push([frame, t]))`, { frames: 60, delay, act: () => sleep(5), between: () => { slow = 'b.txt' } })
  assert.deepEqual(out.map(([, text]) => text), ['second file', 'first'])
  assert.deepEqual(tape.loads.filter(([, key]) => key.startsWith('text')).map(([, , size]) => size), [11, 5])
})

const early = `
  const x = new XMLHttpRequest(); x.open('GET', 'a.txt'); x.onload = () => out.push(x.responseText); x.onloadend = () => out.push('end'); x.send()
  document.write('<script src="slow.js"><\\/script>')`
const slowPage = (path) => (path.endsWith('slow.js') ? 200 : 2)

test('files that arrive before the page has loaded wait for the first frame', async () => {
  const { tape } = await twice(early, { delay: slowPage })
  assert.deepEqual(tape.loads.map((l) => l.slice(0, 2)), [[0, 'xhr a.txt']])
})

test('a page that seems stuck gets its files early, in the replay too', async () => {
  const setup = (window) => { const real = window.setTimeout; window.setTimeout = (f, ms, ...rest) => real(f, ms === 3000 ? 40 : ms, ...rest) }
  const { tape } = await twice(early, { delay: slowPage, setup })
  assert.deepEqual(tape.loads.map((l) => l.slice(0, 2)), [[-1, 'xhr a.txt']])
  assert.deepEqual(tape.risks, ['slow-start'])
})

test('a file that is missing fails in both runs; one that has gone since is reported', async () => {
  const script = `fetch('none.txt').then((r) => out.push(r.status)); fetch('a.txt').then((r) => r.text()).then((t) => out.push(t))`
  await twice(script, { act: () => sleep(2) })
  const gone = await twice(script, { act: () => sleep(2), drift: true, between: (web) => { web.files['/t/a.txt'] = '' } })
  assert.deepEqual(gone.report.drift.map((d) => [d.kind, d.was, d.now]), [['load-size', 5, 0]])
})

test('what an input handler awaits is done before the next frame', async () => {
  const { out } = await twice(`
    let ready = false; let n = 0
    addEventListener('click', async () => { await null; await null; ready = true })
    frames(() => { n++; if (ready) { out.push(n); ready = false } })`, { act(i, p) { if (i % 9 === 4) p.trusted(p.window.document.body, 'click', {}, 'MouseEvent') } })
  assert.equal(out.length, 4)
})

test('touches, wheel, right button and an element with an awkward id', async () => {
  const { out } = await twice(`
    box.id = 'a:b 1'
    const el = document.getElementById('a:b 1')
    for (const type of ['touchstart', 'touchmove', 'touchend']) el.addEventListener(type, (e) => out.push([type, [...e.changedTouches].map((t) => [t.identifier, t.clientX]), e.touches.length]))
    el.addEventListener('wheel', (e) => out.push([e.deltaY, e.ctrlKey])); el.addEventListener('contextmenu', (e) => out.push([e.button, e.clientX]))
    el.addEventListener('pointerdown', (e) => { el.setPointerCapture?.(e.pointerId); out.push([e.pointerId, e.pointerType, e.pressure]) })`, { setup: (window) => { if (!window.frameElement) window.Element.prototype.setPointerCapture = () => {} }, act(i, p) {
    const el = p.window.document.querySelector('div')
    const touch = (id, x) => ({ identifier: id, clientX: x, clientY: 1, target: el })
    if (i === 2) p.trusted(el, 'touchstart', { changedTouches: [touch(7, 30)], touches: [touch(7, 30)], targetTouches: [] })
    if (i === 3) p.trusted(el, 'touchmove', { changedTouches: [touch(7, 42.5)], touches: [touch(7, 42.5)], targetTouches: [] })
    if (i === 4) p.trusted(el, 'touchend', { changedTouches: [touch(7, 42.5)], touches: [], targetTouches: [] })
    if (i === 5) p.trusted(el, 'wheel', { deltaY: -120, ctrlKey: true }, 'WheelEvent')
    if (i === 6) p.trusted(el, 'contextmenu', { button: 2, clientX: 9 }, 'MouseEvent')
    if (i === 7) p.trusted(el, 'pointerdown', { pointerId: 3, pointerType: 'pen', pressure: 0.5 }, 'MouseEvent')
  } })
  assert.deepEqual(out, [['touchstart', [[7, 30]], 1], ['touchmove', [[7, 42.5]], 1], ['touchend', [[7, 42.5]], 0], [-120, true], [2, 9], [3, 'pen', 0.5]])
})

test('gamepads and the sound clock answer the same; a sound ends in the same frame', async () => {
  let time = 0
  const setup = (window, page) => { // no sound card here: a made-up one, whose clock runs differently in every run
    const pad = { id: 'Pad', index: 0, connected: true, mapping: 'standard', axes: [0, 0], buttons: [{ pressed: false, touched: false, value: 0 }] }
    if (!window.frameElement) page.pad = pad
    window.navigator.getGamepads = () => (window.frameElement ? [] : [pad])
    window.BaseAudioContext = class { get currentTime() { return time += Math.random() } get state() { return window.frameElement ? 'suspended' : 'running' } createBufferSource() { const s = new window.EventTarget(); if (!window.frameElement) page.source = s; return s } }
    window.AudioContext = class extends window.BaseAudioContext { async resume() { if (window.frameElement) await new Promise(() => {}) } }
  }
  const { out } = await twice(`
    const audio = new AudioContext(); let n = 0
    audio.resume().then(() => out.push('resumed at ' + n)); audio.createBufferSource().addEventListener('ended', () => out.push('ended at ' + n))
    frames(() => { n++; const [pad] = navigator.getGamepads(); if (n % 5 === 0) out.push([pad.axes[0], pad.buttons[0].pressed, audio.currentTime, audio.state]) })`, { setup, act(i, p) {
    p.pad.axes[0] = i / 100
    p.pad.buttons[0].pressed = i > 20
    if (i === 12) p.trusted(p.source, 'ended')
  } })
  assert.ok(out.includes('ended at 13') || out.includes('ended at 12'), JSON.stringify(out))
  assert.deepEqual(out.at(-1).slice(0, 2), [0.39, true])
})

test('looking away, losing focus and holding the pointer', async () => {
  const { out } = await twice(`
    document.addEventListener('visibilitychange', () => out.push(document.hidden)); addEventListener('blur', () => out.push(document.hasFocus()))
    document.addEventListener('pointerlockchange', () => out.push(document.pointerLockElement?.id ?? null))`, { act(i, p) {
    const { document } = p.window
    const show = (target, name, value) => Object.defineProperty(target, name, { configurable: true, value })
    if (i === 3) { show(document, 'hidden', true); p.trusted(document, 'visibilitychange') }
    if (i === 5) { show(document, 'hidden', false); p.trusted(document, 'visibilitychange') }
    if (i === 6) { document.hasFocus = () => false; p.trusted(p.window, 'blur') }
    if (i === 8) { show(document, 'pointerLockElement', document.querySelector('div')); p.trusted(document, 'pointerlockchange') }
    if (i === 9) { show(document, 'pointerLockElement', null); p.trusted(document, 'pointerlockchange') }
  } })
  assert.deepEqual(out, [true, false, false, 'box', null])
})

test('an error comes back at the same frame, and other callbacks still run', async () => {
  const { report, tape } = await twice(`
    let n = 0; frames(() => { n++ }); requestAnimationFrame(function f() { if (n === 20) { n++; requestAnimationFrame(f); null.boom } requestAnimationFrame(f) })
    setTimeout(() => out.push(n), 500)`)
  assert.equal(tape.marks.length, 1)
  assert.equal(report.errors.length, 1)
  assert.equal(report.errors[0].again, true)
  assert.deepEqual(report.newErrors, [])
})

test('text typed into a box is not in the recording', async () => {
  const { tape } = await twice(`box.innerHTML = '<input type="password"><textarea></textarea><button>go</button>'`, { act(i, p) {
    const at = (name) => p.window.document.querySelector(name)
    if (i === 3) p.trusted(at('input'), 'keydown', { key: 'S', code: 'KeyS' }, 'KeyboardEvent')
    if (i === 4) p.trusted(at('textarea'), 'keydown', { key: 'T', code: 'KeyT' }, 'KeyboardEvent')
    if (i === 5) p.trusted(at('button'), 'keydown', { key: 'U', code: 'KeyU' }, 'KeyboardEvent')
  } })
  assert.deepEqual(tape.inputs.map(([, , , values]) => values[1]), ['U'])
  assert.deepEqual(tape.risks, ['textbox'])
})

test('saved data stays with the player unless the page asks for it, and a replay never touches yours', async () => {
  const script = `out.push(localStorage.getItem('level')); localStorage.setItem('level', '9'); out.push(localStorage.level, localStorage.length)`
  const setup = (window) => { if (!window.frameElement) window.localStorage.setItem('level', '4') }
  const plain = await twice(script, { setup, drift: true })
  assert.equal(plain.tape.storage, undefined)
  assert.ok(!JSON.stringify(plain.tape).includes('level'))
  assert.deepEqual(plain.tape.risks, ['storage'])
  assert.deepEqual(plain.now, [null, '9', 1])

  const web = await website({ '/t/': page(script).replace('<script src="jankback.js">', '<script src="jankback.js" data-storage>') })
  const { tape } = await record(web, '/t/', { frames: 5, webgl: false, setup })
  assert.deepEqual(tape.storage, { level: '4' })
  const again = await replay(web, '/t/', tape, { webgl: false, setup: (window) => window.localStorage.setItem('mine', 'keep') })
  await again.session.seek(5)
  assert.equal(again.window.localStorage.getItem('level'), null)
  assert.equal(again.window.localStorage.getItem('mine'), 'keep')
  assert.deepEqual(JSON.parse(JSON.stringify(again.session.iframe.contentWindow.out)), ['4', '9', 1])
})

test('time that jankback does not control is noticed: first as a risk, then as a difference', async () => {
  let speed = 1
  const { tape, report } = await twice(`
    let x = 0; jankback.watch('x', () => x)
    const c = new MessageChannel(); c.port1.onmessage = () => { x++; wait().then(() => c.port2.postMessage(0)) }; c.port2.postMessage(0)`, {
    drift: true, act: () => sleep(4), setup: (window) => { window.wait = () => sleep(speed) }, between: () => { speed = 40 } })
  assert.deepEqual(tape.risks, ['message'])
  assert.equal(report.drift[0].kind, 'watch')
  assert.equal(report.drift[0].name, 'x')
})

test('a game that asks for more random numbers than before is caught at that frame', async () => {
  const script = (more) => `let n = 0; frames(() => { n++; Math.random(); ${more} })`
  const { report } = await twice(script(''), { drift: true, changed: script('if (n === 18) Math.random()') })
  assert.deepEqual(report.drift, [{ kind: 'random', frame: 17, name: '', was: 1, now: 2 }])
})

test('without ?jankback=record nothing in the page is touched', async () => {
  const web = await website({ '/t/': page('jankback.watch("a", () => { throw 1 }); jankback.mark("b"); out.push(jankback.mode)') })
  const names = ['setTimeout', 'requestAnimationFrame', 'Date', 'XMLHttpRequest', 'fetch', 'Image', 'localStorage', 'MessageChannel']
  const look = (window) => [...names.map((name) => window[name]), window.Math.random, window.performance.now, window.Date.now, window.Document.prototype.createElement, window.CanvasRenderingContext2D?.prototype.fillRect, window.HTMLCanvasElement.prototype.getContext]
  let before
  const { window } = await web.open('/t/', { setup: (target) => { before = look(target) } })
  assert.equal(window.out[0], 'off')
  look(window).forEach((thing, i) => assert.ok(thing === before[i], `number ${i}`))
  assert.ok(Math.abs(window.Date.now() - Date.now()) < 1000)
  assert.equal(window.document.querySelector('jankback-bar'), null)
})
