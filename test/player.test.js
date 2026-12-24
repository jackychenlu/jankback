// The two pages people see: the bar a tester gets, and the timeline a developer gets.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, describe, test } from 'node:test'
import { bundle } from '../build.mjs'
import { record, replay, site, sleep } from './browser.js'

const GAME = `<!doctype html><script src="jankback.js"></script><body><canvas width="80" height="40"></canvas><script>
  const c = document.querySelector('canvas').getContext('2d'); let x = 0; let vx = 0; window.runs = (parent.runs = (parent.runs ?? 0) + 1)
  const seen = window.seen = []
  addEventListener('keydown', (e) => { seen.push(e.code); vx = e.code === 'ArrowRight' ? 1 : 0 }); addEventListener('keyup', () => { vx = 0 })
  jankback.watch('x', () => x)
  requestAnimationFrame(function f() { x += vx; c.fillStyle = '#fff'; c.clearRect(0, 0, 80, 40); c.fillRect(x, 10, 5, 5); requestAnimationFrame(f) })
</script></body>`
const key = (page, type, code) => page.trusted(page.window.document.body, type, { code, key: code }, 'KeyboardEvent')

describe('the bar while recording', () => {
  let web, page
  before(async () => {
    web = await site({ '/g/': GAME })
    page = await web.open('/g/?jankback=record&level=2', { manual: true, webgl: false })
    while (!page.window.jankback.recorder.world.started) { page.tick(0); await sleep(1) }
  })
  after(() => web.close())

  test('F9 marks a moment, F8 asks what went wrong and then saves, and the game sees neither', async () => {
    const { window } = page
    let saved
    window.URL.createObjectURL = (blob) => { saved = blob; return 'blob:x' }
    window.HTMLAnchorElement.prototype.click = function () { page.file = this.download }
    window.scrollTo = () => {}
    for (let i = 1; i <= 30; i++) {
      if (i === 5) key(page, 'keydown', 'ArrowRight')
      if (i === 12) key(page, 'keydown', 'F9')
      page.tick(i * 16)
    }
    const { frames } = window.jankback.recorder
    key(page, 'keydown', 'F8')
    assert.equal(saved, undefined, 'asks first')
    const leaving = () => !window.dispatchEvent(new window.Event('beforeunload', { cancelable: true }))
    assert.equal(leaving(), true, 'the browser asks before the recording is lost')
    const shadow = window.document.querySelector('jankback-bar').shadowRoot
    const note = shadow.querySelector('textarea')
    page.trusted(note, 'keydown', { code: 'KeyA', key: 'a', composed: true }, 'KeyboardEvent')
    page.trusted(note, 'keyup', { code: 'KeyA', key: 'a', composed: true }, 'KeyboardEvent')
    note.value = '  It ran away.\nI expected it to stop.  '
    page.tick(500) // the game goes on, the recording does not
    key(page, 'keydown', 'F9')
    key(page, 'keydown', 'F8')
    assert.equal(leaving(), false)
    const text = await new Promise((done) => { const r = new window.FileReader(); window.jankback.recorder.world.ours.add(r); r.readAsText(saved); const poll = () => (r.readyState === 2 ? done(r.result) : setTimeout(poll, 2)); poll() })
    const tape = JSON.parse(text)
    assert.match(page.file, /^jankback-\d{4}(-\d\d){5}\.json$/)
    assert.deepEqual([...window.seen], ['ArrowRight'])
    assert.equal(tape.note, 'It ran away.\nI expected it to stop.')
    assert.equal(tape.times.length, frames)
    assert.equal(tape.marks.length, 1)
    assert.equal(tape.marks[0][1], 'mark')
    assert.equal(tape.page, '?level=2')
    assert.equal(tape.inputs.length, 1)
    const bar = window.document.querySelector('jankback-bar')
    assert.equal(bar.parentElement.localName, 'html', 'outside the body, where it cannot shift the game')
    assert.match(bar.shadowRoot.textContent, /Send this file to the developer/)
  })
})

