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

  test('F9 marks a moment, F8 saves, and the game sees neither', async () => {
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
    key(page, 'keydown', 'F8')
    const text = await new Promise((done) => { const r = new window.FileReader(); window.jankback.recorder.world.ours.add(r); r.readAsText(saved); const poll = () => (r.readyState === 2 ? done(r.result) : setTimeout(poll, 2)); poll() })
    const tape = JSON.parse(text)
    assert.match(page.file, /^jankback-\d{4}(-\d\d){5}\.json$/)
    assert.deepEqual([...window.seen], ['ArrowRight'])
    assert.equal(tape.marks.length, 1)
    assert.equal(tape.marks[0][1], 'mark')
    assert.equal(tape.page, '?level=2')
    assert.equal(tape.inputs.length, 1)
    const bar = window.document.querySelector('jankback-bar')
    assert.equal(bar.parentElement.localName, 'html', 'outside the body, where it cannot shift the game')
    assert.match(bar.shadowRoot.textContent, /Send this file to the developer/)
  })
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

  test('files that are not recordings, and recordings that ask for another site', async () => {
    const problem = async (given) => { await page.window.jankback.player.take(given); return page.window.document.querySelector('.problem').textContent }
    assert.match(await problem('hello'), /not a recording/)
    assert.match(await problem('{"a":1}'), /not a jankback recording/)
    assert.match(await problem(JSON.stringify({ ...tape, jankback: 99 })), /another version/)
    assert.match(await problem(JSON.stringify({ ...tape, times: [1] })), /damaged/)
    assert.match(await problem(JSON.stringify({ ...tape, randoms: [0, 1e12] })), /damaged/)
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
