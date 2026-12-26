// Browser test with a stand-in for YouTube, so it can't trigger the rate limit. How to run it: NOTES.md, "Testing without YouTube".
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

const SITE = 'http://thicket.test';
const MOCK = `window.YT = {PlayerState: {ENDED: 0, PLAYING: 1, PAUSED: 2}, Player: function (id, o) {
  let st = -1, v = {}; window.fail = data => { const id = window.last; o.events.onError({data}); return id; }; window.set = s => { st = s; o.events.onStateChange({data: s}); };
  Object.assign(this, {loadVideoById: x => { v = x; window.last = x.videoId; setTimeout(() => set(1), 10); }, cueVideoById: x => v = x,
    playVideo: () => set(1), pauseVideo: () => set(2), stopVideo: () => st = 5, getPlayerState: () => st, getCurrentTime: () => 100, getDuration: () => 1500,
    mute() {}, unMute() {}, setVolume() {}, getOption: () => [], setOption() {}, destroy() {}});
  setTimeout(() => o.events.onReady({}), 10); }}; onYouTubeIframeAPIReady();`;
// For check.html. Each video answers in its own way: a length in seconds, an error number, or nothing at all.
const FINDER_MOCK = `window.YT = {Player: function (id, o) {
  const answers = {good: 200, long: 300, gone: -100, blocked: -150, odd: -5, silent: 0}; let v;
  Object.assign(this, {mute() {}, cueVideoById: x => { v = x; if (answers[x] < 0) setTimeout(() => o.events.onError({data: -answers[x]}), 10); },
    getVideoData: () => answers[v] > 0 ? {video_id: v, title: v} : {}, getDuration: () => answers[v] > 0 ? answers[v] : 0});
  setTimeout(() => o.events.onReady({}), 10); }}; onYouTubeIframeAPIReady();`;

