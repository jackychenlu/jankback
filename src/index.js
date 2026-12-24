// One file, three jobs. Which one it does depends on how the page was opened.
import { Recorder } from './record.js'
import { Replay } from './replay.js'
import { showOverlay } from './overlay.js'
import { openPlayer } from './player.js'
import { isKey } from './input.js'
import { FRAME_NAME } from './tape.js'

const script = document.currentScript
const settings = script?.dataset ?? {}
const api = { mode: 'off', watch() {}, mark() {} } // harmless in the game you ship
window.jankback = api

const host = parentHost()
if ('player' in settings) {
  api.mode = 'player'
  const start = () => { api.player = openPlayer(document.body) }
  if (document.body) start()
  else document.addEventListener('DOMContentLoaded', start, { once: true })
} else if (host) {
  const replay = new Replay(host.tape, host)
  Object.assign(api, { mode: 'replay', replay, watch: (name, read) => void replay.world.watches.set(name, read) })
} else if ('record' in settings || new URLSearchParams(location.search).get('jankback') === 'record') {
  const box = document.createElement('jankback-bar')
  let keys
  const isOwn = (event) => {
    if (event.code !== 'F8' && event.code !== 'F9') {
      if (!event.composedPath().includes(box)) return false
      if (isKey(event.type)) event.stopImmediatePropagation() // a note is typed to us, not to the game
      return true
    }
    event.stopImmediatePropagation()
    if (event.type === 'keydown' && !event.repeat) keys[event.code === 'F9' ? 'onMark' : 'onSave']()
    return true
  }
  const recorder = new Recorder({ saveStorage: 'storage' in settings, late: document.readyState !== 'loading', isOwn })
  Object.assign(api, { mode: 'record', recorder, watch: (name, read) => void recorder.world.watches.set(name, read), mark: (text) => recorder.mark(text) })
  keys = showOverlay(recorder, box)
}

function parentHost() {
  try { return window.frameElement?.name === FRAME_NAME ? window.parent.__jankbackHost : undefined } catch { return undefined } // in someone else's frame
}
