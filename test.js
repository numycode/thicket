// Browser test with a stand-in for YouTube, so it can't trigger the rate limit. How to run it: NOTES.md, "Testing without YouTube".
const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const SITE = 'http://localhost'; // browsers only allow passkeys on https or localhost
const NEW = 'http://localhost:81'; // the address the site moves to
const PORT = 8096; // where this test runs feedback.py, for logging in
const MOCK = `window.YT = {PlayerState: {ENDED: 0, PLAYING: 1, PAUSED: 2}, Player: function (id, o) {
  let st = -1, v = {}, loading; window.fail = data => { const id = window.last; o.events.onError({data}); return id; }; window.set = s => { clearTimeout(loading); st = s; o.events.onStateChange({data: s}); };
  Object.assign(this, {loadVideoById: x => { v = x; window.last = x.videoId; clearTimeout(loading); loading = setTimeout(() => set(1), 10); }, cueVideoById: x => v = x,
    playVideo: () => set(1), pauseVideo: () => set(2), stopVideo: () => { clearTimeout(loading); st = 5; }, getPlayerState: () => st, getCurrentTime: () => 100, getDuration: () => 1500,
    mute() {}, unMute() {}, setVolume() {}, getOption: () => [], loadModule: m => window.track = m, setOption: (m, k, t) => window.track = t, destroy: () => clearTimeout(loading)});
  setTimeout(() => o.events.onReady({}), 10); }}; onYouTubeIframeAPIReady();`;
// For check.html. Each video answers in its own way: a length in seconds, an error number, or nothing at all.
const FINDER_MOCK = `window.YT = {Player: function (id, o) {
  const answers = {good: 200, long: 300, gone: -100, blocked: -150, odd: -5, silent: 0}; let v;
  Object.assign(this, {mute() {}, cueVideoById: x => { v = x; if (answers[x] < 0) setTimeout(() => o.events.onError({data: -answers[x]}), 10); },
    getVideoData: () => answers[v] > 0 ? {video_id: v, title: v} : {}, getDuration: () => answers[v] > 0 ? answers[v] : 0});
  setTimeout(() => o.events.onReady({}), 10); }}; onYouTubeIframeAPIReady();`;

// PostHog's script, replaced by a list of what it would be given.
const POSTHOG = `window.sent = [];
window.posthog = { init(token, config) { window.setup = { token, ...config }; }, identify(id, set) { window.who = id; sent.push({ event: 'identify', id, ...set }); }, register(more) { sent.push({ event: 'register', ...more }); }, get_distinct_id: () => window.who, reset() { window.who = 'nobody'; sent.push({ event: 'reset' }); }, onFeatureFlags(f) { window.flags = f; }, capture(event, properties) { sent.push({ event, properties }); } };`;

// Hands a login request to the real service, as Tailscale does on the server.
const account = route => new Promise((ok, no) => {
  const q = route.request();
  q.allHeaders().then(({ cookie = '' }) => {
    const r = http.request({ port: PORT, host: '127.0.0.1', path: new URL(q.url()).pathname, method: q.method(), headers: { 'Content-Type': q.headers()['content-type'] || '', 'Content-Length': q.postDataBuffer()?.length || 0, Host: new URL(q.url()).host, Cookie: cookie } }, a => {
      const body = []; a.on('data', b => body.push(b)).on('end', () => route.fulfill({ status: a.statusCode, headers: { ...(a.headers['set-cookie'] && { 'set-cookie': a.headers['set-cookie'][0] }), ...(a.headers['access-control-allow-origin'] && { 'access-control-allow-origin': a.headers['access-control-allow-origin'] }) }, body: Buffer.concat(body) }).then(ok, no));
    });
    r.on('error', () => route.abort().then(ok, no)); r.end(q.postDataBuffer() || undefined);
  }, no);
});

// The page is ready once it has PostHog's stand-in, which arrives by itself, and its episodes. `setup` goes first: while a page is still loading, `eps` is an error.
const ready = (p, more = true) => p.waitForFunction(`window.setup && eps.length && ${more}`);

