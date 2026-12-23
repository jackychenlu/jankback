// What the player did: which events are written down, how they are packed, and how they are sent again.

const MODS = ['ctrlKey', 'shiftKey', 'altKey', 'metaKey']
const KEY = ['key', 'code', 'keyCode', 'location', 'repeat']
const MOUSE = ['clientX', 'clientY', 'screenX', 'screenY', 'button', 'buttons', 'movementX', 'movementY', 'detail']
const POINTER = [...MOUSE, 'pointerId', 'pointerType', 'isPrimary', 'pressure', 'width', 'height']
const WHEEL = [...MOUSE, 'deltaX', 'deltaY', 'deltaZ', 'deltaMode']
const TOUCH = ['identifier', 'clientX', 'clientY', 'screenX', 'screenY', 'pageX', 'pageY', 'radiusX', 'radiusY', 'force']

const FIELDS = {}
const kinds = (names, fields, Class) => names.split(' ').forEach((name) => { FIELDS[name] = { fields, Class } })
kinds('keydown keyup keypress', KEY, 'KeyboardEvent')
kinds('mousedown mouseup mousemove mouseover mouseout mouseenter mouseleave click dblclick auxclick contextmenu', MOUSE, 'MouseEvent')
kinds('pointerdown pointerup pointermove pointerover pointerout pointerenter pointerleave pointercancel gotpointercapture lostpointercapture', POINTER, 'PointerEvent')
kinds('wheel', WHEEL, 'WheelEvent')
kinds('touchstart touchend touchmove touchcancel', [], 'TouchEvent')

export const INPUT_TYPES = Object.keys(FIELDS)
export const isKey = (type) => type.startsWith('key')

const tidy = (v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v ?? 0)
const listOf = (touches) => [...touches].map((t) => TOUCH.map((name) => tidy(t[name])))

/** @returns the event as a short array of numbers and strings */
export function pack(event) {
  const { fields } = FIELDS[event.type]
  const mods = MODS.reduce((n, name, i) => n + (event[name] ? 1 << i : 0), 0)
  if (event.changedTouches) return [mods, listOf(event.changedTouches), listOf(event.touches), listOf(event.targetTouches)]
  return [mods, ...fields.map((name) => tidy(event[name]))]
}

export function unpack(type, [mods, ...values], target) {
  const { fields, Class } = FIELDS[type]
  const init = { bubbles: !/enter|leave$/.test(type), cancelable: true, composed: true, view: window }
  MODS.forEach((name, i) => { init[name] = Boolean(mods & (1 << i)) })
  fields.forEach((name, i) => { init[name] = values[i] })
  const set = {} // what the browser's own constructors leave out
  if (Class === 'TouchEvent') {
    const revive = (list) => Object.assign(list.map((t) => ({ target, ...Object.fromEntries(TOUCH.map((name, i) => [name, t[i]])) })), { item(i) { return this[i] ?? null } })
    set.changedTouches = revive(values[0])
    set.touches = revive(values[1])
    set.targetTouches = revive(values[2])
  }
  if (Class === 'KeyboardEvent') { set.keyCode = init.keyCode; set.which = init.keyCode }
  if ('movementX' in init) { set.movementX = init.movementX; set.movementY = init.movementY }
  const Maker = window[Class] ?? { PointerEvent: window.MouseEvent }[Class] ?? window.UIEvent
  const event = new Maker(type, init)
  if (Class === 'PointerEvent' && !window.PointerEvent) POINTER.slice(MOUSE.length).forEach((name) => { set[name] = init[name] })
  for (const [name, value] of Object.entries(set)) Object.defineProperty(event, name, { configurable: true, value })
  return event
}

/** Text the player types into a box is theirs. It is never written down. */
export function isTextBox(node) {
  return Boolean(node?.closest?.('textarea, select, [contenteditable=""], [contenteditable="true"], input:not([type=button], [type=submit], [type=reset], [type=image], [type=checkbox], [type=radio], [type=range])'))
}

/** An address for an element that also finds it in the next run. */
export function pathTo(node) {
  if (node === window) return 'window'
  if (node === document) return 'document'
  const steps = []
  for (let at = node; at?.parentElement; at = at.parentElement) {
    if (at.id && document.querySelectorAll(`#${CSS_escape(at.id)}`).length === 1) return [`#${CSS_escape(at.id)}`, ...steps].join(' > ')
    steps.unshift(`${at.localName}:nth-child(${[...at.parentElement.children].indexOf(at) + 1})`)
  }
  return ['html', ...steps].join(' > ')
}
const CSS_escape = (id) => (window.CSS?.escape ? window.CSS.escape(id) : id.replace(/[^\w-]/g, (c) => `\\${c}`))

export function find(path) {
  if (path === 'window') return window
  if (path === 'document') return document
  try { return document.querySelector(path) } catch { return null }
}
