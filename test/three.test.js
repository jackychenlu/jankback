// A real three.js game on real WebGL: files that take longer the second time, a stutter, a turned phone and a dragged view.
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { picture, plain, record, replay, site } from './browser.js'

const FRAMES = 160
const STUTTER = 90
const key = (page, type, code) => page.trusted(page.window.document.body, type, { code, key: code }, 'KeyboardEvent')
const canvas = (window) => window.document.querySelector('canvas')

describe('Marble Alley, a three.js game', () => {
  let web, tape
  const pictures = []
  let wait = 0
  before(async () => {
    web = await site({}, (path) => (path.endsWith('alley.json') ? wait : 2))
    const page = await record(web, '/three/', {
      frames: FRAMES,
      length: (i) => (i === STUTTER ? 180 : 14 + (i * 5) % 7),
      act(i, p) {
        const canvasElement = canvas(p.window)
        if (i === 1) p.resize(320, 240)
        if (i === 40) key(p, 'keydown', 'ArrowRight')
        if (i === 100) key(p, 'keyup', 'ArrowRight')
        if (i === 110) p.trusted(canvasElement, 'pointerdown', { clientX: 100, clientY: 90, buttons: 1, button: 0 }, 'MouseEvent')
        if (i > 110 && i < 120) p.trusted(canvasElement, 'pointermove', { clientX: 100 + i, clientY: 90, buttons: 1, movementX: 7, movementY: 0 }, 'MouseEvent')
        if (i === 120) p.trusted(canvasElement, 'pointerup', { clientX: 220, clientY: 90, buttons: 0 }, 'MouseEvent')
        if (i === 130) p.resize(240, 320)
      },
      after: (i, p) => { pictures[i] = canvas(p.window) && picture(canvas(p.window)) },
    })
    assert.deepEqual(page.errors, [])
    tape = page.tape
  })
  after(() => web.close())

  test('the stutter is in the recording, and with it the bug: the marble left through the wall', () => {
    assert.equal(tape.times[STUTTER], 18000)
    assert.ok(tape.watches['marble.x'].at(-1) > 3.5)
  })

  test('without the stutter there is no bug', async () => {
    const even = await record(web, '/three/', { frames: FRAMES, act(i, p) { if (i === 40) key(p, 'keydown', 'ArrowRight'); if (i === 100) key(p, 'keyup', 'ArrowRight') } })
    assert.ok(even.tape.watches['marble.x'].at(-1) < 3)
  })

  test('the replay shows the same pixels in every frame, though the level file takes far longer to arrive', async () => {
    wait = 400
    const page = await replay(web, '/three/', tape)
    for (let i = 0; i < FRAMES; i++) {
      await page.session.replay.step()
      const now = canvas(page.session.iframe.contentWindow)
      assert.ok(pictures[i] ? picture(now).equals(pictures[i]) : !now, `frame ${i + 1}`)
    }
    wait = 0
    assert.deepEqual(plain(page.session.replay.report().drift), [])
    assert.equal(page.session.iframe.width, '240')
    assert.deepEqual(page.errors, [])
  })

  test('on another graphics card the drawing is not compared, and the report says so', async () => {
    const page = await replay(web, '/three/', { ...tape, env: { ...tape.env, gpu: 12345 }, draws: tape.draws.split(' ').map(() => 'x').join(' ') })
    await page.session.seek(FRAMES)
    const report = plain(page.session.replay.report())
    assert.equal(report.comparesDrawing, false)
    assert.deepEqual(report.drift, [])
    assert.match(page.window.document.body.textContent, /Different graphics card/)
  })
})
