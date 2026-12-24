# Thicket TV notes

Background for anyone working on the code: how it got here, why things are the way they are, what was tried, and what is still unproven. The rules are in `CLAUDE.md`. Read this before changing the player, the schedule, the finder or the show list.

## Where things stand (24 December 2026)

- 642 episodes, 46 shows, about 272 hours. 247 more episodes from 14 shows are in `removed-shows.json`.
- `breaks.json` has 37 commercials and 10 Sprout clips.
- The finder's full check, run with a real API key, found no dead videos. It found 12 wrong lengths, which are fixed.
- The site runs on an always-on server on a private network, and the owner confirmed it works. Before that it ran on a local web server on a Mac.
- Several people test it on computers, an iPad and phones. Feedback comes as short messages and marked-up screenshots.

## How it got here

1. Planned as a Noggin or PBS Kids style site, then narrowed to a recreation of Sprout.
2. The first player looked like YouTube in a box. It was rebuilt so YouTube only supplies the picture, and Thicket does everything around it.
3. Added on request: autoplay, station breaks with era commercials, the Sprout morning and night shows, the Christmas theme, phone layout, playroom games, Spanish.
4. The show list grew to 59 shows, then testers cut 14 and asked for Bear in the Big Blue House.
5. `check.html` became the episode finder, and the project moved to git.
6. The site moved from the Mac to the server, which gets updates with `git pull`.

`index.html` used to be produced by one-off scripts. Those are gone. It is the source now, so edit it directly.

## Why it works this way

| Decision | Reason |
|---|---|
| YouTube embeds instead of downloaded files | Streaming tools like yt-dlp were considered and turned down. Embeds from official channels need no storage and don't copy anything. |
| No backend, no build | A few static files run anywhere, and there is nothing to maintain. |
| One exception: `feedback.py` | Notes from viewers have to be saved somewhere. The owner chose their own server over Web3Forms and Formspree, which would store viewers' notes with an outside company. |
| Schedule worked out from the clock | Every device shows the same thing with no server. |
| A hash orders the shows each day | It varies daily but still agrees across devices. |
| Commercials count as a fixed 170 seconds (`ADS`) | Their real length varies, so the schedule uses an average and `live()` corrects small drift. |
| Pausing covers the video with a Bramble card | YouTube shows its own "More videos" panel when paused. |
| Picking a show plays a random episode of it | It should feel like a channel, not an episode menu. |
| Tailscale serves the folder, not nginx or Caddy | The files are static and only the private network needs them. It also provides HTTPS. |
| Not Cloudflare Workers | Everyone who uses the site is on the private network, and files there are limited to 25 MB, which rules out disc rips. |
| Not Vercel | It would be another public host, with no advantage here. |
| The language button is a menu tile | A toggle switch was tried first and looked AI-made. |

## Finding your way around `index.html`

It is about 1,450 lines: SVG symbols, then CSS, HTML and JavaScript. Sections are marked, so list them with:

```
grep -n '/\* ----' index.html
```

- Icons for shows and games are `i-...` symbols, button icons `u-...`, menu icons `n-...`.
- Later CSS overrides earlier CSS in several places, mostly for phones. Search for every rule on a selector before changing one.
- `PHONE` is true for small touch screens, and drops extras such as falling snow.
- `body[data-time]` is `day`, `dusk` or `night`. `body.xmas` is on all December.
- The playroom has five games in `GAMES`: dress up, colouring, matching, garden, music. Stickers for playing are in `TOYS`, and a show's sticker comes after watching it for 3 minutes.
- Space pauses. Keys 1 to 8 play the mushrooms.

## Traps already hit

**Player**
- Error 150 means "embedding is off" *or* "you are rate limited". Many working videos were nearly thrown out because of this.
- Pausing and buffering fire the same kinds of events as a click on the video. `onStateChange` waits 250 ms before deciding a person paused it.
- Browsers can block sound without firing `onAutoplayBlocked`. `toYt()` also has a 6 second check that retries muted.
- When a picked show's video failed, `broken()` used to play the next *scheduled* show, so Mister Rogers turned into Sid the Science Kid. `another()` fixed it.
- YouTube remembers captions. Going back to English has to turn them off, or Spanish captions stick.
- Changing language rebuilds the player at the same spot, because caption language is set when a player is made.

**Data**
- Guessed lengths look harmless and aren't. LeapFrog songs saved as 2:00 were really 0:47 to 1:33, which shifted the schedule.
- Many Rolie Polie Olie uploads start over after the credits, so they use `start: 0` with `seconds: 1442`.
- A video's title can name one show while a playlist holds several. Check the title and channel of each video, not the playlist's name.

**Finder**
- `cuePlaylist` on an existing player returns the previous playlist. This returned the wrong shows until each lookup got a new player.
- `cueVideoById` gives no title when embedding is blocked. That is how blocked videos are spotted.

**Page**
- Two controls side by side can cover each other's tap area. Check with `document.elementFromPoint` at phone widths.
- iPhones can't make a page full screen, so Big TV uses a CSS version (`fill()`).
- Phones stop everything when locked. `back()` rejoins the schedule after a minute away.

## What was found for each show

