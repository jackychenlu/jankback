<div align="center">

<h1>jankback ⏪</h1>

<p align="center">
  <img src="https://img.shields.io/badge/works%20with-Phaser%20%C2%B7%20three.js%20%C2%B7%20canvas%20games-c0392b?style=for-the-badge" alt="works with: Phaser · three.js · canvas games">
  <img src="https://img.shields.io/badge/recording-one%20small%20JSON%20file-2f81c1?style=for-the-badge" alt="recording: one small JSON file">
  <img src="https://img.shields.io/badge/testers%20install-nothing-3d8b5f?style=for-the-badge" alt="testers install: nothing">
  <img src="https://img.shields.io/badge/license-MIT-30363d?style=for-the-badge" alt="license: MIT">
</p>

<h3>English | <a href="README.zh-TW.md">繁體中文</a></h3>

A tester plays your web game, something breaks, and they send you <b>one small file</b>.<br>
You open it and watch the same bug happen again, frame by frame, in the running game.

<br>

![The player: the game just after the score turned into Infinity, with a timeline of keys, marks and frame times below it](docs/player.png)

</div>

A recording is not a video. It holds what the player did and what the game was told: input, random numbers, the length of every frame, and when each file arrived. The replay runs your real game on that, so you can stop it at any frame and look around with the browser's own developer tools.

It works with Phaser, three.js, and other games that draw on a canvas. The tester installs nothing.

## Features 🎯

- [x] **One script tag** in your page, and it does nothing until someone records
- [x] **Testers press "It broke!"** at the moment it happens and add a few words
- [x] **Runs the game again**, so you can use the debugger, not only look at pictures
- [x] **Step frame by frame**, forward and back, or play at 0.1× to 4×
- [x] **A timeline** of keys, marks, errors, slow frames and arriving files
- [x] **Watch your own numbers**, as they were and as they are now
- [x] **Tells you when a replay drifts**, and names the first frame that differs
- [x] **Small and readable:** about 15 KB of plain JSON for 7 seconds of the Phaser example
- [x] **No screen, no typed text, no cookies** in the file

## What it looks like 📺

**The tester** sees a small bar in the corner while playing:

![The Phaser example while it is being recorded, with the buttons "It broke!" and "Save" in the corner](docs/recording.png)

**You** get the running game, with everything that happened on a timeline:

![The same recording in the player, stopped near the end, with the watched values as recorded and as they are now](docs/replay.png)

## How it works 🧭

```mermaid
sequenceDiagram
    participant T as Tester's browser
    participant F as recording.json
    participant Y as Your browser
    T->>T: Plays with ?jankback=record
    T->>F: Keys, pointer, random numbers,<br>frame times, file arrivals
    Note over T: Presses "It broke!"
    F->>Y: Sent by mail or chat
    Y->>Y: Your real game runs again<br>on the recorded input
    Y-->>Y: Every frame compared<br>with the recording
```

In both runs the game gets its time, random numbers, timers and finished downloads from [`src/world.js`](src/world.js), at the start of a numbered frame. A recording writes down in which frame each thing happened. A replay waits for that frame, and if a file is late it holds the game until the file is there.

One side effect: a file reaches the game up to one frame later than it would without jankback, and code after an `await` runs at the end of the frame.

## Set up 🚀

1. Copy [`dist/jankback.js`](dist/jankback.js) and [`dist/jankback.html`](dist/jankback.html) into the folder of your game's page. With Vite, that is `public/`.
2. Make it the **first** script on the page:

```html
<script src="jankback.js"></script>
```

Without `?jankback=record` in the address it changes nothing, so it can stay in your test builds.

## Use 🎮

**The tester** opens the game with `?jankback=record`, plays, presses **It broke!** (or F9) when something goes wrong, and **Save** (or F8). They can write what went wrong in their own words, then save the file and send it to you. On phones that can share files, **Send it…** opens the share menu.

For a build that only testers get, `<script src="jankback.js" data-record></script>` records every time, without `?jankback=record`.

**You** open `jankback.html` next to your game, on a local web server, and drop the file on it.

- What the tester wrote is at the top of the list on the side, with every mark and error under it. Press one to go there.
- Play at 0.1× to 4×, or step one frame at a time (← →, with Shift ten frames).
- The timeline shows which keys were down, marks, errors, slow frames, and when files arrived.
- Going back runs the game again from the start. The last 120 frames are kept as pictures, so small steps back are instant.

### Watch your own numbers

```js
window.jankback?.watch('player.x', () => player.x)
window.jankback?.mark('boss spawned')
```

The player shows each watched value as it was when recorded and as it is now.

## When the replay is no longer the same run 🔀

A replay can drift. The game may have changed, or it may use something that jankback does not control. **jankback tells you instead of hiding it.** It compares every frame with the recording and names the first one that differs, and how:

