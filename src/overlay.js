// The small bar a tester sees while recording. It lives in a shadow root, so that the game's styles do not reach it.
import { native } from './world.js'
import { pickText } from './text.js'

const STYLE = `
  :host { all: initial; position: fixed; top: 8px; right: 8px; z-index: 2147483647; font: 14px/1.4 system-ui, sans-serif; }
  div { display: flex; gap: 8px; align-items: center; padding: 6px 6px 6px 12px; border-radius: 8px; background: #17191dee; color: #f4f1ea; max-width: min(90vw, 420px); }
  button { font: inherit; color: inherit; background: #3a3f48; border: 0; border-radius: 6px; padding: 6px 12px; min-height: 32px; cursor: pointer; }
  button:first-of-type { background: #b3372b; }
  button:focus-visible { outline: 2px solid #f4f1ea; outline-offset: 2px; }
  span { font-variant-numeric: tabular-nums; }
`

export function showOverlay(recorder, host, download = downloadFile) {
  const text = pickText()
  const root = host.attachShadow({ mode: 'open' })
  const make = (name, content = '') => Object.assign(native.createElement.call(document, name), { textContent: content })
  const bar = make('div')
  bar.title = text.privacy
  const status = make('span', text.recording)
  status.setAttribute('role', 'status')
  const mark = make('button', text.mark)
  const save = make('button', text.save)
  mark.title = 'F9'
  save.title = 'F8'
  bar.append(status, mark, save)
  root.append(make('style', STYLE), bar)

  let note = 0
  const onMark = () => { recorder.mark(); status.textContent = text.marked; note = recorder.seconds + 1 }
  const onSave = () => {
    if (!recorder.running) return
    const tape = recorder.stop()
    const file = `jankback-${tape.made.slice(0, 19).replace(/[T:]/g, '-')}.json`
    download(file, JSON.stringify(tape))
    mark.remove()
    save.remove()
    status.textContent = text.saved(file)
  }
  mark.addEventListener('click', onMark)
  save.addEventListener('click', onSave)
  const tick = () => {
    if (!recorder.running) return
    if (recorder.seconds >= note) status.textContent = `${text.recording} ${Math.floor(recorder.seconds / 60)}:${String(Math.floor(recorder.seconds % 60)).padStart(2, '0')}`
    native.setTimeout(tick, 250)
  }
  tick()
  const place = () => document.documentElement.append(host) // beside the body, where it cannot shift the game's own elements
  if (document.body) place()
  else document.addEventListener('DOMContentLoaded', place, { once: true })
  return { onMark, onSave }
}

function downloadFile(name, content) {
  const link = native.createElement.call(document, 'a')
  link.href = URL.createObjectURL(new Blob([content], { type: 'application/json' }))
  link.download = name
  link.click()
  native.setTimeout(() => URL.revokeObjectURL(link.href), 10000)
}