test('on a phone the file can be sent right away, and is saved when that fails', async () => {
  const web = await site({ '/g/': GAME })
  try {
    const page = await web.open('/g/?jankback=record&lang=zh', { manual: true, webgl: false })
    const { window } = page
    while (!window.jankback.recorder.world.started) { page.tick(0); await sleep(1) }
    page.tick(16)
    const sent = []
    let answer = () => Promise.resolve()
    window.navigator.canShare = ({ files }) => files.length === 1
    window.navigator.share = ({ files }) => { sent.push(files[0].name); return answer() }
    window.URL.createObjectURL = () => 'blob:x'
    let saves = 0
    window.HTMLAnchorElement.prototype.click = () => { saves++ }
    const shadow = window.document.querySelector('jankback-bar').shadowRoot
    const press = async (label) => { [...shadow.querySelectorAll('button')].find((b) => b.textContent === label).click(); await sleep(2) }
    await press('存檔')
    await press('傳出去…')
    assert.match(sent[0], /^jankback-.*\.txt$/)
    assert.match(shadow.textContent, /謝謝/)
    answer = () => Promise.reject(Object.assign(new Error('x'), { name: 'AbortError' }))
    await press('傳出去…')
    assert.equal(saves, 0, 'they changed their mind')
    answer = () => Promise.reject(Object.assign(new Error('x'), { name: 'NotAllowedError' }))
    await press('傳出去…')
    assert.equal(saves, 1)
  } finally { web.close() }
})