- how many random numbers the game asked for
- everything it drew, as one number per frame (sprite positions, matrices, text)
- the values you watch
- which files arrived, and their sizes

Everything after that frame is hatched on the timeline. If you fixed the bug, this is what you should see: the runs part at the frame where the bug was.

Drawing is compared by what the game sent to the canvas, not by pixels. A phone's recording can therefore be checked on your computer. If the graphics cards have different limits, drawing is not compared, and the player says so.

## What can make a replay drift 🧨

The player lists the ones it noticed in your game.

- Web Workers, AudioWorklets, `MessageChannel`, and code loaded while the game runs
- Servers: WebSocket, WebRTC and changing API answers. **This is for single-player games.**
- CSS animations, `<video>` and `<audio>` elements
- IndexedDB and cookies
- A different browser. `Math.sin` and its friends may differ in the last digit, and physics can make that grow.
- WebGPU: the game replays, but its drawing is not compared
- A hot-reloading development server. Use a build.

Some things do not work in a replay at all: text typed into boxes (see below), and games that check `event.isTrusted`.

## What is in the file 🔒

Plain JSON, so you can read it. Teacup Rush, the Phaser example, takes about 15 KB for 7 seconds; a lot of pointer movement takes more.

- **In it:** what the tester wrote, keys, pointer, touches, wheel, gamepad, frame times, names and sizes of loaded files, browser name and version, language, time zone, window size, error messages, your watched values, and the page's name with its `?query`.
- **Not in it:** the screen, sound, the text typed into text boxes, passwords, cookies, and file contents.
- **Saved games** (`localStorage`) are left out, and the player mentions it. To include them, write `<script src="jankback.js" data-storage>`. Look at what your game keeps there first.

While recording, `Math.random` and `crypto.getRandomValues` are predictable. Do not make real keys or passwords in that tab.

A replay keeps its own empty storage and is silent. It does not touch your saves.

## Try the examples 🧪

```sh
git clone https://github.com/jackychenlu/jankback
cd jankback
npm install
npm start
```

- <http://localhost:8080/phaser/?jankback=record>: **Teacup Rush.** The score sometimes turns into `Infinity`.
- <http://localhost:8080/three/?jankback=record>: **Marble Alley.** The marble sometimes jumps through a wall.

Then open `jankback.html` in the same folder. `npm test` runs the tests, `npm run build` makes `dist/`.

## Status ✅

This is a first version, and **no person has tried it by hand yet.** For this README the Phaser example was recorded and played back once in headless Chromium 158 on Linux: 63 frames, no difference found. What has been tested, automatically:

| | |
|---|---|
| Phaser 4.3 (WebGL and canvas) and three.js 0.188 (WebGL 2) | Two small games with a bug each, recorded with uneven frames and slow files. Every frame of the replay had the same pixels as the recording |
| Clocks, timers, random numbers, file races, keys, pointer, touch, wheel, errors | Small test pages |
| Gamepad, share menu, sound clock, pointer lock, losing focus | Against stand-ins, not real devices |
| The player page | Buttons, timeline and text. The first picture in this README was laid out without a browser, the other two were taken in Chromium |

The tests run in Node with [jsdom](https://github.com/jsdom/jsdom), with real WebGL on the CPU. Not tried: Firefox and Safari, phones, real sound, engines other than these two, Phaser 3, and physics engines that use WebAssembly.

## Questions 🤔

### ❓ The replay stands still

It holds the game until a file that arrived in this frame of the recording has arrived again. Open the player beside the same build of the game, on a web server and not from disk.

### ❓ It works for me but the replay says "differs"

That is the tool doing its job. If you fixed the bug, the runs part at the frame where the bug was. If you didn't change anything, look at the list of things that can make a replay drift.

### ❓ Can I leave it in the public version?

It changes nothing without `?jankback=record`, so it can stay in your test builds. Whether players of the public version should be able to record is up to you.

## Similar tools 🧰

| | What it is for |
|---|---|
| [rrweb](https://github.com/rrweb-io/rrweb) | Replays changes to a page's HTML. It does not run your game again |
| [playproof](https://github.com/EmirhanOzl/playproof) | Plays a game from a script you write, to check animation, crashes and layout |
| [playonce](https://github.com/chodingcoder/playonce) | Closest to this one: a person plays once, and a coding agent gets the replay. A command-line tool that needs Node and Chrome on the recording computer, runs at a fixed 60 fps, and reports in text and still images |
| [playtape](https://github.com/jackychenlu/playtape) | Records promo clips from a script |

jankback is for the case where the person who finds the bug is not the person who fixes it. It keeps the real, uneven frame times, because some bugs only happen when a computer stutters.

## License 📝

MIT, see [LICENSE](LICENSE).
