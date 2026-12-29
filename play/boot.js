// Starts Tower POV in the page (docs/web.md): checks the browser, downloads the program and
// the sounds with one progress bar, decodes the sounds with the browser's own decoder and
// starts the game. `window.towerpov` is what the game calls back (crates/game/src/web.rs).
// scripts/make-web.sh fills in 7d0153a48b1a and the sizes.

const BUILD = "7d0153a48b1a";
const SIZES = { wasm: 9106802, pack: 9748255 };

const cover = document.getElementById("cover");
const text = document.getElementById("text");
const fill = document.getElementById("fill");
const bar = document.getElementById("bar");
const canvas = document.getElementById("game");
let failed = false;
let heart = null;
let tick = null;

function progress(part) {
  const p = Math.min(1, part);
  fill.style.transform = `scaleX(${p})`;
  bar.setAttribute("aria-valuenow", String(Math.round(p * 100)));
}

window.towerpov = {
  // The game cannot start or has stopped: the first reason stays.
  fail(message) {
    if (failed) return;
    failed = true;
    if (document.pointerLockElement) document.exitPointerLock();
    text.textContent = message;
    cover.classList.add("failed");
    cover.hidden = false;
  },
  // The first frame is on the canvas.
  ready() {
    if (failed) return;
    progress(1);
    cover.hidden = true;
    canvas.focus();
  },
  // Say what comes next, and let the page draw it before the long work starts.
  step(message) {
    text.textContent = message;
    return new Promise((done) => setTimeout(done, 60));
  },
  // An online match goes on while the page is hidden. The browser then draws no frames and
  // slows the page's own timers down, but not a worker's: one calls the game steadily.
  beat(on) {
    if (heart) heart.terminate();
    heart = null;
    if (!on || !tick) return;
    const url = URL.createObjectURL(new Blob(["setInterval(() => postMessage(0), 16)"]));
    heart = new Worker(url);
    URL.revokeObjectURL(url);
    heart.onmessage = tick;
  },
};

// The game takes every key it is sent; these stay the browser's (reload, full screen, tools).
for (const type of ["keydown", "keyup"]) {
  window.addEventListener(type, (e) => {
    if (e.metaKey || ["F5", "F11", "F12"].includes(e.code)) e.stopImmediatePropagation();
  }, true);
}

// A file as bytes; `got(n)` hears how many have arrived (after decompression).
async function download(url, got) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  const parts = [];
  let n = 0;
  for (const reader = r.body.getReader(); ; ) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got((n += value.length));
  }
  const all = new Uint8Array(n);
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  return all;
}

// 16-bit WAV bytes of a decoded clip: what the game's own reader takes.
function wav(buffer) {
  const channels = buffer.numberOfChannels;
  const n = buffer.length * channels;
  const out = new DataView(new ArrayBuffer(44 + n * 2));
  const word = (at, s) => [...s].forEach((c, i) => out.setUint8(at + i, c.charCodeAt(0)));
  word(0, "RIFF");
  out.setUint32(4, 36 + n * 2, true);
  word(8, "WAVEfmt ");
  out.setUint32(16, 16, true);
  out.setUint16(20, 1, true);
  out.setUint16(22, channels, true);
  out.setUint32(24, buffer.sampleRate, true);
  out.setUint32(28, buffer.sampleRate * channels * 2, true);
  out.setUint16(32, channels * 2, true);
  out.setUint16(34, 16, true);
  word(36, "data");
  out.setUint32(40, n * 2, true);
  const pcm = new Int16Array(out.buffer, 44);
  for (let c = 0; c < channels; c++) {
    const from = buffer.getChannelData(c);
    for (let i = 0, k = c; i < from.length; i++, k += channels) {
      pcm[k] = Math.max(-32768, Math.min(32767, Math.round(from[i] * 32768)));
    }
  }
  return new Uint8Array(out.buffer);
}

async function unzip(bytes) {
  const out = new Response(bytes).body.pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(out).arrayBuffer());
}

// The pack: index length (u32), index (JSON: name, at, len, and rate for an Opus clip or gz for
// a zipped file), then the files. A clip that does not decode is left out; the game then makes
// that sound itself.
async function unpack(pack, give) {
  const size = new DataView(pack.buffer).getUint32(0, true);
  const index = JSON.parse(new TextDecoder().decode(pack.subarray(4, 4 + size)));
  const data = pack.subarray(4 + size);
  await Promise.all(index.map(async (f) => {
    const bytes = data.slice(f.at, f.at + f.len);
    if (!f.rate) return give(f.name, f.gz ? await unzip(bytes) : bytes);
    try {
      const decoder = new OfflineAudioContext(1, 1, f.rate);
      give(f.name, wav(await decoder.decodeAudioData(bytes.buffer)));
    } catch (e) {
      console.warn(`sound ${f.name} does not decode here: ${e}`);
    }
  }));
}

async function start() {
  if (!navigator.gpu) {
    return window.towerpov.fail("This browser cannot run the game: it has no WebGPU. Try a current Chrome, Edge or Safari on a computer.");
  }
  if (!matchMedia("(any-pointer: fine)").matches) {
    return window.towerpov.fail("The browser version is played with a mouse and keyboard. Open this page on a computer, or get the game free on Meta Quest.");
  }
  const have = { wasm: 0, pack: 0 };
  const show = (what) => (n) => {
    have[what] = n;
    progress((0.9 * (have.wasm + have.pack)) / (SIZES.wasm + SIZES.pack));
  };
  const [game, wasm, pack] = await Promise.all([
    import(`./towerpov.js?v=${BUILD}`),
    download(`towerpov.wasm?v=${BUILD}`, show("wasm")),
    download(`sounds.pack?v=${BUILD}`, show("pack")),
  ]);
  text.textContent = "Tuning the instruments";
  await game.default({ module_or_path: wasm });
  tick = () => { if (!failed) game.web_tick(); };
  await unpack(pack, game.web_asset);
  progress(0.95);
  // (`?perf=1`: the measurement mode, docs/web.md.)
  if (new URLSearchParams(location.search).get("perf") === "1") {
    await (await import(`./perf.js?v=${BUILD}`)).measure(game);
  }
  await game.web_start();
}

start().catch((e) => {
  console.error(e);
  window.towerpov.fail("The game could not be loaded. Check your connection and reload the page.");
});
