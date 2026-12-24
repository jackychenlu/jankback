# jankback

A tester plays your web game, something breaks, and they send you one small file. You open it and watch the same bug happen again, frame by frame, in the running game.

![The player: the game just after the score turned into Infinity, with a timeline of keys, marks and frame times below it](docs/player.png)

[繁體中文](README.zh-TW.md)

A recording is not a video. It holds what the player did and what the game was told: input, random numbers, the length of every frame, and when each file arrived. The replay runs your real game on that, so you can stop it at any frame and look around with the browser's own developer tools.

It works with Phaser, three.js, and other games that draw on a canvas. The tester installs nothing.

## Set up

1. Copy [`dist/jankback.js`](dist/jankback.js) and [`dist/jankback.html`](dist/jankback.html) into the folder of your game's page. With Vite, that is `public/`.
2. Make it the **first** script on the page:

```html
<script src="jankback.js"></script>
```

Without `?jankback=record` in the address it changes nothing, so it can stay in your test builds.

## Use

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

## When the replay is no longer the same run

A replay can drift. The game may have changed, or it may use something that jankback does not control. **jankback tells you instead of hiding it.** It compares every frame with the recording and names the first one that differs, and how:

- how many random numbers the game asked for
- everything it drew, as one number per frame (sprite positions, matrices, text)
- the values you watch
- which files arrived, and their sizes

Everything after that frame is hatched on the timeline. If you fixed the bug, this is what you should see: the runs part at the frame where the bug was.

Drawing is compared by what the game sent to the canvas, not by pixels. A phone's recording can therefore be checked on your computer. If the graphics cards have different limits, drawing is not compared, and the player says so.

## What can make a replay drift

The player lists the ones it noticed in your game.

- Web Workers, AudioWorklets, `MessageChannel`, and code loaded while the game runs
- Servers: WebSocket, WebRTC and changing API answers. **This is for single-player games.**
- CSS animations, `<video>` and `<audio>` elements
- IndexedDB and cookies
- A different browser. `Math.sin` and its friends may differ in the last digit, and physics can make that grow.
- WebGPU: the game replays, but its drawing is not compared
- A hot-reloading development server. Use a build.

Some things do not work in a replay at all: text typed into boxes (see below), and games that check `event.isTrusted`.

## What is in the file

Plain JSON, so you can read it. Teacup Rush, the Phaser example, takes about 15 KB for 7 seconds; a lot of pointer movement takes more.

- **In it:** what the tester wrote, keys, pointer, touches, wheel, gamepad, frame times, names and sizes of loaded files, browser name and version, language, time zone, window size, error messages, your watched values, and the page's name with its `?query`.
- **Not in it:** the screen, sound, the text typed into text boxes, passwords, cookies, and file contents.
- **Saved games** (`localStorage`) are left out, and the player mentions it. To include them, write `<script src="jankback.js" data-storage>`. Look at what your game keeps there first.

While recording, `Math.random` and `crypto.getRandomValues` are predictable. Do not make real keys or passwords in that tab.

A replay keeps its own empty storage and is silent. It does not touch your saves.

## Similar tools

| | What it is for |
|---|---|
| [rrweb](https://github.com/rrweb-io/rrweb) | Replays changes to a page's HTML. It does not run your game again |
| [playproof](https://github.com/EmirhanOzl/playproof) | Plays a game from a script you write, to check animation, crashes and layout |
| [playonce](https://github.com/chodingcoder/playonce) | Closest to this one: a person plays once, and a coding agent gets the replay. A command-line tool that needs Node and Chrome on the recording computer, runs at a fixed 60 fps, and reports in text and still images |
| [playtape](https://github.com/jackychenlu/playtape) | Records promo clips from a script |

jankback is for the case where the person who finds the bug is not the person who fixes it. It keeps the real, uneven frame times, because some bugs only happen when a computer stutters.

## Status

This is a first version. **No person has tried it by hand, and it has not run in a real browser yet.** What has been tested, automatically:

| | |
|---|---|
| Phaser 4.3 (WebGL and canvas) and three.js 0.188 (WebGL 2) | Two small games with a bug each, recorded with uneven frames and slow files. Every frame of the replay had the same pixels as the recording |
| Clocks, timers, random numbers, file races, keys, pointer, touch, wheel, errors | Small test pages |
| Gamepad, share menu, sound clock, pointer lock, losing focus | Against stand-ins, not real devices |
| The player page | Buttons, timeline and text. The picture above was laid out without a browser, so its look there may differ |

The tests run in Node with [jsdom](https://github.com/jsdom/jsdom), with real WebGL on the CPU. Not tried: Chrome, Firefox and Safari, phones, real sound, engines other than these two, Phaser 3, and physics engines that use WebAssembly.

## Try the examples

```sh
git clone https://github.com/jackychenlu/jankback
cd jankback
npm install
npm start
```

- <http://localhost:8080/phaser/?jankback=record>: **Teacup Rush.** The score sometimes turns into `Infinity`.
- <http://localhost:8080/three/?jankback=record>: **Marble Alley.** The marble sometimes jumps through a wall.

Then open `jankback.html` in the same folder. `npm test` runs the tests, `npm run build` makes `dist/`.

## How it works

In both runs the game gets its time, random numbers, timers and finished downloads from [`src/world.js`](src/world.js), at the start of a numbered frame. A recording writes down in which frame each thing happened. A replay waits for that frame, and if a file is late it holds the game until the file is there.

One side effect: a file reaches the game up to one frame later than it would without jankback, and code after an `await` runs at the end of the frame.

## License

MIT