// PostHog's script, replaced by a list of what it would be given.
const POSTHOG = `window.sent = [];
window.posthog = { init(token, config) { window.setup = { token, ...config }; }, capture(event, properties) { sent.push({ event, properties }); } };`;

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ timezoneId: 'America/New_York', viewport: { width: 1100, height: 900 } });
    const errors = [];
    let shape = { width: 1600, height: 900 }; // what YouTube says about every video
    page.on('pageerror', e => errors.push(String(e)));
    // The site's files come straight from this folder, and nothing reaches the internet.
    const serve = route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/oembed') return route.fulfill({ json: shape, headers: { 'access-control-allow-origin': '*' } });
      if (url.pathname === '/iframe_api') return route.fulfill({ body: MOCK, contentType: 'text/javascript' });
      if (url.pathname === '/posthog.txt') return route.fulfill({ body: 'phc_test\n' });
      if (url.host === 'us-assets.i.posthog.com') return route.fulfill({ body: POSTHOG, contentType: 'text/javascript' });
      if (url.origin === SITE) return route.fulfill({ path: path.join(__dirname, url.pathname) });
      return route.abort();
    };
    await page.route('**/*', serve);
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

    // The TV shrinks to a 4:3 picture in both sizes, at the same height, and the buttons keep their room.
    const size = () => page.evaluate("['screen', 'log'].flatMap(id => [$(id).offsetWidth, $(id).offsetHeight])");
    const play = async s => { shape = s; await page.evaluate("$('frame').style.transition = 'none', show(cur.ep, 0)"); await page.waitForTimeout(200); return size(); };
    for (const big of [false, true]) {
      if (big) await page.evaluate('fill()');
      const wide = await play({ width: 1600, height: 900 }), old = await play({ width: 1200, height: 900 });
      assert.ok(Math.abs(wide[0] / wide[1] - 16 / 9) < .01 && Math.abs(old[0] / old[1] - 4 / 3) < .01, `the TV fits the picture: ${wide} ${old}`);
      assert.ok(Math.abs(wide[1] - old[1]) <= 1 && wide[2] === old[2] && old[3] > 0, `only the TV gets narrower: ${wide} ${old}`);
    }
    await page.evaluate('fill()');
    await play({ width: 1600, height: 900 });
    await page.clock.runFor(500);

    // A thumb is sent and remembered, the other one replaces it, and pressing it again takes it back.
    const pressed = () => page.evaluate("[...document.querySelectorAll('[data-vote]')].map(b => b.getAttribute('aria-pressed')).join()");
    await page.click('[data-vote=up]');
    assert.equal(await pressed(), 'true,false');
    await page.click('[data-vote=down]');
    assert.equal(await pressed(), 'false,true');
    assert.deepEqual(await page.evaluate("load('votes')"), { [await page.evaluate('cur.ep.show')]: 'down' });
    await page.click('[data-vote=down]');
    assert.equal(await pressed(), 'false,false');
    assert.deepEqual(await page.evaluate("sent.splice(1).map(e => [e.event, e.properties.show === cur.ep.show, e.properties.vote, e.properties.was])"), [['vote', true, 'up', 'none'], ['vote', true, 'down', 'up'], ['vote', true, 'none', 'down']]);

    // What is counted: the visit, the seconds watched and what went wrong.
    const before = await page.evaluate('seconds');
    await page.clock.runFor(20000);
    await page.evaluate("sendWatched(), pageError(Error('oops at ' + location.host)), pageError(Error('oops at ' + location.host))");
    const sent = await page.evaluate('sent');
    assert.deepEqual(sent.map(e => e.event), ['visit', 'watch', 'problem'], 'the same page error is sent once');
    assert.ok(Math.abs(sent[1].properties.seconds - before - 20) <= 1, 'every second on the screen counts'); // sent as a whole number
    assert.equal(sent[1].properties.show, await page.evaluate('cur.ep.show'));
    assert.deepEqual(await page.evaluate('[setup.token, setup.persistence, setup.before_send({ properties: { $ip: "1.2.3.4" } }).properties.$ip]'), ['phc_test', 'localStorage', '0.0.0.0'], "the browser is remembered, and the viewer's address is replaced");
    // Names and notes must stay out of recordings and click tracking.
    await page.evaluate(() => { const d = new Date(); bdays = [{ name: 'Robin', m: d.getMonth(), d: d.getDate() }]; air(eps[0], 0, { show: eps[0].show }); bdays = []; });
    assert.equal(await page.evaluate("document.querySelector('#signbody h2').textContent"), 'Robin!');
    assert.ok(await page.evaluate("['#bname', '#cards', '#ftext', '#signbody h2'].every(s => document.querySelector(s).closest('.ph-no-capture'))"), 'names and notes are hidden from PostHog');
    await page.evaluate('roll()');
    await page.clock.runFor(5000);
    await page.evaluate("away = Date.now() - 31 * 60e3, back()");
    assert.deepEqual(await page.evaluate('sent.slice(-2).map(e => e.event)'), ['watch', 'visit'], 'coming back after half an hour is a new visit');
    await page.clock.runFor(5000);
    await page.evaluate("turnOff('')");
    assert.equal(await page.evaluate('sent.at(-1).event'), 'watch', 'turning the TV off sends what was watched');
    // A video that refuses to play is reported, and the TV moves on.
    await page.evaluate(() => { air(eps[0], 0, { show: eps[0].show }); roll(); });
    await page.clock.runFor(500);
    const id = await page.evaluate('fail(150)');
    const last = await page.evaluate('sent.at(-1)');
    assert.deepEqual([last.properties.what, last.properties.video], ['YouTube error 150', id]);

    // An episode whose main video fails is skipped, not cut down to its short fillers. A second error for the same video changes nothing.
    const failed = await page.evaluate(() => {
      const e = eps.find(e => e.parts?.[0].seconds > e.seconds / 2), n = sent.length; air(e, 0, { show: e.show }); mode = 'show'; show(e.parts[0], 0);
      window.fail(5); const next = cur.ep; window.fail(5);
      return counter.then(() => [next !== e, cur.ep === next, next.show === e.show, mode, sent.slice(n).filter(s => s.event === 'problem').length]);
    });
    assert.deepEqual(failed, [true, true, true, 'bumper', 1], 'another episode of the same show comes on, and one problem is sent');

    // Browsers hold a video back while the page is hidden. That isn't a problem, and a picked show is still on after coming back.
    const problems = () => page.evaluate("sent.filter(e => e.event === 'problem').length"), sofar = await problems();
    const held = await page.evaluate(() => { // a player that does nothing, as in a hidden page
      const e = eps.find(e => e.id), { loadVideoById, playVideo } = yt; yt.loadVideoById = yt.playVideo = () => {}; window.wake = () => Object.assign(yt, { loadVideoById, playVideo });
      air(e, 0, { show: e.show }); roll(); away = Date.now(); return e.show;
    });
    await page.clock.runFor(120000);
    assert.equal(await problems(), sofar, 'a hidden page is not a problem');
    await page.evaluate('wake(), back()');
    assert.deepEqual(await page.evaluate('[mode, playing, cur.ep.show]'), ['show', true, held], 'coming back carries on with the picked show');

    // Hidden pages get only a few timer turns, but the whole time counts.
    await page.clock.runFor(1000);
    const counted = await page.evaluate('seconds');
    await page.clock.fastForward(20000);
    assert.ok(Math.abs(await page.evaluate('seconds') - counted - 20) <= 2, 'time between turns is counted'); // the clock also runs on by itself
    // Only while something plays: a video that starts long after the last turn counts from its start, and one that was only loading keeps its time.
    const adds = states => page.evaluate(states => { const s = seconds; ticked = performance.now() - 20000; states.forEach(x => set(x)); return s; }, states).then(async s => (await page.clock.runFor(1000), await page.evaluate('seconds') - s));
    assert.ok(await adds([2, 1]) < 5, 'paused time is not watch time');
    assert.ok(await adds([3, 1]) > 15, 'time before loading still counts');
    assert.ok(await page.evaluate("ticked -= 20000, $('file').onplay(), performance.now() - ticked") < 1000, 'the same for your own videos');

    // Four minutes into a show, Live joins it there instead of starting it again.
    const late = await page.evaluate(() => { let t = Date.now(); while (Math.floor(onAt(new Date(t)).offset) !== 240) t += 100; return t; }); // small steps land early in that second, so the running clock doesn't leave it
    await page.clock.setSystemTime(late);
    await page.evaluate(() => air(eps[0], 0, { show: eps[0].show }));
    await page.click('#live');
    assert.equal(Math.floor(await page.evaluate('at')), 240, 'Live should join the show where it is now');

    // Skipping every break puts the TV ahead of the schedule. The show after a break is still the one the break announced.
    await page.clock.setSystemTime('2026-07-01T10:00:00Z'); // 6 am, when the first block starts
    await page.evaluate('live()');
    for (let i = 0; i < 60; i++) {
      await page.clock.setSystemTime(await page.evaluate('Date.now() + (cur.ep.seconds - at) * 1000'));
      const [said, played] = await page.evaluate(() => { mode = 'show'; ended(); const said = cur.ep; $('skipads').click(); return [said, cur.ep].map(e => `${e.show}: ${e.title}`); });
      assert.equal(played, said, 'the show after a break is the one it announced');
    }

    // A show picked while the language is changing is the one that plays.
    await page.evaluate(() => { air(eps[0], 0, { show: eps[0].show }); roll(); });
    await page.clock.runFor(500);
    const picked = await page.evaluate(() => { const e = eps.find(e => e.id && e.show !== eps[0].show); newPlayer(); air(e, 0, { show: e.show }); roll(); return e.id; });
    await page.clock.runFor(500);
    assert.equal(await page.evaluate('last'), picked, 'the video matches the name under the TV');

    // The language changes while a show is being joined 10 minutes in: it still starts there.
    const from = await page.evaluate(() => { let from; const load = YT.Player; YT.Player = function (...a) { load.apply(this, a); const go = this.loadVideoById; this.loadVideoById = x => { from = x.startSeconds; go(x); }; this.getCurrentTime = () => 0; };
      newPlayer(); air(eps.find(e => e.id && !e.start), 600, { live: true }); roll(); YT.Player = load; return new Promise(r => setTimeout(() => r(from), 500)); });
    assert.equal(from, 600, 'a new language keeps the place in the show');

    // A picked show ends while the scheduled one has 3 minutes left. That one is over before the ads are, so it isn't announced.
    const soon = await page.evaluate(() => { let t = Date.now(); for (;; t += 1000) { const o = onAt(new Date(t)); if (o.ep.seconds > 900 && Math.floor(o.ep.seconds - o.offset) === 180) return t; } });
    await page.clock.setSystemTime(soon);
    const [over, said] = await page.evaluate(() => { const o = onAt(new Date()).ep; air(eps.find(e => e.show !== o.show), 0, {}); mode = 'show'; ended(); return [o, cur.ep].map(e => `${e.show}: ${e.title}`); });
    assert.notEqual(said, over, 'a show that is nearly over is not announced');

    // The clip between two ads can't be paused, and an ad before your own video can.
    await page.evaluate(() => commercials({ ...eps[0], file: 'videos/x.mp4' }, { block: BLOCKS[1], live: true }));
    await page.clock.runFor(4600);
    assert.ok(await page.evaluate("$('votes').hidden"), 'an ad gets no thumbs');
    await page.click('#play');
    await page.click('#play');
    assert.ok(await page.evaluate("!$('ytbox').hidden"), 'the ad should come back after a pause');
    for (let i = 0; i < 3; i++) { await page.evaluate('set(0)'); await page.clock.runFor(100); }
    assert.ok(await page.evaluate("$('ident').innerHTML && $('play').disabled"), 'nothing to pause between ads');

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

    // Phones have no volume slider, so the buttons under the TV are laid out differently there. Every label must fit its button.
    const phone = await browser.newPage({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
    await phone.route('**/*', serve);
    await phone.goto(`${SITE}/index.html`);
    await phone.waitForFunction('eps.length');
    for (const [width, lang] of [[320, 'en'], [320, 'es'], [360, 'es'], [390, 'en'], [390, 'es']]) {
      await phone.setViewportSize({ width, height: 800 });
      const spills = await phone.evaluate(lang => {
        speak(lang); cur = { ep: eps[0] }; mode = 'show'; label();
        return [...document.querySelectorAll('#log button span')].filter(s => s.offsetWidth && s.scrollWidth > s.clientWidth + 1).map(s => s.textContent);
      }, lang);
      assert.deepEqual(spills, [], `labels wider than their buttons on a ${width} phone in ${lang}`);
    }
    await phone.close();

    // A page left open follows the months. 29 February birthdays move to the 28th.
    const on = async day => { await page.clock.setSystemTime(day); return page.evaluate(() => { paint(); return [xmas(), eps.some(e => e.month === 12), !!document.querySelector('.snow')]; }); };
    assert.deepEqual(await on('2026-12-20T17:00:00Z'), [true, true, true], 'Christmas in December');
    assert.deepEqual(await on('2027-01-01T17:00:00Z'), [false, false, false], 'no Christmas in January');
    await on('2027-02-28T17:00:00Z');
    assert.equal(await page.evaluate("bdays = [{name: 'Leap', m: 1, d: 29}], today().length"), 1);

    await page.evaluate("open('match')");
    await page.reload();
    await page.waitForFunction("eps.length && $('deck').children.length"); // the last game played opens with its cards

    // The finder only takes out videos that are really gone, and splits long videos instead of joining them.
    const finder = await browser.newPage();
    finder.on('pageerror', e => errors.push(String(e)));
    const list = ['good', 'long', 'gone', 'good', 'blocked', 'good', 'odd', 'good', 'silent', 'good'].map((id, i) => ({ id, show: 'Show', title: `${id} ${i}`, block: 'sunny', seconds: 200 }));
    await finder.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/iframe_api') return route.fulfill({ body: FINDER_MOCK, contentType: 'text/javascript' });
      if (url.pathname === '/episodes.json') return route.fulfill({ json: list });
      if (url.pathname === '/breaks.json') return route.fulfill({ json: [] });
      if (url.origin === SITE) return route.fulfill({ path: path.join(__dirname, url.pathname) });
      return route.abort();
    });
    await finder.clock.install();
    await finder.goto(`${SITE}/check.html`);
    await finder.waitForFunction("eps.length");
    await finder.clock.runFor(100);
    await finder.click('#audit');
    await finder.clock.runFor(30000);
    assert.match(await finder.textContent('#status'), /^Checked everything/);
    const kept = await finder.evaluate('lines.map(l => JSON.parse(l))');
    assert.deepEqual(kept.map(e => e.id), list.map(e => e.id).filter(id => id !== 'gone' && id !== 'blocked'), 'episodes left after a check');
    assert.equal(kept.find(e => e.id === 'long').seconds, 300, 'a wrong length should be corrected');
    assert.deepEqual(await finder.evaluate(() => episodes([['a', 600, 1], ['b', 3600, 3], ['c', 600, 1]].map(([id, seconds, split]) => ({ id, name: id, seconds, split })), 'Show', 'sunny', 2, 0).map(e => e.seconds)), [1200, 1200, 1200, 1200]);

    assert.deepEqual(errors, [], 'errors on the page');
    console.log('all good');
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