- **Treehouse Direct** is run by Nelvana and has full seasons: Little Bear, Franklin, Max & Ruby, The Berenstain Bears, The Backyardigans, and several removed shows. It also has Babar, Rupert, George Shrinks and Seven Little Monsters, which were never added. One source says the first season of Seven Little Monsters is blocked in the US.
- **PBS KIDS** blocks embedding on many older videos, such as its Peep episodes. The Peep channel's own copies work.
- **Four Mister Rogers videos** refused to embed and were taken out.
- **Oobi** left Paramount+ in the US in December 2024 and never had its own DVD. The copies on YouTube and the Internet Archive are fan uploads.
- **Doc McStuffins** has seven DVDs, a clean source for full episodes.
- **Bear in the Big Blue House** has over a dozen DVDs, mostly three episodes each.
- **Bob the Builder** has official videos, but only of the 2015 remake, so it was left out. The classic series is only on fan channels.
- **Small lists:** Arthur 3, The Muppets 3, Fraggle Rock 4, LeapFrog 4. Official sources had no more when last checked.
- **Two LeapFrog videos** (`_TynRmHMhCA`, `WD5TVriftSc`) belong to YouTube Movies. They fail with error 5 in some test browsers but play for viewers.

## Where the commercials came from

Commercials should look like ones Sprout viewers saw around 2007 to 2012. Go by when the ad was made, not when it was uploaded.

- **Crayola** and **Mattel** have some from 2008 to 2012 among thousands of newer videos. Crayola's 2008 ones are short "Creative Workshop" spots, and Mattel's are all Hot Wheels.
- **Snackeez** (`@snackeez5690`) has only 2015 and later, **Hasbro Brands** (`@hasbrobrandsofficial`) only 2015 to 2017, and **Moose Top TV Commercials** only 2017 and later. Nothing was used from them.

## Not proven yet

- The whole finder page on the live server was never watched end to end by whoever wrote it. The full check has been used for real and worked.
- Real phones: layouts were checked in emulated screens, plus tester screenshots.
- Episodes that use `file` (your own MP4s) work in the code but no real disc rip has been tried.
- Spanish captions depend on an undocumented YouTube option.

## Testing without YouTube

Stand in for YouTube's script so tests are quick, repeatable and can't trigger the rate limit. This needs Python with Playwright. Run it from the project folder:

```python
import functools, http.server, threading
from playwright.sync_api import sync_playwright

MOCK = """window.YT = {PlayerState: {ENDED: 0, PLAYING: 1, PAUSED: 2}, Player: function (id, o) {
  let st = -1, v = {}; window.set = s => { st = s; o.events.onStateChange({data: s}); };
  Object.assign(this, {loadVideoById: x => { v = x; window.last = x.videoId; setTimeout(() => set(1), 10); }, cueVideoById: x => v = x,
    playVideo: () => set(1), pauseVideo: () => set(2), stopVideo: () => st = 5, getPlayerState: () => st, getCurrentTime: () => 100, getDuration: () => 1500,
    mute() {}, unMute() {}, setVolume() {}, getOption: () => [], setOption() {}, destroy() {}});
  setTimeout(() => o.events.onReady({}), 10); }}; onYouTubeIframeAPIReady();"""

handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory='.')
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), handler)
threading.Thread(target=server.serve_forever, daemon=True).start()
with sync_playwright() as p:
    page = p.chromium.launch().new_context(timezone_id='America/New_York', viewport={'width': 1100, 'height': 900}).new_page()
    errors = []; page.on('pageerror', lambda e: errors.append(str(e)))
    page.route('**/iframe_api', lambda r: r.fulfill(body=MOCK, content_type='text/javascript'))
    page.route('**/fonts.g*/**', lambda r: r.abort())
    page.clock.install(time='2026-07-01T15:20:00Z')       # any moment you like
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html'); page.wait_for_function('eps.length')
    page.click('#quiet')                                  # skip the loading game
    page.click('#on'); page.clock.run_for(12000)          # through the bumper
    assert page.evaluate('mode') == 'show', page.evaluate('mode')
    page.click('#play'); page.clock.run_for(500)
    assert page.evaluate('mode') == 'break'
    # two weeks of schedule: every show should come up
    missing = page.evaluate("""() => { const on = new Set; for (let t = Date.now(), end = t + 14 * 864e5; t < end;) {
      const o = onAt(new Date(t)); on.add(o.ep.show); t = Math.min(+o.startAt + len(o.ep) * 1000, +o.end) + 1; }
      return [...new Set(eps.map(e => e.show))].filter(s => !on.has(s)); }""")
    assert not missing, missing
    for w in (320, 390, 760, 1100, 1440):
        page.set_viewport_size({'width': w, 'height': 800})
        assert page.evaluate('document.documentElement.scrollWidth') <= w, w
    assert not errors, errors
    print('all good')
```

Top-level names such as `mode`, `cur`, `eps`, `onAt()` and `live()` can be used from `page.evaluate`. Also worth testing after player changes: an error from the player, sound being blocked, a video ending, and picking a show many times.

## Ideas not done

- Oobi, Blue's Clues with Steve and other gaps, from discs.
- Babar, Rupert or George Shrinks, if testers want more.
- A saved test file in the repo, based on the script above.
- A final name. "Thicket TV" is a placeholder.
