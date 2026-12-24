// The file that a recording makes. Plain JSON, so that anyone can read what is in it before sending it.
//
//   page      the game's page, next to the player page or in a folder below it
//   times     the length of every frame, in hundredths of a millisecond
//   inputs    [frame, type, target, values], sent before that frame runs
//   loads     [frame, name, size], delivered when that frame starts; frame -1: the page was stuck without it; size -1: it failed
//   randoms   how often the game asked for a random number in each frame, as [count, how many frames in a row, …]
//   draws     one number for everything drawn in each frame, in base 36
//   reads     answers that change over time: { name: [frame, value, frame, value, …] }
//   watches   the same shape, for the values the game's author chose with jankback.watch
//   marks     [frame, 'mark' | 'error', text]
//   note      what the tester wrote about it, if anything

export const VERSION = 1
export const NOTE_LENGTH = 1000
export const FRAME_NAME = 'jankback-replay' // tells the game's page that it is inside the player

export const runs = (list) => {
  const out = []
  for (const n of list) {
    if (out.length && out.at(-2) === n) out[out.length - 1]++
    else out.push(n, 1)
  }
  return out
}
export const unrun = (list) => {
  const out = []
  for (let i = 0; i < list.length; i += 2) for (let k = 0; k < list[i + 1]; k++) out.push(list[i])
  return out
}

/** Reads one of the [frame, value, frame, value, …] lists. Frames must be asked for in order. */
export function follower(list) {
  let i = 0
  let value
  return (frame) => {
    while (i < list.length && list[i] <= frame) { value = list[i + 1]; i += 2 }
    return value
  }
}

export const secondsAt = (tape, frame) => tape.times.slice(0, frame).reduce((a, b) => a + b, 0) / 100000

/** Checks a file someone sent. It decides which page is opened, so it is not trusted. */
export function readTape(text) {
  let tape
  try { tape = JSON.parse(text) } catch { throw new TapeError('not-json') }
  if (!tape || typeof tape !== 'object' || !Number.isInteger(tape.jankback)) throw new TapeError('not-a-tape')
  if (tape.jankback !== VERSION) throw new TapeError('version')
  const lists = ['times', 'inputs', 'targets', 'loads', 'pending', 'randoms', 'marks', 'risks', 'view']
  if (lists.some((name) => !Array.isArray(tape[name])) || typeof tape.draws !== 'string' || typeof tape.page !== 'string') throw new TapeError('damaged')
  if (!tape.times.length || !tape.times.every((n) => Number.isInteger(n) && n >= 0)) throw new TapeError('damaged')
  const frames = tape.randoms.reduce((sum, n, i) => sum + (i % 2 ? n : 0), 0) // counted before unpacking: a bad file could ask for billions
  if (frames !== tape.times.length || tape.draws.split(' ').length !== tape.times.length) throw new TapeError('damaged')
  for (const name of ['reads', 'watches', 'env']) if (!tape[name] || typeof tape[name] !== 'object') throw new TapeError('damaged')
  if (tape.note !== undefined && typeof tape.note !== 'string') throw new TapeError('damaged')
  return tape
}

export class TapeError extends Error {
  constructor(code) { super(code); this.code = code }
}
