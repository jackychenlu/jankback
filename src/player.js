// The page a developer uses: the game on top, the timeline under it, the differences beside it.
import { Session } from './session.js'
import { NOTE_LENGTH, TapeError, readTape, secondsAt } from './tape.js'
import { isKey } from './input.js'
import { pickText } from './text.js'
import STYLE from './player.css'

const SVG = 'http://www.w3.org/2000/svg'
const h = (name, props = {}, ...children) => {
  const element = document.createElement(name)
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) element.addEventListener(key.slice(2), value)
    else if (key in element && key !== 'role') element[key] = value
    else element.setAttribute(key, value)
  }
  element.append(...children.filter((c) => c !== null && c !== undefined))
  return element
}
const s = (name, props) => { const e = document.createElementNS(SVG, name); for (const [k, v] of Object.entries(props)) e.setAttribute(k, v); return e }

export function openPlayer(root) {
  const text = pickText()
  document.documentElement.lang = text === pickText('zh') ? 'zh-Hant' : 'en'
  document.title = text.title
  root.append(h('style', { textContent: STYLE }))
  const main = h('main')
  root.append(main)
  const player = { session: null, take, ready: Promise.resolve() }
  window.addEventListener('dragover', (event) => event.preventDefault())
  window.addEventListener('drop', (event) => { event.preventDefault(); void takeFile(event.dataTransfer.files[0]) })
  welcome()
  return player

  function welcome(problem = '', tape = null, page = tape?.page ?? '') {
    player.session?.close()
    player.session = null
    const file = h('input', { type: 'file', accept: '.json,.txt,application/json,text/plain', id: 'file', onchange: () => void takeFile(file.files[0]) })
    const address = h('input', { type: 'text', id: 'page', value: page, spellcheck: false })
    main.className = 'welcome'
    main.replaceChildren(
      h('h1', { textContent: text.title }),
      h('p', {}, h('label', { htmlFor: 'file', textContent: text.open })), file,
      ...(tape ? [h('form', { onsubmit: (event) => { event.preventDefault(); void take(tape, address.value) } },
        h('label', { htmlFor: 'page', textContent: text.page }), address, h('button', { textContent: text.load }))] : []),
      h('p', { role: 'alert', className: 'problem', textContent: problem }),
    )
  }

  async function takeFile(file) {
    if (file) await take(await file.text())
  }

  /** @param given the text of a recording, or one that was read before */
  async function take(given, page) {
    let tape
    try {
      tape = typeof given === 'string' ? readTape(given) : given
      if (location.protocol === 'file:') throw new TapeError('file')
      const address = new URL(page ?? tape.page, new URL('.', location.href))
      if (address.origin !== location.origin || !/^https?:$/.test(address.protocol)) throw new TapeError('page') // a file must not choose another site
      await show(tape, address.href)
    } catch (error) {
      welcome(text.bad[error.code ?? error.message] ?? String(error), tape, page)
    }
  }

  async function show(tape, address) {
    const stage = h('div', { className: 'stage' })
    const session = player.session = new Session({ tape, address, stage, changed: () => update() })
    const inputs = heldKeys(tape)
    const watched = Object.entries(tape.watches)

    const button = (label, title, onclick, name = '') => h('button', { type: 'button', textContent: label, title, ariaLabel: title, onclick, className: name })
    const run = (promise) => promise.catch((error) => session.failed(error))
    const playButton = button('', '', () => (session.playing ? session.pause() : session.play()), 'play')
    const move = (n) => { session.pause(); run(session.seek(session.at + n)) }
    const jumps = tape.marks.map(([frame]) => frame + 1)
    const nextMark = button(text.nextMark, text.nextMark, () => { session.pause(); run(session.seek(jumps.find((f) => f > session.at) ?? jumps[0])) })
    nextMark.disabled = !jumps.length
    const speed = h('select', { ariaLabel: text.speed, onchange: () => { session.speed = Number(speed.value) } },
      ...[0.1, 0.25, 0.5, 1, 2, 4].map((n) => h('option', { value: n, textContent: `${n}×`, selected: n === 1 })))
    const where = h('output', { className: 'where' })
    const pictureNote = h('p', { className: 'picture-note', hidden: true })
    const old = h('div', { className: 'old', hidden: true })
    const lanes = h('div', { className: 'lanes', tabIndex: 0, role: 'slider', ariaLabel: text.title, ariaValueMin: 0, ariaValueMax: session.length })
    const head = h('div', { className: 'head' })
    const lost = h('div', { className: 'lost', hidden: true })
    const news = h('div')
    const goTo = (frame) => { session.pause(); run(session.seek(frame)) }
    const moments = together(tape.marks).map(({ frame, kind, note, times }) => h('li', {}, h('button', {
      type: 'button', className: kind === 'error' ? 'bad' : '', onclick: () => goTo(frame + 1),
      textContent: `${secondsAt(tape, frame + 1).toFixed(1)} s · ${kind === 'error' ? text.error : text.mark_}${note ? `: ${note}` : ''}${times > 1 ? ` (${times}×)` : ''}`,
    })))
    const side = h('aside', {},
      ...(tape.note ? [h('h3', { textContent: text.says }), h('blockquote', { textContent: tape.note.slice(0, NOTE_LENGTH) })] : []),
      ...(moments.length ? [h('h3', { textContent: text.moments }), h('ul', { className: 'moments' }, ...moments)] : []),
      news)
    main.className = 'player'
    main.replaceChildren(
      h('div', { className: 'view' }, h('div', { className: 'frame' }, stage, old), pictureNote),
      side,
      h('section', { className: 'desk' },
        h('div', { className: 'controls' }, button('−1', text.back, () => move(-1)), playButton, button('+1', text.next, () => move(1)), nextMark, speed, where, button(text.another, text.another, () => welcome(), 'another')),
        lanes),
    )
    drawLanes(lanes, tape, inputs, text)
    const track = h('div', { className: 'track' }, lost, head)
    lanes.append(track)

    // Dragging runs the game again, so it waits until the hand is still
    const frameAt = (event) => { const box = track.getBoundingClientRect(); return ((event.clientX - box.left) / box.width) * session.length }
    let drag = null
    lanes.addEventListener('pointerdown', (event) => { session.pause(); drag = frameAt(event); lanes.setPointerCapture?.(event.pointerId); placeHead(drag) })
    lanes.addEventListener('pointermove', (event) => { if (drag !== null) placeHead(drag = frameAt(event)) })
    lanes.addEventListener('pointerup', () => { if (drag === null) return; const to = drag; drag = null; run(session.seek(to)) })
    main.onkeydown = (event) => {
      if (/^(select|input|textarea)$/i.test(event.target.localName)) return
      if (event.key === ' ') { event.preventDefault(); playButton.click() }
      const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
      if (step) { event.preventDefault(); move(step * (event.shiftKey ? 10 : 1)) }
    }
    const placeHead = (frame) => { head.style.left = `${(Math.max(0, Math.min(session.length, frame)) / session.length) * 100}%` }

    session.failed = (error) => { if (player.session === session) welcome(text.bad[error.message] ?? String(error), tape, address) }
    session.resized = (w, hh) => {
      const scale = Math.min(1, (stage.parentElement?.clientWidth || w) / w, (window.innerHeight * 0.62) / hh)
      session.iframe.style.transform = `scale(${scale})`
      stage.style.width = `${w * scale}px`
      stage.style.height = `${hh * scale}px`
    }

    let shownNews = ''
    function update() {
      if (player.session !== session) return
      const { at, playing, busy } = session
      playButton.textContent = playing ? text.pause : text.play
      const slow = busy && !playing
      where.textContent = slow ? text.working(session.head) : text.frame(at, session.length, secondsAt(tape, at).toFixed(2))
      if (drag === null) placeHead(slow ? session.head : at)
      lanes.ariaValueNow = at
      const isPicture = !busy && at < session.head
      old.hidden = pictureNote.hidden = !isPicture
      if (isPicture) {
        const picture = session.pictures.get(at)
        old.replaceChildren(...(picture ? [picture] : []))
        pictureNote.replaceChildren(text.picture(session.head), ' ', button(text.rerun, text.rerun, () => run(session.seek(at, { live: true }))))
      }
      const report = session.replay?.report()
      lost.hidden = !report || report.driftedAt === null
      if (!lost.hidden) lost.style.left = `${(report.driftedAt / session.length) * 100}%`
      const live = isPicture ? null : session.replay
      const latest = report && JSON.stringify([report, live?.was, live?.sample?.watch])
      if (report && latest !== shownNews) news.replaceChildren(...findings(report, live)) // untouched when nothing changed, so that text can be selected
      shownNews = latest
    }

    function findings(report, live) {
      const list = (items) => h('ul', {}, ...items.map((item) => h('li', { textContent: item })))
      const drifted = report.driftedAt !== null
      return [
        h('h2', { className: drifted ? 'bad' : '', textContent: drifted ? text.drifted(report.driftedAt + 1) : report.frame ? text.same : text.notYet }),
        drifted ? h('p', { textContent: text.since }) : null,
        drifted ? list(report.drift.slice(0, 12).map((d) => `${d.frame + 1} · ${text.drift[d.kind](d)}`)) : null,
        ...(report.errors.length + report.newErrors.length ? [h('h3', { textContent: text.errors }), list([
          ...report.errors.map((e) => `${e.frame + 1} · ${e.text} (${e.again ? text.again : text.notAgain})`),
          ...report.newErrors.map((e) => `${e.frame + 1} · ${e.text} (${text.fresh})`)])] : []),
        ...(live && watched.length && live.sample ? [h('h3', { textContent: text.watches }), h('table', {},
          h('tr', {}, h('th'), h('th', { textContent: text.was }), h('th', { textContent: text.now })),
          ...watched.map(([name]) => h('tr', {}, h('th', { textContent: name }), h('td', { textContent: shorten(live.was?.[name]) }), h('td', { textContent: shorten(live.sample.watch[name]) }))))] : []),
        ...(report.risks.length + report.differences.length || !report.comparesDrawing ? [h('h3', { textContent: text.risksTitle }), list([
          ...report.risks.map((name) => text.risk[name] ?? String(name)),
          ...(report.comparesDrawing ? [] : [text.noDrawing]),
          ...report.differences.map((d) => `${text.differs[d.name]}: ${d.was} → ${d.now}`)])] : []),
      ].filter(Boolean)
    }

    await session.open()
    update()
  }
}

