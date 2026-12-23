// Turns everything a game draws in one frame into one number. Two runs that place every sprite in the same spot give the
// same number, whatever the screen shows, so no pixels have to be read back or compared.

const D2 = `drawImage fillRect clearRect strokeRect fillText strokeText setTransform transform translate rotate scale
  moveTo lineTo arc arcTo bezierCurveTo quadraticCurveTo rect ellipse fill stroke`.split(/\s+/)
const GL = `drawArrays drawElements drawArraysInstanced drawElementsInstanced drawRangeElements bufferData bufferSubData
  clearColor viewport`.split(/\s+/)
const WHOLE = 256 // numbers of a long array that are all read; the rest is sampled

const f64 = new Float64Array(1)
const i32 = new Int32Array(f64.buffer)
let h = 0

const mix = (n) => { h = Math.imul(h ^ n, 0x5bd1e995); h ^= h >>> 15 }

function mixArray(view) {
  const { buffer, byteOffset, byteLength } = view.buffer ? view : { buffer: view, byteOffset: 0, byteLength: view.byteLength }
  const words = byteOffset % 4 === 0 && byteLength >= 4
  const a = words ? new Int32Array(buffer, byteOffset, byteLength >> 2) : new Uint8Array(buffer, byteOffset, byteLength)
  mix(byteLength)
  const head = Math.min(a.length, WHOLE)
  for (let i = 0; i < head; i++) mix(a[i])
  const stride = Math.max(1, Math.ceil((a.length - head) / WHOLE))
  for (let i = head; i < a.length; i += stride) mix(a[i])
}

function mixValue(v) {
  if (typeof v === 'number') { f64[0] = v; mix(i32[0]); mix(i32[1]) }
  else if (typeof v === 'string') for (let i = 0; i < v.length; i++) mix(v.charCodeAt(i))
  else if (typeof v === 'boolean') mix(v ? 1 : 2)
  else if (ArrayBuffer.isView(v) || v instanceof ArrayBuffer) mixArray(v)
  else if (Array.isArray(v)) v.forEach(mixValue)
}

function listen(proto, names, isActive) {
  for (const name of names) {
    const real = proto[name]
    if (typeof real !== 'function') continue
    const tag = [...name].reduce((n, c) => Math.imul(n, 31) + c.charCodeAt(0) | 0, 7)
    proto[name] = function (...args) {
      if (isActive()) { mix(tag); args.forEach(mixValue) }
      return real.apply(this, args)
    }
  }
}

/** The limits a renderer adapts to. Phaser, for one, groups sprites differently on another graphics card. */
function describeGpu(gl) {
  const keep = h
  h = 1
  for (const id of [0x8872, 0x8b4d, 0x0d33, 0x8dfb, 0x8dfd, 0x8dfc]) mixValue(gl.getParameter(id) ?? 0) // texture units and sizes, uniforms, varyings
  mixValue((gl.getSupportedExtensions() ?? []).sort().join())
  const gpu = h >>> 0
  h = keep
  return gpu
}

/** @returns {{ take(): number, gpu: number }} take() gives the number for what was drawn since the last call */
export function watchDrawing(onRisk) {
  const state = { gpu: 0, take() { const n = h >>> 0; h = 0; return n } }
  let quiet = false // our own snapshots and probes are not part of the game
  state.quietly = (f) => { quiet = true; try { return f() } finally { quiet = false } }
  const isActive = () => !quiet
  if (window.CanvasRenderingContext2D) listen(CanvasRenderingContext2D.prototype, D2, isActive)
  for (const C of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) {
    if (!C) continue
    const uniforms = Object.getOwnPropertyNames(C.prototype).filter((n) => /^uniform(Matrix)?\d/.test(n))
    listen(C.prototype, [...GL, ...uniforms], isActive)
  }
  for (const C of [window.HTMLCanvasElement, window.OffscreenCanvas]) {
    const real = C?.prototype.getContext
    if (!real) continue
    C.prototype.getContext = function (type, ...rest) {
      const context = real.call(this, type, ...rest)
      if (context && /webgl/.test(type) && !state.gpu) state.gpu = describeGpu(context)
      if (context && type === 'webgpu') onRisk('webgpu')
      return context
    }
  }
  return state
}
