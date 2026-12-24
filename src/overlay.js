// The small bar a tester sees while recording. It lives in a shadow root, so that the game's styles do not reach it.
import { native } from './world.js'
import { pickText } from './text.js'
import { NOTE_LENGTH } from './tape.js'

const STYLE = `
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
  const onMark = () => {
    if (!recorder.running) return
    recorder.mark()
    status.textContent = text.marked
    note = recorder.seconds + 1
  }
  // The first press ends the recording and asks what went wrong, the second one makes the file.
  let finish
  const onSave = () => {
    if (!recorder.running) return void finish?.()
    const tape = recorder.stop()
    const name = `jankback-${tape.made.slice(0, 19).replace(/[T:]/g, '-')}.json`
    const words = make('textarea')
    words.maxLength = NOTE_LENGTH
    words.id = 'note'
    const label = make('label', text.what)
    label.htmlFor = 'note'
    const keep = make('button', text.saveFile)
    keep.title = 'F8'
    const content = () => JSON.stringify({ ...tape, ...(words.value.trim() && { note: words.value.trim() }) })
    // Whoever closes the page now would lose the recording, so the browser asks first.
    const stay = (event) => event.preventDefault()
    window.addEventListener('beforeunload', stay)
    const done = (message) => { window.removeEventListener('beforeunload', stay); status.textContent = message }
    finish = () => { download(name, content()); done(text.saved(name)) }
    keep.addEventListener('click', finish)
    const buttons = [keep]
    if (canShare(name)) { // phones hide downloaded files well, but they are good at passing one on
      const share = make('button', text.share)
      share.addEventListener('click', () => {
        navigator.share({ files: [asFile(name, content())] }).then(() => done(text.shared), (error) => { if (error.name !== 'AbortError') finish() })
      })
      buttons.unshift(share)
    }
    status.textContent = ''
    bar.className = 'ask'
    bar.replaceChildren(label, words, ...buttons, status)
    words.focus()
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

// Browsers only pass on kinds of files they know, and JSON is not one of them. The player reads the text file just as well.
const asFile = (name, content) => new File([content], name.replace(/json$/, 'txt'), { type: 'text/plain' })
function canShare(name) {
  try { return Boolean(navigator.canShare?.({ files: [asFile(name, '{}')] })) } catch { return false }
}

function downloadFile(name, content) {
  const link = native.createElement.call(document, 'a')
  link.href = URL.createObjectURL(new Blob([content], { type: 'application/json' }))
  link.download = name
  link.click()
  native.setTimeout(() => URL.revokeObjectURL(link.href), 10000)
}