const shorten = (value) => (typeof value === 'number' ? String(Math.round(value * 1000) / 1000) : String(value ?? '–'))

/** The same error in frame after frame is one line in the list, with how often it came. Everything else gets its own. */
function together(marks) {
  const list = []
  for (const [frame, kind, note] of marks) {
    const last = list.at(-1)
    if (kind === 'error' && last?.kind === kind && last.note === note) last.times++
    else list.push({ frame, kind, note, times: 1 })
  }
  return list
}

/** Bars for the timeline: from when to when each key or button was down. */
export function heldKeys(tape) {
  const lanes = new Map()
  const down = new Map()
  const lane = (name) => { if (!lanes.has(name)) lanes.set(name, []); return lanes.get(name) }
  for (const [frame, type, , values] of tape.inputs) {
    const name = isKey(type) ? values[2] || values[1] : /^(pointer|mouse|touch)(down|start|up|end|cancel)$/.test(type) ? (type.startsWith('touch') ? 'Touch' : 'Pointer') : null
    if (!name || type === 'keypress') continue
    if (/down$|start$/.test(type)) { if (!down.has(name)) down.set(name, frame) }
    else if (down.has(name)) { lane(name).push([down.get(name), frame]); down.delete(name) }
  }
  for (const [name, frame] of down) lane(name).push([frame, tape.times.length])
  if (lanes.has('Pointer')) lanes.delete('Touch') // the same finger, told twice
  return [...lanes].sort((a, b) => b[1].length - a[1].length)
}

