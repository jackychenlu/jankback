// A real Phaser game, recorded with uneven frames and slow files, then replayed in the player page.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, describe, test } from 'node:test'
import { picture, plain, record, replay, site, sleep } from './browser.js'

const FRAMES = 240
const source = readFileSync(new URL('../examples/phaser/game.js', import.meta.url), 'utf8')
const key = (page, type, code, keyCode) => page.trusted(page.window.document.body, type, { code, key: code, keyCode }, 'KeyboardEvent')
const sweep = async (i, page) => {
  if (i < 8) await sleep(30) // the files arrive in the same frames each time, so that the seed always leads to the bug
  if (i % 60 === 10) key(page, 'keydown', 'ArrowRight', 39)
  if (i % 60 === 35) { key(page, 'keyup', 'ArrowRight', 39); key(page, 'keydown', 'ArrowLeft', 37) }
  if (i % 60 === 58) key(page, 'keyup', 'ArrowLeft', 37)
}
const canvas = (window) => window.document.querySelector('canvas')

describe('Teacup Rush, a Phaser game', () => {
  let web, tape
  const pictures = []
  before(async () => {
    web = await site()
    const page = await record(web, '/phaser/', { frames: FRAMES, seed: 0.523, length: (i) => 15 + (i * 7) % 5, act: sweep, after: (i, p) => { pictures[i] = picture(canvas(p.window)) } })
    assert.deepEqual(page.errors, [])
    tape = page.tape
  })
  after(() => web.close())

  test('the recording holds the bug: the score turns into Infinity', () => {
    assert.ok(tape.watches.score.includes('Infinity'))
    assert.equal(tape.times.length, FRAMES)
    assert.deepEqual(tape.risks, [])
  })

  test('every frame of the replay has the same pixels, and nothing drifted', async () => {
    const page = await replay(web, '/phaser/', tape)
    for (let i = 0; i < FRAMES; i++) {
      await page.session.replay.step()
      assert.ok(picture(canvas(page.session.iframe.contentWindow)).equals(pictures[i]), `frame ${i + 1}`)
    }
    const report = plain(page.session.replay.report())
    assert.deepEqual(report.drift, [])
    assert.equal(report.comparesDrawing, true)
    assert.equal(page.session.replay.sample.watch.score, 'Infinity')
    assert.deepEqual(page.errors, [])
  })

  test('with the bug fixed, the replay differs from the frame of the bug on, and says in what', async () => {
    const fixed = source.replace('/ (this.time.now - this.lastCatch)', '/ Math.max(100, this.time.now - this.lastCatch)')
    assert.notEqual(fixed, source)
    web.files['/phaser/game.js'] = fixed
    const page = await replay(web, '/phaser/', tape)
    await page.session.seek(FRAMES)
    delete web.files['/phaser/game.js']
    const { drift, driftedAt } = plain(page.session.replay.report())
    const list = tape.watches.score
    const bug = list[list.indexOf('Infinity') - 1]
    assert.equal(driftedAt, bug)
    const score = drift.find((d) => d.kind === 'watch')
    assert.equal(score.name, 'score')
    assert.equal(score.was, 'Infinity')
    assert.ok(Number.isFinite(score.now))
    assert.ok(drift.some((d) => d.kind === 'draw' && d.frame === bug), 'the text on screen differs too')
  })

  test('a changed level file is named', async () => {
    web.files['/phaser/shop.json'] = '{ "cups": 40, "every": 420, "fall": [130, 26000] }'
    const page = await replay(web, '/phaser/', tape)
    await page.session.seek(FRAMES)
    delete web.files['/phaser/shop.json']
    const { drift } = plain(page.session.replay.report())
    assert.equal(drift[0].kind, 'load-size')
    assert.equal(drift[0].name, 'xhr shop.json')
    assert.ok(drift.some((d) => d.kind === 'draw'))
  })
})

test('Phaser with its 2D canvas renderer replays without a difference', async () => {
  const web = await site()
  try {
    const { tape } = await record(web, '/phaser/', { frames: 150, webgl: false, act: sweep })
    const page = await replay(web, '/phaser/', tape, { webgl: false })
    await page.session.seek(150)
    assert.deepEqual(plain(page.session.replay.report()).drift, [])
    assert.ok(new Set(tape.draws.split(' ')).size > 50, 'the drawing was really looked at')
  } finally { web.close() }
})
