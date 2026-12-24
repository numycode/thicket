// Browser test with a stand-in for YouTube, so it can't trigger the rate limit. How to run it: NOTES.md, "Testing without YouTube".
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

const SITE = 'http://thicket.test';
const MOCK = `window.YT = {PlayerState: {ENDED: 0, PLAYING: 1, PAUSED: 2}, Player: function (id, o) {
  let st = -1, v = {}; window.set = s => { st = s; o.events.onStateChange({data: s}); };
  Object.assign(this, {loadVideoById: x => { v = x; window.last = x.videoId; setTimeout(() => set(1), 10); }, cueVideoById: x => v = x,
    playVideo: () => set(1), pauseVideo: () => set(2), stopVideo: () => st = 5, getPlayerState: () => st, getCurrentTime: () => 100, getDuration: () => 1500,
    mute() {}, unMute() {}, setVolume() {}, getOption: () => [], setOption() {}, destroy() {}});
  setTimeout(() => o.events.onReady({}), 10); }}; onYouTubeIframeAPIReady();`;

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ timezoneId: 'America/New_York', viewport: { width: 1100, height: 900 } });
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    // The site's files come straight from this folder, and nothing reaches the internet.
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/iframe_api') return route.fulfill({ body: MOCK, contentType: 'text/javascript' });
      if (url.origin === SITE) return route.fulfill({ path: path.join(__dirname, url.pathname) });
      return route.abort();
    });
    await page.clock.install({ time: '2026-07-01T15:20:00Z' }); // any moment you like
    // The fake clock swallows errors thrown in timers, so report them by hand.
    await page.addInitScript(() => {
      for (const name of ['setTimeout', 'setInterval', 'requestAnimationFrame']) {
        const real = window[name];
        window[name] = (fn, ...rest) => real((...args) => { try { fn(...args); } catch (e) { reportError(e); } }, ...rest);
      }
    });
    await page.goto(`${SITE}/index.html`);
    await page.waitForFunction('eps.length');
    const state = () => page.evaluate('[mode, yt.getPlayerState()]'); // player: 1 playing, 2 paused

    await page.click('#quiet'); // skip the loading game
    await page.click('#on');
    await page.clock.runFor(12000); // through the bumper
    assert.deepEqual(await state(), ['show', 1], 'turning the TV on should reach a show');
    assert.ok(await page.evaluate('window.last'), 'the show should load a YouTube video');

    await page.click('#play');
    await page.clock.runFor(500);
    assert.deepEqual(await state(), ['break', 2], 'pausing should bring up the break card and pause the video');
    await page.click('#play');
    await page.clock.runFor(500);
    assert.deepEqual(await state(), ['show', 1], 'playing again should go back to the show');

    // Two weeks of schedule: every show should come up.
    const missing = await page.evaluate(() => {
      const on = new Set();
      for (let t = Date.now(), end = t + 14 * 864e5; t < end;) {
        const o = onAt(new Date(t));
        on.add(o.ep.show);
        const next = Math.min(+o.startAt + len(o.ep) * 1000, +o.end) + 1;
        if (!(next > t)) throw Error(`the schedule is stuck at ${new Date(t)}`);
        t = next;
      }
      return [...new Set(eps.map(e => e.show))].filter(s => !on.has(s));
    });
    assert.deepEqual(missing, [], 'shows that never air in two weeks');

    // The page clips whatever sticks out, which would hide it from scrollWidth, so turn that off first.
    await page.addStyleTag({ content: 'html, body { overflow-x: visible !important; }' });
    for (const width of [320, 390, 760, 1100, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      const wide = await page.evaluate('document.documentElement.scrollWidth');
      assert.ok(wide <= width + 2, // the menu strip sticks out 2px on purpose
        `the page is ${wide} wide on a ${width} screen`);
    }
    assert.deepEqual(errors, [], 'errors on the page');
    console.log('all good');
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
