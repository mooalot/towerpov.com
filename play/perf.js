// The page's measurement mode (docs/web.md, "Measuring"): loaded by boot.js only for
// `?perf=1`. Collects the time between animation frames and, from the game (webperf.rs), what
// each frame cost it, and every few seconds writes one JSON line to the console. Only on a
// loopback address is the line also sent, and only to the page's own server (scripts/web-perf.py).

const SEND_EVERY_MS = 3000;
const COLLECTOR = "perf";
const LOOPBACK = ["127.0.0.1", "localhost", "[::1]"];
// Frame intervals over these are counted (ms): a little over 60, 30 and 20 frames a second.
const OVER_MS = [17.7, 34.4, 51];

export async function measure(game) {
  const query = location.search;
  game.web_perf_start(query);
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
  const info = adapter?.info ?? {};
  const about = {
    ua: navigator.userAgent,
    query,
    adapter: [info.vendor, info.architecture, info.device, info.description].filter(Boolean).join(" "),
    features: adapter ? [...adapter.features].sort() : [],
    preferred: navigator.gpu.getPreferredCanvasFormat(),
  };
  let gaps = [];
  let last = 0;
  let sent = performance.now();
  let stage = 0;
  const tick = (now) => {
    requestAnimationFrame(tick);
    const next = game.web_perf_stage();
    if (next !== stage || now - sent > SEND_EVERY_MS) {
      report();
      sent = now;
      stage = next;
    }
    if (last) gaps.push(now - last);
    last = now;
  };
  const report = () => {
    const inner = game.web_perf();
    if (!inner || !gaps.length) return void (gaps = []);
    const sorted = [...gaps].sort((a, b) => a - b);
    const at = (p) => sorted[Math.round(p * (sorted.length - 1))];
    const line = {
      ...about,
      ...JSON.parse(`{${inner}}`),
      dpr: devicePixelRatio,
      css: [innerWidth, innerHeight],
      hidden: document.hidden,
      focus: document.hasFocus(),
      mean: gaps.reduce((a, b) => a + b, 0) / gaps.length,
      p50: at(0.5),
      p95: at(0.95),
      p99: at(0.99),
      worst: at(1),
      over: OVER_MS.map((ms) => gaps.filter((g) => g > ms).length),
      gaps_ms: gaps.map((g) => Math.round(g * 10) / 10),
    };
    gaps = [];
    const body = JSON.stringify(line);
    console.log(`perf: ${body}`);
    if (LOOPBACK.includes(location.hostname)) fetch(COLLECTOR, { method: "POST", body }).catch(() => {});
  };
  requestAnimationFrame(tick);
}