(async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'thicket-'));
  for (const f of ['feedback.py', 'accounts.py']) fs.copyFileSync(path.join(__dirname, f), path.join(folder, f)); // moved.json goes next to them
  const service = spawn('python3', ['-B', path.join(folder, 'feedback.py'), path.join(folder, 'feedback.jsonl'), PORT], { stdio: 'ignore' });
  let browser;
  try {
    browser = await chromium.launch();
    const page = await browser.newPage({ timezoneId: 'America/New_York', viewport: { width: 1100, height: 900 } });
    const errors = [];
    let shape = { width: 1600, height: 900 }; // what YouTube says about every video
    page.on('pageerror', e => errors.push(String(e)));
    let sendQuizzes; const quizFile = new Promise(ok => sendQuizzes = ok); // held back until the quiz test: the TV has to work without it
    // The site's files come straight from this folder, and nothing reaches the internet.
    const serve = async route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/oembed') return route.fulfill({ json: shape, headers: { 'access-control-allow-origin': '*' } });
      if (url.pathname === '/iframe_api') return route.fulfill({ body: MOCK, contentType: 'text/javascript' });
      if (url.pathname === '/posthog.txt') return route.fulfill({ body: 'phc_test\n' });
      if (url.pathname === '/account') return account(route);
      if (url.pathname === '/moved.json') return fs.existsSync(path.join(folder, 'moved.json')) ? route.fulfill({ path: path.join(folder, 'moved.json') }) : route.fulfill({ status: 404 });
      if (url.host === 'us-assets.i.posthog.com') return route.fulfill({ body: POSTHOG, contentType: 'text/javascript' });
      if (url.pathname === '/quizzes.json') await quizFile;
      if (url.origin === SITE || url.origin === NEW) return route.fulfill({ path: path.join(__dirname, url.pathname === '/' ? 'index.html' : url.pathname) });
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
    await ready(page);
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

    // A click on the video itself makes YouTube pause. Its suggestions stay in the dark until Bramble's card is up.
    const dark = () => page.evaluate("$('screen').className.includes('dip')");
    await page.evaluate('set(2)');
    assert.equal(await dark(), true, "YouTube's pause screen is dark at once");
    await page.clock.runFor(500);
    assert.deepEqual([await page.evaluate('mode'), await dark()], ['break', false], "then Bramble's card shows");
    await page.click('#play');
    await page.clock.runFor(500);
    await page.evaluate('set(2), set(3)');
    await page.clock.runFor(500);
    assert.deepEqual([await page.evaluate('mode'), await dark()], ['show', false], 'a video that pauses and then stalls comes back into view');
    await page.evaluate('set(1)');
    await page.click('#play');
    await page.evaluate('playing = true, set(2)');
    assert.equal(await dark(), false, 'a video that pauses behind a card leaves the card alone');
    await page.click('#play');
    await page.clock.runFor(500);

    // Pausing and playing again in that same moment starts a new dark wait, which the old one must not end.
    await page.evaluate('window.start = yt.playVideo; yt.playVideo = () => set(3); set(2); pause(true); resume()');
    await page.clock.runFor(500);
    assert.equal(await dark(), true, 'a video that is loading again stays dark');
    await page.evaluate('yt.playVideo = start; set(1)');

    // The TV shrinks to a 4:3 picture in both sizes, at the same height, and the buttons keep their room.
    const size = () => page.evaluate("['screen', 'log'].flatMap(id => [$(id).offsetWidth, $(id).offsetHeight])");
    const play = async s => { shape = s; await page.evaluate('show(cur.ep, 0)'); await page.waitForTimeout(200); return size(); };
    for (const big of [false, true]) {
      if (big) await page.evaluate('fill()');
      const wide = await play({ width: 1600, height: 900 }), old = await play({ width: 1200, height: 900 });
      assert.ok(Math.abs(wide[0] / wide[1] - 16 / 9) < .01 && Math.abs(old[0] / old[1] - 4 / 3) < .01, `the TV fits the picture: ${wide} ${old}`);
      assert.ok(Math.abs(wide[1] - old[1]) <= 1 && wide[2] === old[2] && old[3] > 0, `only the TV gets narrower: ${wide} ${old}`);
    }
    await page.evaluate('fill()');
    await play({ width: 1600, height: 900 });
    await page.clock.runFor(500);
    // Soon after its size changed, or a video started, the player gets a tiny second change, or iPhones can leave the picture off to one side.
    await page.evaluate("window.widths = []; new MutationObserver(() => widths.push($('yt').style.width)).observe($('yt'), { attributeFilter: ['style'] })");
    for (const cause of ['fit(4 / 3)', 'set(2), set(1)', 'fit(16 / 9)']) {
      await page.evaluate(`widths.length = 0; ${cause}`); await page.waitForTimeout(100);
      await page.clock.runFor(500);
      assert.deepEqual(await page.evaluate('widths.slice(-2)'), ['calc(100% - 1px)', ''], `YouTube is made to place the picture again after ${cause}`);
    }

    // A video stays in the dark until it really plays, also between the pieces of one show.
    await page.evaluate("window.quick = yt.loadVideoById; yt.loadVideoById = x => window.last = x.videoId; window.whole = cur.ep; cur.ep = { show: 'Pieces', title: 'Two', parts: [{ id: 'one', seconds: 60 }, { id: 'two', seconds: 60 }] }; show(cur.ep.parts[0], 0)");
    assert.equal(await dark(), true, 'a video that is still loading is hidden');
    await page.evaluate('set(1)');
    assert.equal(await dark(), false, 'and comes on when it plays');
    await page.evaluate('fadeOut(), set(0)');
    assert.deepEqual([await page.evaluate('last'), await dark()], ['two', true], 'the next piece loads in the dark');
    await page.evaluate('window.start = yt.playVideo; yt.playVideo = () => {}; startMuted()');
    assert.equal(await dark(), true, 'starting again without sound also happens in the dark');
    await page.clock.runFor(6100);
    assert.equal(await dark(), false, "a video that won't start is shown, so its play button can be pressed");
    // A video with a `start` stops at its `seconds`, before the "Subscribe" card behind it. The stand-in player always says it is at 100 seconds.
    const stops = async js => { await page.evaluate(js); await page.clock.runFor(3000); return page.evaluate('[mode, last]'); };
    assert.deepEqual(await stops("yt.loadVideoById = quick; yt.playVideo = start; cur.ep = { show: 'Pieces', title: 'Two', parts: [{ id: 'one', seconds: 101, start: 0 }, { id: 'two', seconds: 600 }] }; show(cur.ep.parts[0], 0)"), ['show', 'two'], 'a piece of a show gives way to the next');
    assert.deepEqual(await stops("mode = 'ads'; queue = [{ id: 'after' }]; show({ id: 'clip', seconds: 101, start: 0 }, 0)"), ['ads', 'after'], 'a clip in a station break too');
    await page.evaluate("mode = 'show'; cur.ep = whole; show(whole, 0)");

    await page.clock.runFor(100);
    await page.evaluate('window.picked = cur.show; cur.show = cur.ep.show; set(3); away = Date.now() - 2 * 60e3; back()');
    assert.deepEqual([await page.evaluate('mode'), await dark()], ['show', false], 'a picked show that was loading when the phone was locked comes back with its picture');
    await page.evaluate('cur.show = picked');

    // YouTube is told to keep subtitles off until someone asks for them, and the choice is remembered.
    const subs = async () => { await page.clock.runFor(3100); return page.evaluate("[$('cc').getAttribute('aria-pressed'), track, load('cc', null)]"); };
    assert.deepEqual(await subs(), ['false', {}, null]);
    await page.click('#cc');
    assert.deepEqual(await subs(), ['true', { languageCode: 'en' }, true]);
    await page.evaluate("yt.getOption = () => [{ languageCode: 'fr' }]; subbed = null; subtitles()");
    assert.equal((await subs())[1].languageCode, 'en', 'another language is not used instead of English');
    await page.evaluate("yt.getOption = () => [{ languageCode: 'fr' }, { languageCode: 'en', name: 'by a person' }]; subbed = null; subtitles()");
    assert.equal((await subs())[1].name, 'by a person', 'subtitles written by a person come first');
    await page.click('#cc');
    assert.deepEqual(await subs(), ['false', {}, false]);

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

    // Every drink but a seed's first needs a wait, a plant never shrinks away when watered, and the click that makes it bloom can't pick it too.
    const patch = () => page.evaluate("open('garden', true), $('plot').querySelector('[data-p=\"0\"]').click(), [plots[0]?.s ?? null, flowers.length, getComputedStyle($('plot').querySelector('.stalk') || $('plot')).animationName]");
    const drinks = []; for (const wait of [0, 0, 0, 181e3, 181e3, 181e3, 0, 2000]) { await page.clock.fastForward(wait); drinks.push(await patch()); }
    assert.deepEqual(drinks, [[0, 0, 'none'], [1, 0, 'squash'], [1, 0, 'wig'], [2, 0, 'squash'], [3, 0, 'squash'], [4, 0, 'squash'], [4, 0, 'lilt'], [null, 1, 'none']]);
    // The things hanging from the trees swing when clicked, on both sides.
    await page.setViewportSize({ width: 1440, height: 900 }); await page.waitForTimeout(200);
    for (const side of ['first', 'last']) { const toy = page.locator('.hang')[side](); await toy.click(); assert.match(await toy.getAttribute('class'), /swing/); }
    await page.setViewportSize({ width: 1100, height: 900 });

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
    // Each press of the sleep timer picks the next time, and the last one stops it. When it runs out, the TV goes off.
    await page.evaluate('live()');
    const naps = [];
    for (let i = 0; i < 8; i++) { await page.click('#nap'); naps.push(await page.textContent('#nap span')); }
    assert.deepEqual(naps, ['5 min', '10 min', '15 min', '30 min', '45 min', '60 min', '90 min', 'Sleep']);
    await page.click('#nap');
    await page.clock.fastForward(4 * 60e3);
    assert.deepEqual(await page.evaluate("[mode !== 'off', $('nap').textContent]"), [true, '1 min'], 'the TV stays on until the time is up');
    await page.clock.fastForward(65e3);
    assert.deepEqual(await page.evaluate("[mode, $('nap').textContent]"), ['off', 'Sleep'], 'the sleep timer turns the TV off');
    // A video that refuses to play is reported, and the TV moves on.
    await page.evaluate(() => { air(eps[0], 0, { show: eps[0].show }); roll(); });
    await page.clock.runFor(500);
    const id = await page.evaluate('fail(150)');
    const last = await page.evaluate('sent.at(-1)');
    assert.deepEqual([last.properties.what, last.properties.video], ['YouTube error 150', id]);

    // An episode whose main video fails is skipped, not cut down to its short fillers. A second error for the same video changes nothing.
    const failed = await page.evaluate(() => {
      const e = eps.find(e => e.parts?.[0].seconds > e.seconds / 2), n = sent.length; air(e, 0, { show: e.show }); mode = 'show'; show(e.parts[0], 0);
      window.fail(150); const next = cur.ep; window.fail(150);
      return counter.then(() => [next !== e, cur.ep === next, next.show === e.show, mode, sent.slice(n).filter(s => s.event === 'problem').length]);
    });
    assert.deepEqual(failed, [true, true, true, 'bumper', 1], 'another episode of the same show comes on, and one problem is sent');

    // When YouTube's player crashes (error 5), the video gets one second chance where it stopped. YouTube can report one crash twice.
    const crash = () => page.evaluate("fail(5), fail(5), counter.then(() => sent.filter(e => e.properties?.what === 'YouTube error 5').length)");
    await page.evaluate(() => { const e = eps.find(e => e.parts?.[0].seconds > e.seconds / 2 && !e.parts[0].start); window.loads = []; const { loadVideoById, cueVideoById } = yt; yt.loadVideoById = v => { loads.push(v); loadVideoById(v); }; yt.cueVideoById = v => { loads.push(v); cueVideoById(v); }; window.start = e => { air(e, 0, { show: e.show }); halt(); roll(); }; start(e); window.crashed = e; });
    await page.clock.runFor(3000);
    const crashes = await crash();
    await page.clock.runFor(3000);
    assert.deepEqual(await page.evaluate('[loads.map(v => [v.videoId === crashed.parts[0].id, v.startSeconds]), mode, playing, cur.ep === crashed]'), [[[true, 0], [true, 100]], 'show', true, true], 'a crashed video starts again where it stopped'); // the stand-in is always 100 seconds in
    assert.equal(await crash(), crashes + 1, 'each crash is reported once');
    assert.deepEqual(await page.evaluate('[mode, cur.ep !== crashed, cur.ep.show === crashed.show]'), ['bumper', true, true], 'after a second crash another episode comes on');
    // A crash behind the paused card waits for Play, and one just before the TV goes off stays off.
    await page.evaluate("loads = [], start(crashed)");
    await page.clock.runFor(3000);
    await page.evaluate('pause(true)'); await crash();
    await page.clock.runFor(3000);
    assert.deepEqual(await page.evaluate('[mode, loads.length, loads[1].startSeconds]'), ['break', 2, 100], 'a video that crashed while paused is ready again, behind the card');
    await page.evaluate("resume(), start(crashed)");
    await page.clock.runFor(3000);
    await crash(); await page.evaluate("loads = [], turnOff('')");
    await page.clock.runFor(3000);
    assert.deepEqual(await page.evaluate('[mode, loads.length]'), ['off', 0], 'a TV that is off stays off');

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

    // Every quiz belongs to one episode (with "start" if several share its video), has its questions in both languages, and never says anything the page already says another way.
    const quizList = JSON.parse(fs.readFileSync(path.join(__dirname, 'quizzes.json'))), keyOf = (id, start) => `${id}@${start}`;
    const quizEps = ['episodes.json', 'removed-shows.json'].flatMap(f => JSON.parse(fs.readFileSync(path.join(__dirname, f)))).map(e => ({ id: e.id || e.parts?.[0].id, start: e.start }));
    assert.equal(new Set(quizList.map(q => keyOf(q.id, q.start))).size, quizList.length, 'one quiz per episode');
    for (const { id, start, episode, en, es } of quizList) {
      assert.equal(quizEps.filter(e => e.id === id && (start === undefined || e.start === start)).length, 1, `${episode}: not exactly one such episode`);
      assert.ok(en.length === 5 && es.length === 5 && [...en, ...es].every(q => new Set(q).size === 4), `${episode}: five questions with three answers, in both languages`);
    }
    sendQuizzes(); await page.waitForFunction('Object.keys(quizzes).length');
    assert.deepEqual(await page.evaluate(l => l.flatMap(({ en, es }) => en.flat().filter((t, i) => (t in ES && ES[t] !== es.flat()[i]) || es.flat()[en.flat().indexOf(t)] !== es.flat()[i])), quizList), [], 'the same words are translated the same way in one quiz and on the page');
    // Each part of a long video has its own quiz, in its own Spanish.
    const later = quizList.filter(q => q.start !== undefined).find((q, i, l) => i && l[i - 1].id === q.id);
    assert.deepEqual(await page.evaluate(({ id, start }) => { const e = all.find(e => e.id === id && e.start === start); cur = { ep: e }; offer(); ask(0, 0); const said = inSpanish(quizOf(e).en[0][0]); return [quizOf(e).en[0][0], said]; }, later), [later.en[0][0], later.es[0][0]], 'the quiz of a later part of a long video');
    // The quiz comes only after enough of the show, counts right answers, and goes on to the break by itself.
    const endShow = share => page.evaluate(([id, share]) => { const e = all.find(e => e.id === id); air(e, 0, { show: e.show }); mode = 'show'; saw = e.seconds * share; ended(); return mode; }, [quizList[0].id, share]);
    assert.equal(await endShow(.4), 'ads', 'no quiz for someone who missed most of the show');
    assert.equal(await page.evaluate(([a, b]) => { const e = [a, b].map(id => all.find(e => e.id === id)); air(e[0], 0, { show: e[0].show }); saw = watched = 9000; air(e[1], 0, { show: e[1].show }); mode = 'show'; ended(); return e[0].show === e[1].show && mode; }, quizList.slice(0, 2).map(q => q.id)), 'ads', 'time spent on another episode of the show does not count');
    assert.deepEqual(await page.evaluate(() => { const e = all.find(e => e.parts && quizOf(e)); air(e, 0, { show: e.show }); mode = 'show'; saw = e.seconds; onScreen = e.parts[0]; set(YT.PlayerState.ENDED); const during = [mode, onScreen === partsOf(e)[1]]; onScreen = partsOf(e).at(-1); set(YT.PlayerState.ENDED); return [...during, mode]; }), ['show', true, 'quiz'], 'a show made of several videos has its quiz after the last one');
    assert.equal(await endShow(.6), 'quiz');
    await page.click('[data-quiz]');
    for (const [n, q] of quizList[0].en.entries()) {
      await page.clock.runFor(13000); // longer than the offer waits
      assert.equal(await page.textContent('#signbody h2'), q[0], 'time to think');
      await page.click(`#signbody button:text-is("${q[n ? 1 : 2]}")`); // the first answer is wrong
      assert.equal(await page.textContent('#signbody .yes'), q[1], 'the right answer is shown');
      await page.clock.runFor(2600);
    }
    assert.equal(await page.textContent('#signbody p'), 'You got 4 of 5!');
    await page.clock.runFor(5100);
    assert.equal(await page.evaluate('mode'), 'ads', 'the break follows the score');
    for (const button of ['[data-noquiz]', '[data-quiz]', null]) { // said no, walked away in the middle, or never answered
      await endShow(.6); if (button) await page.click(button);
      await page.clock.runFor(button === '[data-noquiz]' ? 0 : button ? 30100 : 12100);
      assert.equal(await page.evaluate('mode'), 'ads', `the TV carries on after ${button}`);
    }
    // Skipping the ads brings back an offer nobody answered, once. After it comes the show the break announced.
    for (const button of ['[data-noquiz]', '[data-quiz]', null]) {
      await endShow(.6); await page.clock.runFor(12100);
      const next = await page.evaluate('cur.ep.title'); await page.click('#skipads');
      assert.ok(await page.isVisible('[data-quiz]'), 'the quiz is offered again');
      if (button) await page.click(button);
      if (button === '[data-quiz]') assert.equal(await page.textContent('#signbody h2'), quizList[0].en[0][0], 'the quiz is about the show that was on');
      await page.clock.runFor(button === '[data-noquiz]' ? 0 : button ? 30100 : 12100);
      assert.deepEqual(await page.evaluate('[mode, cur.ep.title]'), ['bumper', next], `the announced show follows after ${button}`);
    }
    await endShow(.6); await page.click('[data-noquiz]'); await page.click('#skipads');
    assert.equal(await page.evaluate('mode'), 'bumper', 'no second offer after a no');
    await endShow(.6); await page.clock.runFor(12100); await page.click('#off');
    assert.equal(await page.evaluate(() => { turnOn(); commercials(eps[0], {}); skipAds(); return mode; }), 'bumper', 'an old offer does not come back after the TV was off');
    await endShow(.6); await page.clock.runFor(12100); await page.click('#skipads');
    await page.evaluate(() => { air(eps[0], 0, { show: eps[0].show }); mode = 'show'; ended(); });
    assert.equal(await page.evaluate('mode'), 'ads', 'a show picked during the second offer ends with its own break');

    // The clip between two ads can't be paused, and an ad before your own video can.
    await page.evaluate(() => commercials({ ...eps[0], file: 'videos/x.mp4' }, { block: BLOCKS[1], live: true }));
    await page.clock.runFor(4600);
    assert.ok(await page.evaluate("$('votes').hidden"), 'an ad gets no thumbs');
    await page.click('#play');
    await page.click('#play');
    assert.ok(await page.evaluate("!$('ytbox').hidden"), 'the ad should come back after a pause');
    for (let i = 0; i < 3; i++) { await page.evaluate('set(0)'); await page.clock.runFor(100); }
    assert.ok(await page.evaluate("$('ident').innerHTML && $('play').disabled"), 'nothing to pause between ads');

    // A heart puts a show first in both lists and is remembered, and the schedule stays the same.
    const lists = () => page.evaluate("['#shows12', '#all'].map(l => document.querySelector(l + ' [data-show]').dataset.show)");
    const week = () => page.evaluate("lineups.clear(), upcoming(new Date('2026-07-01T10:00:00Z'), 300).map(o => o.ep.id).join()");
    const [firsts, plan] = [await lists(), await week()];
    await page.click('[data-fav="Franklin"]');
    assert.deepEqual(await lists(), ['Franklin', 'Franklin']);
    assert.deepEqual(await page.evaluate("[favs.Franklin, document.activeElement.dataset.fav, document.activeElement.getAttribute('aria-pressed')]"), [true, 'Franklin', 'true']);
    assert.equal(await week(), plan, 'favorites do not change the schedule');
    await page.click('[data-fav="Franklin"]');
    assert.deepEqual(await lists(), firsts);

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

    // Installing it as an app: the icons are what the manifest says, and the title bar follows the sky. (Chromium's own check never complains without a window.)
    const wrong = await page.evaluate(async () => { const m = await (await fetch(document.querySelector('[rel=manifest]').href)).json(); return Promise.all(m.icons.map(async i => { const pic = new Image(); pic.src = i.src; await pic.decode(); return `${pic.naturalWidth}x${pic.naturalHeight}` === i.sizes ? '' : i.src; })); });
    assert.deepEqual(wrong, ['', '']);
    for (const [time, color] of [['dusk', '#d9653b'], ['night', '#1c5a78']]) assert.equal(await page.evaluate(t => { sky = t; paint(); return document.querySelector('[name=theme-color]').content; }, time), color);
    await page.evaluate("sky = ''; paint()");

    // A round svg cuts off the corners of its icon unless its overflow is visible.
    const cut = await page.evaluate(() => [...document.querySelectorAll('svg:not([viewBox])')].filter(s => getComputedStyle(s).borderRadius === '50%' && getComputedStyle(s).overflow !== 'visible').map(s => s.parentElement.outerHTML.slice(0, 80)));
    assert.deepEqual(cut, [], 'icons cut off by their circle');

    // Phones have no volume slider, so the buttons under the TV are laid out differently there. Every label must fit its button.
    const phone = await browser.newPage({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
    await phone.route('**/*', serve);
    await phone.addInitScript(() => sessionStorage.setItem('thicket-seen', 1)); // no loading screen, which keeps the page from being used
    await phone.goto(`${SITE}/index.html`);
    await ready(phone);
    for (const [width, lang] of [[320, 'en'], [320, 'es'], [360, 'es'], [390, 'en'], [390, 'es']]) {
      await phone.setViewportSize({ width, height: 800 });
      const spills = await phone.evaluate(lang => {
        speak(lang); cur = { ep: eps[0] }; mode = 'show'; label();
        return [...document.querySelectorAll('#log button span')].filter(s => s.offsetWidth && s.scrollWidth > s.clientWidth + 1).map(s => s.textContent);
      }, lang);
      assert.deepEqual(spills, [], `labels wider than their buttons on a ${width} phone in ${lang}`);
    }
    // The forest ends above the menu, and the menu makes room for the keyboard.
    const edges = await phone.evaluate(() => { scrollTo({ top: 1e6, behavior: 'instant' }); return [$('ground').getBoundingClientRect().bottom, document.querySelector('header nav').getBoundingClientRect().top]; });
    assert.ok(edges[0] <= edges[1] + 2, `the menu covers the bottom of the forest: ${edges}`);
    const menu = () => phone.evaluate(() => [...document.querySelectorAll('header nav a')].filter(a => a.offsetWidth).map(a => a.hash).join(' '));
    assert.equal(await menu(), '#watch #schedule #shows #login #playroom #birthdays #feedback');
    for (const id of ['lname', 'bname', 'ftext']) {
      await phone.focus(`#${id}`);
      assert.equal(await menu(), '', `the menu stays while typing in ${id}`);
    }
    await phone.evaluate('document.activeElement.blur()');
    assert.ok(await menu(), 'the menu comes back after typing');
    await phone.close();

    // Logging in with a passkey, on two devices that share it as a family's phones and computers do.
    const device = async () => {
      const p = await (await browser.newContext({ viewport: { width: 1100, height: 900 }, reducedMotion: 'reduce' })).newPage(); // a click while the login card flips can miss
      p.on('pageerror', e => errors.push(String(e)));
      await p.route('**/*', serve);
      const cdp = await p.context().newCDPSession(p);
      await cdp.send('WebAuthn.enable');
      const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, hasPrf: true, isUserVerified: true, automaticPresenceSimulation: true } });
      await p.addInitScript(() => sessionStorage.setItem('thicket-seen', 1));
      await p.goto(`${SITE}/index.html`);
      await ready(p);
      return { p, cdp, authenticatorId };
    };
    const theirs = p => p.evaluate('waiting.then(() => ({ name: me?.name, stickers, tally, hat: wear?.Hats, favs: Object.keys(favs).filter(s => favs[s]).sort(), unsent: unsent.size }))');
    const says = (p, text) => p.waitForFunction(t => $('lsay').textContent === t, text);
    const { p: one, ...a } = await device(), { p: two, ...b } = await device();
    await one.evaluate(() => { award('Bluey'); wear = { Hats: 'crown', Faces: '', Necks: '' }; keep('wear', wear); });
    await one.click('[data-fav="Franklin"]');
    await one.click('#dice');
    assert.match(await one.inputValue('#lname'), /^\w+ \w+$/, 'the die picks a name');
    await one.fill('#lname', 'Robin');
    await one.click('#lform .green');
    await says(one, "You're in!");
    assert.deepEqual(await theirs(one), { name: 'Robin', stickers: ['Bluey'], tally: {}, hat: 'crown', favs: ['Franklin'], unsent: 0 }, 'a new login starts with what the browser had');
    assert.equal(await one.textContent('#hi'), 'Hi, Robin!');
    assert.deepEqual(await one.locator('#badges b').allTextContents(), ['1', '1'], 'the card counts favorites and stickers');
    await one.click('[data-mine=tabs]');
    assert.ok(await one.isVisible('#g-dress'), 'the card opens the dress-up game');
    const known = await one.evaluate("sent.find(e => e.event === 'identify')");
    assert.deepEqual([known.name, known.id], ['Robin', await one.evaluate('me.id')], 'PostHog gets the name');
    assert.equal(await one.evaluate("sent.find(e => e.event === 'register')?.viewer"), 'Robin', 'and puts it on every event');
    await two.fill('#lname', 'robin');
    await two.click('#lform .green');
    await says(two, 'Someone already has that name. Try another one.');
    await two.waitForFunction("document.activeElement.id === 'lname'"); // ready to type another
    const { credentials: [key] } = await a.cdp.send('WebAuthn.getCredentials', { authenticatorId: a.authenticatorId });
    await b.cdp.send('WebAuthn.addCredential', { authenticatorId: b.authenticatorId, credential: key });
    await two.evaluate(() => { award('Kipper'); favs.Bluey = true; keep('favs', favs); });
    await two.click('#lin');
    await says(two, "You're in!");
    const both = { name: 'Robin', stickers: ['Bluey', 'Kipper'], tally: {}, hat: 'crown', favs: ['Bluey', 'Franklin'], unsent: 0 };
    assert.deepEqual(await theirs(two), both, 'both devices together');
    await one.reload();
    await ready(one);
    assert.deepEqual(await theirs(one), both, 'still logged in after a reload, with what the other device added');
    // Both stay open, and each presses a heart.
    await one.click('[data-fav="Kipper"]');
    await two.click('[data-fav="LeapFrog"]');
    for (const p of [one, two, one]) await p.evaluate('sync()');
    assert.equal(await one.evaluate('document.activeElement.dataset.fav'), 'Kipper', 'saving keeps the keyboard on the heart');
    await one.evaluate("$('shows12').tabIndex = 0, $('shows12').focus(), build()"); // Firefox lets Tab stop on a scrolling box
    both.favs = ['Bluey', 'Franklin', 'Kipper', 'LeapFrog'];
    assert.deepEqual([await theirs(one), await theirs(two)], [both, both], 'a heart on one device does not undo one on another');
    // Without a connection, changes wait and are sent later.
    await one.route('**/account', route => route.abort());
    await one.click('[data-fav="Franklin"]');
    await one.evaluate('sync()');
    assert.equal((await theirs(one)).unsent, 1);
    await one.click('#leave');
    await says(one, "That didn't work, so you're still logged in. Try again later.");
    assert.equal((await theirs(one)).name, 'Robin');
    await one.unroute('**/account');
    await one.reload();
    await ready(one);
    assert.deepEqual((await theirs(one)).favs, ['Bluey', 'Kipper', 'LeapFrog'], 'a change made offline survives a reload');
    // Thicket Wrapped shows only with both a year on the server and PostHog's flag.
    const year = { year: 2027, minutes: 12345, days: 210, shows: 31, top: [['Bluey', 900], ['Kipper', 1], ['<b>x</b>', 3]], hours: Array.from({ length: 24 }, (_, h) => h === 20 ? 600 : 60), best: ['2027-03-09', 82], streak: 5, again: ['Bluey', 'Camping', 4] };
    const bar = () => one.isVisible('#wrapbar');
    await one.evaluate("flags(['wrapped'])"); assert.equal(await bar(), false, 'the flag alone shows nothing');
    execFileSync('python3', ['-c', "import sqlite3, sys; c = sqlite3.connect(sys.argv[1]); c.execute('INSERT INTO wrapped SELECT id, ? FROM users', [sys.argv[2]]); c.commit()", path.join(folder, 'accounts.db'), JSON.stringify(year)]);
    await one.evaluate('flags([]), sync()'); assert.equal(await bar(), false, 'a year without the flag shows nothing');
    await one.evaluate("flags(['wrapped'])"); assert.equal(await bar(), true);
    await one.evaluate("window.was = me; me = {...me, id: 'other'}; wraps.other = wraps[was.id]; present()"); assert.equal(await bar(), false, "one login's flag doesn't count for the next");
    await one.evaluate("flags(['wrapped'], {}, {errorsLoading: true})"); assert.equal(await bar(), false, 'nor do flags that could not be read');
    await one.evaluate('me = was; present()'); assert.equal(await bar(), true);
    await one.evaluate('air(eps[0], 0, {show: eps[0].show})');
    await one.click('#unwrap');
    await one.waitForTimeout(6000); await one.evaluate('away = Date.now() - 2 * 60e3; back()'); assert.equal(await one.evaluate('mode'), 'bumper', 'nothing starts to play behind the present, also after a phone was locked');
    const read = [];
    for (let more = true; more; more = await one.evaluate("$('wnext').textContent !== 'The end!'") && !await one.click('#wnext')) read.push(await one.innerText('#tag'));
    assert.equal(read.length, 8);
    for (const [i, words] of [[1, '12,345 minutes'], [1, '206 hours'], [3, '<b>x</b>'], [3, '1 minute'], [4, 'Lantern keeper'], [5, 'March 9'], [5, '5 days in a row'], [6, 'Camping'], [7, 'Robin']]) assert.ok(read[i].includes(words), `${words} in ${read[i]}`);
    await one.evaluate("speak('es')");
    for (let i = 7; i >= 0; i--) { // every line has its Spanish, except names
      const same = (await one.innerText('#tag')).split('\n').filter(l => l.trim() && read[i].split('\n').includes(l));
      assert.deepEqual(same.filter(l => !/^(Robin|Bluey|Kipper|Camping|<b>x<\/b>|Thicket Wrapped 2027)$/.test(l)), [], `not in Spanish, tag ${i}`);
      if (i) await one.keyboard.press('ArrowLeft');
    }
    await one.evaluate("window.was = me.name; me.name = 'May'; tags = unwrap(wraps[me.id]); turnTag(7)"); assert.equal(await one.innerText('#tag h2'), 'May', 'a name is not translated');
    await one.evaluate("me.name = was; tags = unwrap(wraps[me.id]); turnTag(0); speak('en')");
    for (const width of [320, 390, 760, 1100]) for (const height of [500, 800]) {
      await one.setViewportSize({ width, height });
      assert.deepEqual(await one.evaluate(() => tags.flatMap((_, i) => { turnTag(i); return $('wrapped').scrollWidth > innerWidth || $('tag').scrollWidth > $('tag').clientWidth ? [i] : []; })), [], `tags too wide at ${width}`);
    }
    await one.setViewportSize({ width: 1100, height: 900 });
    await one.keyboard.press('Escape'); await one.waitForFunction("mode === 'show'"); // the TV carries on
    await one.click('#unwrap'); assert.equal(await one.evaluate('mode'), 'break');
    await one.click('#wclose'); await one.waitForFunction("mode === 'show'");
    await one.evaluate("quizzes = {[cur.ep.id || cur.ep.parts[0].id]: {en: [['Q', 'A', 'B', 'C']], es: [['Q', 'A', 'B', 'C']]}}; saw = 1e4; ended()"); assert.equal(await one.evaluate('mode'), 'quiz');
    await one.click('#unwrap'); await one.click('#wclose'); await one.waitForFunction("mode === 'ads'"); // the break comes after a quiz that was left
    await one.evaluate('turnOff()'); await one.evaluate('flags([])'); assert.equal(await bar(), false, 'hidden again when the flag is off');
    // The owner's inbox, once the server lists this login. Notes are strangers' words, so markup in them must stay text.
    const inbox = await one.context().newPage();
    inbox.on('pageerror', e => errors.push(String(e)));
    await inbox.route('**/*', serve);
    const told = text => inbox.waitForFunction(t => $('say').textContent === t, text);
    fs.writeFileSync(path.join(folder, 'feedback.jsonl'), ['{"at": "2026-12-25 13:23", "text": "More Bluey"}', '{"at": "2026-12-25 16:54", "name": "Wren", "text": "<img src=x onerror=boom()>"}', '{"at": "2026', 'null'].join('\n') + '\n');
    await inbox.goto(`${SITE}/inbox.html`);
    await told("This login can't read the notes.");
    execFileSync('python3', ['-c', "import sqlite3, sys; c = sqlite3.connect(sys.argv[1]); c.execute('INSERT INTO readers SELECT id FROM users'); c.commit()", path.join(folder, 'accounts.db')]);
    await inbox.reload();
    await told('4 to look at');
    assert.deepEqual(await inbox.locator('li p').allTextContents(), ['null', '{"at": "2026', '<img src=x onerror=boom()>', 'More Bluey'], 'newest first, as plain text, and damaged lines still show');
    assert.equal(await inbox.locator('li small').nth(2).textContent(), '2026-12-25 16:54, from Wren');
    await inbox.click('#open li:last-child button');
    await told('3 to look at');
    await inbox.reload();
    await told('3 to look at');
    await inbox.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: async t => { window.copied = t; } } }));
    await inbox.click('#copy');
    await told('3 copied');
    assert.equal(await inbox.evaluate('copied'), 'Damaged note\nnull\n\nDamaged note\n{"at": "2026\n\n2026-12-25 16:54, from Wren\n<img src=x onerror=boom()>', 'only the notes that are not done, without the buttons');
    await inbox.click('summary');
    assert.equal(await inbox.textContent('#done p'), 'More Bluey');
    await inbox.click('#done button');
    await told('4 to look at');
    await inbox.route('**/account', route => route.abort());
    await inbox.click('#open button >> nth=0');
    await told("That didn't save. Try again.");
    assert.equal(await inbox.locator('#open li').count(), 4, 'nothing moves when a change is not saved');
    await inbox.unroute('**/account');
    await inbox.route('**/account', route => route.fulfill({ json: {} })); // what the server says after a logout
    await inbox.click('#open button >> nth=0');
    await told('Log into Thicket first, then come back here. Log in');
    assert.ok(await inbox.isHidden('#copy'));
    assert.equal(await inbox.locator('li').count(), 0, 'no notes stay on the screen after a logout');
    await inbox.unroute('**/account');
    await inbox.reload();
    await told('4 to look at');
    await inbox.route('**/account', route => route.fulfill({ json: {} }));
    await one.evaluate("localStorage.setItem('thicket-me', 'null')"); // logging out in another tab
    await told('Log into Thicket first, then come back here. Log in');
    await inbox.evaluate(() => document.body.append(Object.assign(document.createElement('iframe'), { src: 'inbox.html' })));
    await inbox.frameLocator('iframe').getByText('Open this page by itself.').waitFor();
    await inbox.close();
    await one.evaluate("save('me', me)");
    const tab = await one.context().newPage(); // the same browser, a second time
    await tab.route('**/*', serve);
    await tab.goto(`${SITE}/index.html`);
    await ready(tab);
    assert.equal((await theirs(tab)).name, 'Robin');
    // Two tabs of one login see each other's changes, also offline, so neither undoes the other's.
    const off = route => route.abort();
    for (const p of [one, tab]) await p.route('**/account', off);
    await one.click('[data-fav="Franklin"]');
    await tab.waitForFunction('favs.Franklin');
    await tab.evaluate(() => document.querySelector('[data-fav="Dragon Tales"]').click()); // the loading screen is still over it
    await one.waitForFunction("favs['Dragon Tales']");
    for (const p of [one, tab]) await p.evaluate('sync()');
    assert.deepEqual(await one.evaluate("load('unsent').sort()"), ['fav Dragon Tales', 'fav Franklin']);
    for (const p of [one, tab]) await p.unroute('**/account', off);
    // A page closed in the middle of saving still knows what to send.
    const slow = async end => { // the next save waits until the function this returns is called
      let go; const stuck = new Promise(r => go = r), begun = one.waitForRequest('**/account');
      await one.route('**/account', async route => { await stuck; await route[end](); });
      await one.evaluate('void sync()'); await begun;
      return async () => { go(); await one.evaluate('waiting'); await one.unroute('**/account'); };
    };
    let finish = await slow('abort');
    await one.click('[data-fav="Dragon Tales"]');
    await one.click('[data-fav="LeapFrog"]');
    assert.deepEqual(await one.evaluate("load('unsent').sort()"), ['fav Dragon Tales', 'fav Franklin', 'fav LeapFrog']);
    await finish();
    await one.evaluate('sync()');
    assert.deepEqual((await theirs(one)).favs, ['Bluey', 'Franklin', 'Kipper']);
    for (const s of ['Franklin', 'LeapFrog']) await one.click(`[data-fav="${s}"]`);
    // An outfit that arrived isn't sent again when another tab changed something meanwhile, or it would undo a newer one from another device.
    const hat = h => one.evaluate(h => { wear = { ...wear, Hats: h }; keep('wear', wear); }, h);
    await hat('cap');
    finish = await slow('fallback');
    await tab.evaluate(() => document.querySelector('[data-fav="Dragon Tales"]').click());
    await one.waitForFunction("favs['Dragon Tales']");
    await finish();
    assert.deepEqual(await one.evaluate("[...unsent]"), ['fav Dragon Tales'], 'only what is new stays to be sent');
    await one.click('[data-fav="Dragon Tales"]');
    await hat('crown');
    await one.evaluate('sync()');
    // While logging out, nothing can change that would be lost.
    let still;
    await one.route('**/account', async route => { if (route.request().postDataJSON().do === 'leave') still = await one.evaluate('document.body.inert && !watched'); await route.fallback(); });
    await one.evaluate('watched = 170');
    await one.click('#leave');
    await says(one, 'See you soon! Everything is saved with your login.');
    assert.deepEqual(await theirs(one), { name: undefined, stickers: [], tally: {}, hat: undefined, favs: [], unsent: 0 }, 'the next person starts fresh');
    assert.equal(still, true);
    await tab.waitForFunction('!me');
    await tab.evaluate("back(), sync()");
    assert.deepEqual(await theirs(tab), await theirs(one), 'the other tab is logged out too');
    assert.equal(await one.evaluate("watched + Object.keys(load('favs')).length + load('stickers').length"), 0, 'and puts nothing back');
    assert.equal(await one.evaluate("load('stickers').length + sent.filter(e => e.event === 'reset').length"), 1);
    await two.evaluate('sync()');
    assert.deepEqual(await theirs(two), { ...both, favs: ['Bluey', 'Kipper', 'LeapFrog'] }, 'logging out in one place loses nothing');
    // Someone logs in while another tab still shows the passkey prompt: nobody else joins them there.
    const asks = []; tab.on('request', r => r.url().endsWith('/account') && asks.push(r.postDataJSON().do));
    await tab.evaluate(() => { navigator.credentials.get = () => new Promise(r => window.finish = r); $('lin').click(); });
    await tab.waitForFunction('window.finish');
    await one.click('#lin');
    await says(one, "You're in!");
    await tab.evaluate(() => { const none = new ArrayBuffer(1); finish({ id: 'x', response: { clientDataJSON: none, authenticatorData: none, signature: none } }); });
    await says(tab, 'Someone just logged in here, in another tab. They need to log out first.');
    assert.ok(!asks.includes('login'), 'the second login is never sent');
    assert.equal((await theirs(one)).name, 'Robin');
    await one.click('#leave');
    await says(one, 'See you soon! Everything is saved with your login.');
    await tab.waitForFunction('!me');
    // A browser that can't store anything can still log in, and asks the server only a few times.
    let asked = 0;
    await one.evaluate(() => { Storage.prototype.setItem = () => { throw Error('full'); }; });
    one.on('request', r => asked += r.url().endsWith('/account'));
    // Another tab's save waits for the login, which changes the cookie they share.
    let early = 0, loggedIn = false;
    tab.on('request', r => early += r.url().endsWith('/account') && !loggedIn);
    await one.route('**/account', async route => { if (route.request().postDataJSON().do === 'login') { await tab.evaluate('void sync()'); await tab.waitForTimeout(300); loggedIn = true; } await route.fallback(); });
    await one.click('#lin');
    await says(one, "You're in!");
    await one.waitForTimeout(1000);
    assert.equal((await theirs(one)).name, 'Robin');
    assert.deepEqual([early, loggedIn], [0, true], 'no save during a login');
    assert.ok(asked <= 4, `${asked} requests for one login`);
    await one.context().close(); await two.context().close();

    {
      // Everything someone collects, makes and picks follows the login. Both devices already had some, one from before counts added up.
      const { p: mum, ...m } = await device(), { p: ipad, ...i } = await device();
      const old = { caught: 12, tally: { 'Acorn catcher': 3 }, picked: ['tulip', 'daisy'], birthdays: [{ name: 'Wren', m: 4, d: 2 }], plots: [{ k: 'berry', s: 4, at: 1 }, null, null, null, null], votes: { Bluey: 'up' }, paint: { 1: { 0: 3 } }, ontv: 1 };
      const has = p => p.evaluate("waiting.then(() => ({ caught: $('caught').textContent, acorns: tally['Acorn catcher'], flowers: flowers.map(f => f.split(' ')[1]).join(), forest: $('mine').children.length, cards: bdays.map(b => b.name).sort().join(), plots: plots.map(p => p?.k || '').join(), votes: { ...thumbs }, paint: paintbox, ontv, unsent: unsent.size }))");
      const settle = async p => { for (let n = 0; n < 3; n++) await p.evaluate('sync()'); };
      const put = (p, v) => p.evaluate(v => { localStorage.clear(); for (const k in v) localStorage.setItem('thicket-' + k, JSON.stringify(v[k])); }, v).then(() => p.reload()).then(() => ready(p));
      await put(mum, old);
      assert.equal(await mum.evaluate('caught.textContent'), '12 caught', 'the jar keeps what it had');
      // Chromium's pretend passkeys don't take their secret along to another device, as Apple's do, so it is copied by hand.
      await mum.evaluate(() => { const real = PublicKeyCredential.prototype.getClientExtensionResults; PublicKeyCredential.prototype.getClientExtensionResults = function () { const r = real.call(this); window.secret = [...new Uint8Array(r.prf.results.first)]; return r; }; });
      await mum.fill('#lname', 'Mum'); await mum.click('#lform .green'); await says(mum, "You're in!"); await settle(mum);
      const first = { caught: '12 caught', acorns: 3, flowers: 'tulip,daisy', forest: 2, cards: 'Wren', plots: 'berry,,,,', votes: { Bluey: 'up' }, paint: { 1: { 0: 3 } }, ontv: 1, unsent: 0 };
      assert.deepEqual(await has(mum), first);
      await put(ipad, { ...old, caught: 30, tally: { 'Acorn catcher': 1 }, picked: ['tulip'], birthdays: [{ name: 'Wren', m: 4, d: 2 }, { name: 'Otter', m: 5, d: 3 }], plots: [{ k: 'daisy', s: 1, at: 1 }, null, null, null, null], votes: { Bluey: 'down', Kipper: 'up' }, paint: { 1: { 0: 9 }, 2: { 4: 1 } }, ontv: 2 });
      const copyKey = async () => i.cdp.send('WebAuthn.addCredential', { authenticatorId: i.authenticatorId, credential: (await m.cdp.send('WebAuthn.getCredentials', { authenticatorId: m.authenticatorId })).credentials[0] });
      await copyKey();
      const secret = await mum.evaluate('secret'); assert.equal(secret.length, 32);
      const sameSecret = s => { PublicKeyCredential.prototype.getClientExtensionResults = () => ({ prf: { results: { first: new Uint8Array(s).buffer } } }); };
      await ipad.addInitScript(sameSecret, secret); await ipad.evaluate(sameSecret, secret);
      await ipad.click('#lin'); await says(ipad, "You're in!"); await settle(ipad); await settle(mum);
      const joined = { caught: '42 caught', acorns: 4, forest: 3, cards: 'Otter,Wren', plots: 'berry,daisy,,,', votes: { Bluey: 'up', Kipper: 'up' }, paint: { 1: { 0: 3 }, 2: { 4: 1 } }, ontv: 1, unsent: 0 };
      for (const p of [mum, ipad]) { const { flowers, ...rest } = await has(p); assert.deepEqual([rest, flowers.split(',').sort().join()], [joined, 'daisy,tulip,tulip'], 'both devices together'); }
      for (const p of [mum, ipad]) { await p.reload(); await ready(p); await settle(p); assert.equal((await has(p)).caught, '42 caught', 'nothing counts twice'); }
      // Both catch at once, and one answer gets lost on the way back.
      await mum.evaluate("add('caught'), tick('Acorn catcher')"); await ipad.evaluate("add('caught'), add('caught')");
      await mum.route('**/account', async route => { await account({ request: () => route.request(), fulfill: async () => {}, abort: async () => {} }); await route.abort(); });
      await mum.evaluate('sync()'); await mum.unroute('**/account');
      await settle(ipad); await settle(mum); await settle(ipad);
      for (const p of [mum, ipad]) assert.deepEqual([(await has(p)).caught, await p.evaluate("stickers.includes('Acorn catcher')")], ['45 caught', true]);
      // Safari empties a page's storage after a week away, but the login stays.
      await ipad.evaluate(() => localStorage.clear()); await ipad.reload(); await ready(ipad, 'me');
      await ipad.evaluate("waiting.then(() => { add('caught'); add('caught'); })");
      await settle(ipad); await settle(mum);
      for (const p of [mum, ipad]) assert.equal((await has(p)).caught, '47 caught', 'new catches count after the storage was emptied');
      // Garden, forest, thumbs and pictures, changed on one device and taken back on the other.
      await mum.evaluate(() => { open('garden', true); $('plot').querySelector('[data-p="0"]').click(); delete thumbs.Kipper; keep('votes', thumbs, 'vote Kipper'); pageNo = 2; $('blank').click(); });
      await settle(mum); await settle(ipad);
      let now = await has(ipad);
      assert.deepEqual([now.plots, now.forest, now.votes, now.paint], [',daisy,,,', 4, { Bluey: 'up' }, { 1: { 0: 3 } }]);
      await ipad.evaluate(() => { pageNo = 2; document.querySelector('#sheet [data-s="1"]') || page(); $('sheet').querySelector('[data-s="1"]').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
      await settle(ipad); await settle(mum);
      assert.deepEqual((await has(mum)).paint[2], { 1: 0 }, 'coloring a page that was wiped elsewhere');
      // Birthday cards: made on both at once, one taken away, and the server only ever sees them locked.
      const seen = []; for (const p of [mum, ipad]) p.on('request', r => r.url().endsWith('/account') && seen.push(r.postData()));
      const make = (p, name) => p.evaluate(name => { $('bname').value = name; $('bform').requestSubmit(); }, name);
      await make(mum, 'Badger'); await make(ipad, 'Fern'); await ipad.evaluate("document.querySelector('[data-gone]').click()");
      await Promise.all([settle(mum), settle(ipad)]); await settle(mum); await settle(ipad);
      const names = (await has(mum)).cards; assert.equal(names, (await has(ipad)).cards);
      assert.ok(names.includes('Badger') && names.includes('Fern') && names.split(',').length === 3, names);
      assert.ok(seen.some(s => s.includes('"cards"')) && !seen.some(s => /Badger|Fern|Wren|Otter/.test(s)), 'no name leaves the browser');
      for (const f of fs.readdirSync(folder)) assert.ok(!/Badger|Otter/.test(fs.readFileSync(path.join(folder, f), 'latin1')), 'nor reaches the server');
      assert.equal(await mum.evaluate("lockKey().then(k => k.extractable)"), false);
      // A card made on a device whose clock is ahead can still be removed.
      await mum.evaluate("recard({ ...cardTimes, [cardKey({ name: 'Newt', m: 1, d: 1 })]: Date.now() + 3e5 }); sync()"); await settle(ipad);
      await ipad.evaluate("document.querySelector(`[data-gone=\"${bdays.findIndex(b => b.name === 'Newt')}\"]`).click()"); await settle(ipad); await settle(mum);
      assert.equal((await has(mum)).cards, names);
      // A key that can't open the saved cards is dropped, and the saved ones stay.
      await ipad.evaluate(async () => { const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']); await drawer('readwrite', s => s.put(key, me.id)); });
      await settle(ipad); await ipad.waitForFunction("!$('unlock').hidden"); await settle(mum);
      assert.equal((await has(mum)).cards, names);
      // A browser without the key shows its own cards, changes nothing on the server, and opens them with the passkey.
      await ipad.evaluate("drawer('readwrite', s => s.clear())"); await ipad.reload(); await ready(ipad);
      await ipad.waitForFunction("!$('unlock').hidden && $('bsay').textContent.startsWith('Your login has birthday cards') && $('lsay').textContent.startsWith('Welcome back! Your birthday cards need')");
      await make(ipad, 'Moth'); await settle(ipad); await settle(mum);
      assert.equal((await has(mum)).cards, names);
      await ipad.click('#unlock'); await ipad.waitForFunction("$('unlock').hidden && $('lsay').textContent === HELLO"); await settle(ipad); await settle(mum);
      assert.ok((await has(mum)).cards.includes('Moth'));
      // A page that was already open hears about a new card when someone comes back to it, and sends its own when they leave.
      const turn = (p, hidden) => p.evaluate(h => { Object.defineProperty(document, 'hidden', { value: h, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); return waiting; }, hidden);
      await turn(ipad, true); await mum.evaluate("stampCard(cardKey({ name: 'Finch', m: 6, d: 4 }), 1)"); await turn(mum, true); await turn(ipad, false);
      assert.ok((await has(ipad)).cards.includes('Finch')); await turn(mum, false);
      // A second tab hears about a new card, and a catch still goes after another tab wiped the list of unsent changes.
      const tab = await mum.context().newPage(); await tab.route('**/*', serve); await tab.goto(`${SITE}/index.html`); await ready(tab, 'me');
      await mum.evaluate("stampCard(cardKey({ name: 'Heron', m: 7, d: 5 }), 1)"); await tab.waitForFunction("bdays.some(b => b.name === 'Heron')");
      await tab.evaluate("waiting.then(() => { add('caught'); unsent.clear(); owe(); return sync(); })"); assert.equal(await tab.evaluate('Object.keys(owed).length'), 0);
      await tab.evaluate("lockKey().then(async key => { await drawer('readwrite', s => s.clear()); await sync(); await drawer('readwrite', s => s.put(key, me.id)); await sync(); })");
      assert.ok(await tab.evaluate("$('unlock').hidden"), 'a key from another tab ends the reminder');
      await tab.close(); await settle(mum);
      // Safari emptied the storage and the server is away: a catch still counts once it's back.
      const caught = await settle(ipad).then(() => ipad.evaluate('tally.caught'));
      await ipad.route('**/account', route => route.abort()); await ipad.evaluate(() => localStorage.clear()); await ipad.reload(); await ready(ipad);
      await ipad.evaluate("waiting.then(() => add('caught'))"); await ipad.unroute('**/account'); await ipad.reload(); await ready(ipad, 'me');
      await settle(ipad); await settle(mum); assert.equal(await mum.evaluate('tally.caught'), caught + 1);
      // A note carries the login.
      await mum.route('**/feedback', route => { const q = route.request(); return account({ request: () => q, fulfill: a => route.fulfill(a), abort: () => route.abort() }); });
      await mum.fill('#ftext', 'More Kipper!'); await mum.click('#fform button'); await mum.waitForFunction("$('fsay').textContent.startsWith('Bramble got')");
      assert.deepEqual((({ name, text }) => ({ name, text }))(JSON.parse(fs.readFileSync(path.join(folder, 'feedback.jsonl'), 'utf8').trim().split('\n').pop())), { name: 'Mum', text: 'More Kipper!' });
      // An app added to the Home Screen or Dock starts with Safari's cookie and nothing else: logged in, but asking for the passkey to open the cards.
      const { p: app, ...a } = await device();
      await app.context().addCookies(await mum.context().cookies()); await app.reload(); await ready(app, "me && !$('unlock').hidden");
      assert.deepEqual([await app.textContent('#hi'), (await has(app)).cards], ['Hi, Mum!', '']);
      await a.cdp.send('WebAuthn.addCredential', { authenticatorId: a.authenticatorId, credential: (await m.cdp.send('WebAuthn.getCredentials', { authenticatorId: m.authenticatorId })).credentials[0] });
      await app.evaluate(sameSecret, secret); await app.click('#unlock'); await app.waitForFunction("$('unlock').hidden"); await settle(app);
      assert.equal((await has(app)).cards, (await has(mum)).cards);
      await app.context().close();
      // Logging out takes it all along, and logging in brings it back once.
      const before = await has(mum);
      await mum.evaluate("add('caught')"); before.caught = '50 caught';
      await mum.click('#leave'); await says(mum, 'See you soon! Everything is saved with your login.');
      const none = { caught: 'Catch one!', acorns: undefined, flowers: '', forest: 0, cards: '', plots: ',,,,', votes: {}, paint: {}, ontv: null, unsent: 0 };
      assert.deepEqual(await has(mum), none, 'the next person starts fresh');
      assert.equal(await mum.evaluate("drawer('readonly', s => s.count())"), 0, 'and the key is gone');
      await mum.reload(); await ready(mum); assert.deepEqual(await has(mum), none);
      await mum.click('#lin'); await says(mum, "You're in!"); await settle(mum);
      assert.deepEqual(await has(mum), before);
      // A catch that arrives after the server ended the login waits for the next one, and so does one that the old page hadn't sent.
      await ipad.evaluate("inTurn(() => account({ do: 'leave' }))"); await ipad.evaluate("add('caught'), sync()"); await ipad.waitForFunction('!me');
      await ipad.click('#lin'); await says(ipad, "You're in!");
      await ipad.evaluate("waiting.then(() => { save('tally', { ...tally, Musician: 3 }); localStorage.removeItem('thicket-owed'); localStorage.removeItem('thicket-caught'); save('me', { id: me.id, name: me.name }); })");
      await ipad.reload(); await ready(ipad); await settle(ipad); await settle(mum);
      assert.deepEqual([(await has(mum)).caught, await mum.evaluate('tally.Musician')], ['51 caught', 3]);
      // When only the last card can't be saved, only that one stays after logging out.
      await mum.route('**/account', route => route.request().postData().includes('"cards"') ? route.abort() : route.fallback());
      await make(mum, 'Vole'); await mum.click('#leave'); await says(mum, 'See you soon! Your birthday cards stay in this browser. Everything else is saved with your login.');
      assert.equal((await has(mum)).cards, 'Vole');
      // A removal that can't be saved keeps the login open, or the card would come back.
      await ipad.route('**/account', route => route.request().postData().includes('"cards"') ? route.abort() : route.fallback());
      const count = await ipad.evaluate('bdays.length'); await ipad.evaluate("document.querySelector('[data-gone]').click()");
      await ipad.click('#leave'); await says(ipad, "That didn't work, so you're still logged in. Try again later.");
      await ipad.unroute('**/account'); await ipad.click('#leave'); await says(ipad, 'See you soon! Everything is saved with your login.');
      await ipad.evaluate(() => { thumbs.Bluey = 'down'; keep('votes', thumbs, 'vote Bluey'); sent = []; });
      await ipad.click('#lin'); await says(ipad, "You're in!"); await settle(ipad);
      assert.equal(await ipad.evaluate('bdays.length'), count - 1, 'a removed card stays removed');
      assert.deepEqual(await ipad.evaluate("sent.filter(e => e.event === 'vote').map(e => [e.properties.show, e.properties.vote, e.properties.was])"), [['Bluey', 'none', 'down']], 'a thumb that gives way to the login\'s is taken back');
      // A passkey opened for one login never makes a key for the next one.
      await ipad.evaluate("drawer('readwrite', s => s.clear())"); await ipad.reload(); await ready(ipad, "!$('unlock').hidden");
      await ipad.evaluate(() => { const get = navigator.credentials.get.bind(navigator.credentials); navigator.credentials.get = async o => { const c = await get(o); me = { ...me, id: 'someone else' }; stored = me.id; save('me', me); return c; }; $('unlock').click(); });
      await ipad.waitForFunction("$('bsay').textContent.startsWith('That passkey is for another')");
      assert.equal(await ipad.evaluate("drawer('readonly', s => s.count())"), 0);
      // A passkey that can't lock cards leaves them in the browser, also after logging out.
      const { p: plain, ...pl } = await device();
      await plain.evaluate(() => { window.realResults = PublicKeyCredential.prototype.getClientExtensionResults; PublicKeyCredential.prototype.getClientExtensionResults = () => ({}); });
      await make(plain, 'Mole'); await plain.fill('#lname', 'Plain'); await plain.click('#lform .green'); await says(plain, "You're in!"); await settle(plain);
      await plain.click('#unlock'); await plain.waitForFunction("$('bsay').textContent.startsWith('This passkey can')");
      await plain.evaluate('sync()'); assert.ok(await plain.evaluate("$('bsay').textContent.startsWith('This passkey can')"), 'the next sync leaves it there');
      await plain.click('#leave'); await says(plain, 'See you soon! Your birthday cards stay in this browser. Everything else is saved with your login.');
      assert.equal((await has(plain)).cards, 'Mole');
      // So it can get a second passkey from another app, and the cards follow. The first app is refused, and so is another app that can't lock cards.
      const tried = async start => { await plain.click('#another'); await plain.waitForFunction(s => $('bsay').textContent.startsWith(s), start); }, otherApp = () => pl.cdp.send('WebAuthn.clearCredentials', { authenticatorId: pl.authenticatorId });
      await plain.click('#lin'); await says(plain, "You're in!"); await settle(plain); assert.ok(await plain.evaluate("$('another').hidden"));
      const offered = async () => { await plain.click('#unlock'); await plain.waitForFunction("!$('another').hidden"); }, apps = () => pl.cdp.send('WebAuthn.getCredentials', { authenticatorId: pl.authenticatorId });
      const prf = on => plain.evaluate(on => { PublicKeyCredential.prototype.getClientExtensionResults = on ? realResults : () => ({}); }, on);
      await plain.evaluate('window.realTimeout = setTimeout; window.setTimeout = (f, ms) => realTimeout(f, ms === 54e4 ? 500 : ms)');
      await offered(); await plain.waitForFunction("$('another').hidden && $('bsay').textContent.startsWith('Cards are kept')"); await plain.evaluate('window.setTimeout = realTimeout'); // the offer ends before the server forgets
      await offered(); assert.equal(await plain.evaluate('typeof agreed'), 'undefined', "other scripts can't read the passkey's answer");
      const bitwarden = (await apps()).credentials[0], cookies = await plain.context().cookies(); await plain.context().clearCookies();
      await tried("That didn't work, so nothing changed"); await plain.context().addCookies(cookies);
      assert.equal((await apps()).credentials[0].credentialId, bitwarden.credentialId, 'an ended session never replaces the first passkey'); assert.ok(await plain.evaluate("$('another').hidden"));
      await offered(); await tried('That app already has a passkey'); await otherApp(); await tried("That passkey can't lock cards either"); await otherApp();
      // The server never heard of the new passkey: no cards are locked with it.
      await prf(true); await plain.route('**/account', route => route.request().postData().includes('"add"') ? route.abort() : route.fallback());
      await tried("That didn't work, so nothing changed"); await plain.unroute('**/account');
      await plain.click('#unlock'); await plain.waitForFunction("$('bsay').textContent.startsWith(\"Thicket doesn't know\")"); assert.equal(await plain.evaluate("drawer('readonly', s => s.count())"), 0);
      await otherApp(); await pl.cdp.send('WebAuthn.addCredential', { authenticatorId: pl.authenticatorId, credential: bitwarden }); await prf(false); await offered(); await otherApp(); await prf(true);
      await tried('Your cards follow your login'); await settle(plain);
      assert.ok(await plain.evaluate("$('another').hidden && $('unlock').hidden && Object.keys(shared).length === 1"), 'the card reached the server');
      await plain.click('#leave'); await says(plain, 'See you soon! Everything is saved with your login.'); assert.equal((await has(plain)).cards, '');
      await plain.click('#lin'); await says(plain, "You're in!"); await settle(plain); assert.deepEqual([await plain.textContent('#hi'), (await has(plain)).cards], ['Hi, Plain!', 'Mole']);
      // Once cards are locked, a passkey that can't open them doesn't offer another one.
      await plain.evaluate("drawer('readwrite', s => s.clear())"); await plain.reload(); await ready(plain, "sealed && !$('unlock').hidden");
      await plain.evaluate(() => { PublicKeyCredential.prototype.getClientExtensionResults = () => ({}); });
      await plain.click('#unlock'); await plain.waitForFunction("$('bsay').textContent.startsWith('This passkey can') && $('bsay').textContent.includes('open') && $('another').hidden");
      for (const p of [mum, ipad, plain]) await p.context().close();
    }

    // Moving to a new address, with and without a login.
    {
      const move = go => fs.writeFileSync(path.join(folder, 'moved.json'), JSON.stringify({ origins: [NEW], old: SITE, go }));
      const all = p => p.evaluate("waiting.then(() => ({ name: me?.name, favs: Object.keys(favs), acorns: tally['Acorn catcher'], cards: bdays.map(b => b.name).join(), vol: load('vol', null), game: load('game', null) }))");
      const play = p => p.evaluate(() => { favs = { Bluey: true }; keep('favs', favs, 'fav Bluey'); tick('Acorn catcher'); stampCard(cardKey({ name: 'Zoë #1', m: 3, d: 4 }), 1); save('vol', 33); save('game', 'color'); });
      const arrives = async p => { await p.goto(`${SITE}/index.html`); await p.waitForURL(u => u.href === `${NEW}/`); await ready(p, "performance.getEntriesByType('navigation')[0].type === 'reload'"); };
      const mine = { name: undefined, favs: ['Bluey'], acorns: 1, cards: 'Zoë #1', vol: 33, game: 'color' };
      const { p: guest } = await device(), { p: member } = await device();
      await play(guest); await play(member);
      await member.fill('#lname', 'Mover'); await member.click('#lform .green'); await says(member, "You're in!"); await member.evaluate('sync()');
      move(false); await guest.reload(); await ready(guest); await guest.evaluate('moving');
      assert.equal(new URL(guest.url()).origin, SITE, 'nobody is sent on before "go"');
      move(true);
      await member.route(`${NEW}/**`, route => route.abort()); await member.reload(); await ready(member); await member.evaluate('moving');
      assert.deepEqual([new URL(member.url()).origin, (await all(member)).name], [SITE, 'Mover'], 'nobody is sent to an address they cannot open');
      await member.unroute(`${NEW}/**`);
      await member.route(`${NEW}/account`, route => route.fulfill({ status: 502, headers: { 'access-control-allow-origin': SITE } })); await member.reload(); await ready(member); await member.evaluate('moving');
      assert.equal(new URL(member.url()).origin, SITE, 'nor to one where logging in is broken');
      await member.unroute(`${NEW}/account`);
      await member.evaluate(() => sessionStorage.setItem('fox', 1)); await member.addInitScript(() => { if (sessionStorage.getItem('fox')) PublicKeyCredential.getClientCapabilities = async () => ({ relatedOrigins: false }); });
      await member.reload(); await ready(member); await member.evaluate('moving');
      assert.equal(new URL(member.url()).origin, SITE, "nor to one where this browser can't log in");
      await member.evaluate(() => sessionStorage.removeItem('fox'));
      // Nor logged out while something isn't saved.
      const full = route => route.request().postDataJSON()?.do === 'save' ? route.fulfill({ status: 413 }) : route.fallback();
      await member.route('**/account', full); await member.evaluate("unsent.add('fav Bluey'), owe()"); await member.reload(); await ready(member); await member.evaluate('moving');
      assert.deepEqual([new URL(member.url()).origin, (await all(member)).name], [SITE, 'Mover'], 'nothing unsaved is lost');
      await member.unroute('**/account', full);
      // Someone who played at both addresses keeps both.
      move(false); const { p: twice } = await device();
      await play(twice); await twice.evaluate("plots[0] = { k: 'sunflower', s: 1, at: 1 }, keep('plots', plots), award('Bluey')");
      await twice.goto(`${NEW}/`); await ready(twice);
      await twice.evaluate(() => { favs = { Kipper: true }; keep('favs', favs); tick('Acorn catcher'); award('Kipper'); stampCard(cardKey({ name: 'Newt', m: 1, d: 1 }), 1); plots[0] = { k: 'tulip', s: 2, at: 2 }; keep('plots', plots); });
      move(true); await arrives(twice);
      assert.deepEqual(await all(twice), { name: undefined, favs: ['Bluey', 'Kipper'], acorns: 2, cards: 'Zoë #1,Newt', vol: 33, game: 'color' });
      assert.deepEqual(await twice.evaluate('[stickers, plots.map(p => p && p.k), owed["Acorn catcher"]]'), [['Bluey', 'Kipper'], ['tulip', 'sunflower', null, null, null], 2]);
      await twice.context().close();
      const down = route => route.request().method() === 'POST' ? route.fulfill({ status: 502 }) : route.fallback();
      await guest.route(`${NEW}/account`, down); await guest.goto(`${SITE}/index.html`); await guest.waitForURL(u => u.href === `${NEW}/`); await ready(guest); await guest.evaluate('moving');
      assert.deepEqual((await all(guest)).favs, [], 'nothing is brought in before the server says who is logged in');
      await guest.unroute(`${NEW}/account`, down);
      await arrives(guest);
      assert.deepEqual(await all(guest), mine, 'what a browser kept comes along');
      assert.equal(await guest.evaluate("sent.filter(e => e.event === 'visit').length"), 1);
      await guest.evaluate("favs.Kipper = true, keep('favs', favs, 'fav Kipper')");
      await guest.goto(`${SITE}/index.html`); await guest.waitForURL(u => u.href === `${NEW}/`); await ready(guest);
      assert.deepEqual((await all(guest)).favs, ['Bluey', 'Kipper'], 'an old bookmark undoes nothing');
      await arrives(member);
      assert.equal(await member.textContent('#lsay'), 'Thicket has a new address! Log in once more, and everything comes back.');
      assert.deepEqual(await all(member), { ...mine, favs: [], acorns: undefined, cards: '' }, 'a login keeps its things on the server');
      await member.click('#lin'); await says(member, "You're in!"); await member.evaluate('sync()');
      assert.deepEqual(await all(member), { ...mine, name: 'Mover' }, 'the old passkey opens the login and its cards');
      // Another tab logs in while the page checks the new address: what is there now belongs to that login, so the page must notice.
      move(false); const { p: late } = await device(), tab = await late.context().newPage();
      await tab.route('**/*', route => route.fulfill({ body: '' })); await tab.goto(SITE); move(true);
      await late.route(`${NEW}/account`, async route => { if (route.request().method() === 'GET') { await tab.evaluate("localStorage.setItem('thicket-me', '{\"id\":\"x\",\"name\":\"Late\"}')"); await new Promise(ok => setTimeout(ok, 300)); } return route.fallback(); });
      await arrives(late); assert.equal(await late.evaluate("load('moved', null)"), true, 'a login from another tab is not taken for nobody');
      await late.context().close();
      move(false); const { p: fresh } = await device();
      await fresh.goto(`${NEW}/index.html#${encodeURIComponent('[["thicket-vol","1"]]')}`, { referer: 'https://evil.example/' }); await ready(fresh); await fresh.evaluate('moving');
      assert.deepEqual([(await all(fresh)).vol, fresh.url()], [null, `${NEW}/index.html`], 'only the old address may bring things, and nothing stays in the address');
      fs.rmSync(path.join(folder, 'moved.json'));
      for (const p of [guest, member, fresh]) await p.context().close();
    }

    // A page left open follows the months, and PostHog's flag turns Christmas on and off. 29 February birthdays move to the 28th.
    const on = async day => { await page.clock.setSystemTime(day); return page.evaluate(() => { paint(); return [xmas(), eps.some(e => e.month === 12), !!document.querySelector('.snow'), wearing().Hats === 'santa']; }); };
    const yes = [true, true, true, true], no = [false, false, false, false];
    assert.deepEqual(await on('2026-12-20T17:00:00Z'), no, 'no Christmas without the flag, not even in December');
    await page.evaluate("flags(['christmas'])"); assert.deepEqual(await on('2026-12-20T17:01:00Z'), yes, 'the flag brings Christmas');
    await page.evaluate('flags([], {}, {errorsLoading: true})'); assert.deepEqual(await on('2026-12-20T17:02:00Z'), yes, 'flags that could not be read change nothing');
    await page.reload(); await ready(page); assert.deepEqual(await on('2026-12-20T17:03:00Z'), yes, 'it is there from the start on the next visit');
    await page.evaluate('flags([])'); assert.deepEqual(await on('2026-12-28T17:00:00Z'), no, 'and the flag ends it');
    await on('2027-02-28T17:00:00Z');
    assert.equal(await page.evaluate("bdays = [{name: 'Leap', m: 1, d: 29}], today().length"), 1);

    await page.evaluate("open('match')");
    await page.reload();
    await ready(page, "$('deck').children.length"); // the last game played opens with its cards

    // A page the browser kept from before an update loads itself again, once.
    const old = await browser.newPage(), dates = ['2026-01-01', '2026-02-01', '2026-03-01'].map(d => new Date(d).toUTCString()); let sentPages = 0;
    await old.route('**/*', serve);
    await old.route('**/index.html', route => route.fulfill({ path: path.join(__dirname, 'index.html'), headers: { 'last-modified': dates[Math.min(sentPages++, 2)] } }));
    await old.goto(`${SITE}/index.html`); await ready(old); await old.waitForTimeout(300);
    assert.equal(sentPages, 3, 'an old page is reloaded once: the page, the check, the new page');
    // If the server never answers the check, the channel starts anyway.
    await old.route('**/index.html', route => sentPages++ === 3 ? route.fallback() : new Promise(() => {}));
    await old.goto(`${SITE}/index.html`); await old.waitForFunction('eps.length', null, { timeout: 10000 });
    // Nor does it reload under someone who already clicked or typed.
    let answer; const typed = new Promise(ok => answer = ok); sentPages = 0;
    await old.route('**/index.html', async route => { const n = sentPages++; if (n) await typed; await route.fulfill({ path: path.join(__dirname, 'index.html'), headers: { 'last-modified': dates[Math.min(n, 2)] } }); });
    await old.goto(`${SITE}/index.html`); await old.keyboard.press('a'); answer();
    await ready(old); await old.waitForTimeout(300);
    assert.equal(sentPages, 2, 'an old page stays while someone is using it');
    await old.close();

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

    // If YouTube's script doesn't load, the page tries twice more before it shows previews.
    for (const [failures, demo] of [[2, false], [3, true]]) {
      const shaky = await browser.newPage(); let asked = 0;
      await shaky.route('**/*', serve); await shaky.route('**/iframe_api', route => ++asked > failures ? route.fallback() : route.abort());
      await shaky.clock.install(); await shaky.goto(`${SITE}/index.html`); await shaky.waitForFunction('eps.length');
      for (let i = 0; i < 4; i++) { await shaky.waitForTimeout(200); await shaky.clock.runFor(3100); }
      assert.deepEqual([asked, await shaky.evaluate('[demo, !!yt]')], [3, [demo, !demo]], `after ${failures} failures`);
      await shaky.close();
    }

    assert.deepEqual(errors, [], 'errors on the page');
    console.log('all good');
  } finally {
    service.kill(); fs.rmSync(folder, { recursive: true });
    await browser?.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