describe('the player', () => {
  let web, tape, page
  const text = () => page.window.document.querySelector('main').textContent
  const button = (title) => page.window.document.querySelector(`[aria-label="${title}"]`) ?? [...page.window.document.querySelectorAll('button')].find((b) => [b.ariaLabel, b.title, b.textContent].includes(title))
  before(async () => {
    web = await site({ '/g/': GAME })
    ;({ tape } = await record(web, '/g/', { frames: 300, webgl: false, act(i, p) {
      if (i === 20) key(p, 'keydown', 'ArrowRight')
      if (i === 50) key(p, 'keyup', 'ArrowRight')
      if (i === 200) p.window.jankback.mark('stuck here')
    } }))
    tape.note = '<b>It broke</b> near the wall'
    page = await replay(web, '/g/', tape, { webgl: false })
  })
  after(() => web.close())
  const x = () => page.session.replay.sample.watch.x

  test('the timeline shows keys, marks and frame times', () => {
    const { document } = page.window
    assert.deepEqual([...document.querySelectorAll('.lanes > span')].map((s) => s.textContent), ['Marks', 'ArrowRight', 'Frame time'])
    const [bar] = document.querySelectorAll('.input rect')
    assert.deepEqual([bar.getAttribute('x'), bar.getAttribute('width')], ['20', '30'])
    assert.match(document.querySelector('.marks title').textContent, /201 · Mark: stuck here/)
  })

  test('shows what the tester wrote, and goes to a mark with one press', async () => {
    const { document } = page.window
    assert.equal(document.querySelector('blockquote').textContent, '<b>It broke</b> near the wall')
    const [mark] = document.querySelectorAll('.moments button')
    assert.match(mark.textContent, /^3\.\d s · Mark: stuck here$/)
    mark.click()
    while (page.session.busy) await sleep(2)
    assert.equal(page.session.at, 201)
    assert.ok(document.contains(mark), 'the list stays while the findings change')
    await page.session.seek(0)
  })

  test('stepping, jumping to a mark, and going back', async () => {
    const { session, window } = page
    await session.seek(25)
    assert.equal(x(), 5)
    assert.match(text(), /Frame 25 of 300/)
    assert.match(text(), /matches the recording/)
    button('Next mark').click()
    while (session.busy) await sleep(2)
    assert.equal(session.at, 201)
    const runs = window.runs
    button('One frame back').click()
    await sleep(5)
    assert.equal(session.at, 200)
    assert.equal(window.runs, runs, 'a kept picture, the game did not start again')
    assert.equal(window.document.querySelector('.old').hidden, false)
    assert.match(text(), /kept picture. The running game is at frame 201/)
    button('Run the game to here').click()
    await sleep(5)
    while (session.busy) await sleep(2)
    assert.equal(window.runs, runs + 1)
    assert.equal(session.replay.frame, 200)
    await session.seek(30) // too long ago for a picture
    assert.equal(window.runs, runs + 2)
    assert.equal(session.replay.frame, 30)
    assert.equal(x(), 10)
  })

  test('playing runs at the recorded speed and stops at the end', async () => {
    const { session } = page
    session.speed = 4
    await session.seek(100)
    const from = Date.now()
    button('Play').click()
    assert.equal(session.playing, true)
    while (session.playing) await sleep(5)
    const seconds = (Date.now() - from) / 1000
    assert.equal(session.at, 300)
    assert.ok(seconds > 0.7 && seconds < 3, `200 frames at four times the speed took ${seconds} s`) // 0.83 s on an idle computer
  })

  test('the recorded game in the frame ignores the developer’s own keys', async () => {
    const game = page.session.iframe.contentWindow
    const before = game.seen.length
    page.trusted(game.document.body, 'keydown', { code: 'KeyQ', key: 'q' })
    assert.equal(game.seen.length, before)
  })

  test('lists every mark, and an error that repeats only once', async () => {
    const many = [...Array.from({ length: 70 }, (_, i) => [i, 'mark', `m${i}`]), ...Array.from({ length: 90 }, (_, i) => [100 + i, 'error', 'x is null']), [200, 'mark', 'end']]
    await page.window.jankback.player.take(JSON.stringify({ ...tape, marks: many }))
    const lines = [...page.window.document.querySelectorAll('.moments button')].map((b) => b.textContent)
    assert.equal(lines.length, 72)
    assert.match(lines[70], /Error: x is null \(90×\)$/)
    assert.match(lines[71], /Mark: end$/)
  })

  test('files that are not recordings, and recordings that ask for another site', async () => {
    const problem = async (given) => { await page.window.jankback.player.take(given); return page.window.document.querySelector('.problem').textContent }
    assert.match(await problem('hello'), /not a recording/)
    assert.match(await problem('{"a":1}'), /not a jankback recording/)
    assert.match(await problem(JSON.stringify({ ...tape, jankback: 99 })), /another version/)
    assert.match(await problem(JSON.stringify({ ...tape, times: [1] })), /damaged/)
    assert.match(await problem(JSON.stringify({ ...tape, randoms: [0, 1e12] })), /damaged/)
    assert.match(await problem(JSON.stringify({ ...tape, note: { a: 1 } })), /damaged/)
    for (const evil of ['https://example.com/', '//example.com/x', 'javascript:alert(1)', 'data:text/html,x']) assert.match(await problem(JSON.stringify({ ...tape, page: evil })), /same site/)
    assert.equal(page.window.document.querySelector('iframe'), null)
    assert.match(await problem(JSON.stringify({ ...tape, page: 'nothing.html' })), /jankback is not on it/)
  })

  test('in Traditional Chinese', async () => {
    const zh = await web.open('/g/jankback.html?lang=zh-TW', { webgl: false })
    await zh.window.jankback.player.take(JSON.stringify(tape))
    await zh.window.jankback.player.session.seek(3)
    assert.match(zh.window.document.body.textContent, /第 3 格，共 300 格/)
    assert.equal(zh.window.document.documentElement.lang, 'zh-Hant')
  })
})

test('dist/ is what the source makes', async () => {
  assert.equal(readFileSync(new URL('../dist/jankback.js', import.meta.url), 'utf8'), await bundle())
})