function drawLanes(box, tape, inputs, text) {
  const n = tape.times.length
  const lane = (name, kind, title, ...shapes) => {
    const svg = s('svg', { viewBox: `0 0 ${n} 20`, preserveAspectRatio: 'none', class: kind, 'aria-hidden': 'true' })
    svg.append(...shapes)
    box.append(h('span', { textContent: name, title }), svg)
  }
  const thin = Math.max(n / 500, 0.5)
  if (tape.marks.length) {
    lane(text.lanes.marks, 'marks', '', ...tape.marks.map(([frame, kind, note]) => {
      const flag = s('rect', { x: frame, y: 1, width: thin * 2, height: 18, class: kind })
      const title = s('title', {})
      title.textContent = `${frame + 1} · ${kind === 'error' ? text.error : text.mark_}${note ? `: ${note}` : ''}`
      flag.append(title)
      return flag
    }))
  }
  for (const [name, bars] of inputs.slice(0, 6)) lane(name, 'input', '', ...bars.map(([from, to]) => s('rect', { x: from, y: 4, width: Math.max(to - from, thin), height: 12 })))
  const bin = Math.max(1, Math.floor(n / 600))
  let line = `M0 20`
  for (let i = 0; i < n; i += bin) {
    const y = 20 - Math.min(Math.max(...tape.times.slice(i, i + bin)) / 100, 50) * 0.4
    line += `L${i} ${y.toFixed(1)}L${Math.min(i + bin, n)} ${y.toFixed(1)}`
  }
  lane(text.lanes.time, 'time', '0–50 ms', s('path', { d: `${line}L${n} 20Z` }))
  if (tape.loads.length) lane(text.lanes.loads, 'loads', '', ...tape.loads.map(([frame]) => s('rect', { x: Math.max(0, frame), y: 5, width: thin, height: 10 })))
}
