# Thicket TV notes

Background for anyone working on the code: how it got here, why things are the way they are, what was tried, and what is still unproven. The rules are in `CLAUDE.md`. Read this before changing the player, the schedule, the finder or the show list.

## Where things stand (24 December 2026)

- 686 episodes, 46 shows, about 289 hours. 247 more episodes from 14 shows are in `removed-shows.json`.
- `breaks.json` has 100 commercials and 10 Sprout clips.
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
| PostHog, with click tracking, recordings and a saved number for each browser | The owner chose it for the charts, said click tracking and recordings are fine, and later asked to tell returning browsers apart. Birthdays and notes are hidden from it. |
| Schedule worked out from the clock | Every device shows the same thing with no server. |
| A hash orders the shows each day | It varies daily but still agrees across devices. |
| Commercials count as a fixed 170 seconds (`ADS`) | Their real length varies, so the schedule uses an average and `live()` corrects small drift. |
| Pausing covers the video with a Bramble card | YouTube shows its own "More videos" panel when paused. |
| Picking a show plays a random episode of it | It should feel like a channel, not an episode menu. |
| Tailscale serves the folder, not nginx or Caddy | The files are static and only the private network needs them. It also provides HTTPS. |
| Not Cloudflare Workers | Everyone who uses the site is on the private network, and files there are limited to 25 MB, which rules out disc rips. |
| Not Vercel | It would be another public host, with no advantage here. |
| Pressing a heart moves the show to the front straight away | It shows what the heart is for. The second click of a double click is ignored, because another card may be there by then. |
| Our own passkeys, not Clerk | Clerk's live version needs a domain the owner controls, and the site is on a private Tailscale address. |
| Logins live in `feedback.py`'s service | One service to run on the server instead of two. |
| The login button is first in the strip of shows | The menu has no room for a seventh tile on phones. |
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

## Adding a username and password later

`accounts.py` keeps who someone is (`users`) apart from how they prove it (`passkeys`), and everything after logging in only looks at `sessions`. To add passwords:

1. Add a table `passwords (user, salt, hash)` next to `passkeys`, using `hashlib.scrypt` from Python's standard library.
2. In `answer()`, let `join` and `login` accept a `password` instead of a passkey. Both only have to end up with `user`. The session, cookie and saving stay as they are.
3. Limit wrong guesses for each name. Passkeys can't be guessed, so nothing does that yet.
4. On the page, add a password field to `#lform` and send it from `passkey()`'s place. `arrived()` handles the answer either way.

## Traps already hit

**Player**
- Error 150 means "embedding is off" *or* "you are rate limited". Many working videos were nearly thrown out because of this.
- Pausing and buffering fire the same kinds of events as a click on the video. `onStateChange` waits 250 ms before deciding a person paused it.
- Browsers can block sound without firing `onAutoplayBlocked`. `toYt()` also has a 6 second check that retries muted.
- When a picked show's video failed, `broken()` used to play the next *scheduled* show, so Mister Rogers turned into Sid the Science Kid. `another()` fixed it.
- The show after a station break is chosen once, when the break starts. It used to be chosen again after the ads, so the TV could say "Next: Caillou" and play Kipper, mostly after "Skip ads" or near the end of a block.
- YouTube remembers captions. Going back to English has to turn them off, or Spanish captions stick.
- Changing language rebuilds the player at the same spot, because caption language is set when a player is made.

**Data**
- Guessed lengths look harmless and aren't. LeapFrog songs saved as 2:00 were really 0:47 to 1:33, which shifted the schedule.
- Many Rolie Polie Olie uploads start over after the credits, so they use `start: 0` with `seconds: 1442`.
- A video's title can name one show while a playlist holds several. Check the title and channel of each video, not the playlist's name.

**Finder**
- `cuePlaylist` on an existing player returns the previous playlist. This returned the wrong shows until each lookup got a new player.
- Only "removed" and "embedding is off" take an episode out of the full check's download. A slow answer, error 5 or a country block is listed and left in, because the video may be fine.
- `cueVideoById` gives no title when embedding is blocked. That is how blocked videos are spotted.

**Page**
- Browsers may keep using an old `episodes.json` for days, even after a reload, so the page loads it with `cache: 'no-cache'`.
- The page can stay open for weeks. Anything that depends on the date belongs in `season()`, or is worked out when it is shown.
- Two controls side by side can cover each other's tap area. Check with `document.elementFromPoint` at phone widths.
- iPhones can't make a page full screen, so Big TV uses a CSS version (`fill()`).
- Phones stop everything when locked. `back()` rejoins the schedule after a minute away.

## What was found for each show

- **Treehouse Direct** is run by Nelvana and has full seasons: Little Bear, Franklin, Max & Ruby, The Berenstain Bears, The Backyardigans, and several removed shows. It also has Babar, Rupert and George Shrinks, which the owner turned down, and Seven Little Monsters, which was never added. One source says the first season of Seven Little Monsters is blocked in the US.
- **PBS KIDS** blocks embedding on many older videos, such as its Peep episodes. The Peep channel's own copies work.
- **Four Mister Rogers videos** refused to embed and were taken out.
- **Oobi** left Paramount+ in the US in December 2024 and never had its own DVD. The copies on YouTube and the Internet Archive are fan uploads.
- **Doc McStuffins** has seven DVDs, a clean source for full episodes.
- **Bear in the Big Blue House** has over a dozen DVDs, mostly three episodes each.
- **Bob the Builder** has official videos, but only of the 2015 remake, so it was left out. The classic series is only on fan channels.
- **Small lists:** Bear in the Big Blue House 2, LeapFrog 4, The Muppets 6. Official sources had no more full episodes when last checked.
- **Arthur** has its own official channel (`@arthur`) with over 100 full episodes, but they are blocked in the US. PBS KIDS allows embedding on only some of its Arthur episodes.
- **Liberty's Kids:** WildBrain's `@libertyskids` has all 40 episodes, each uploaded many times. The January 2016 set is used: all 40, one length, no words added to the picture.
- **WordWorld:** 8 full episodes from PBS KIDS and 2 more from its own free channel, `@wordworld`. PBS KIDS' single stories are blocked in the US. A second channel titled "WordWorld" with 36 episodes looks like a paid store listing, like the "Martha Speaks" one, where the one episode opened says "This video requires payment to watch".
- **pbskids.org** can't be used: PBS retired its stations' PBS KIDS player in January 2024 and tells them to link to the site instead.
- **Phineas and Ferb:** Disney Channel Animation has all 26 season 1 episodes, Star Wars and Mission Marvel free. Its long season 1 and summer compilations repeat those. Seasons 2 to 4 are on a channel named "Phineas and Ferb", but the one checked says "This video requires payment to watch", even though YouTube's API calls it embeddable. The newer season 5 uploads have a Disney+ ad in the corner, so the Halloween one (`dI_15M9ZCYE`) was left out.
- **Wonder Pets** (2006) has no free official episodes in the US. The three checked on the US channel, one per season, need payment, even though YouTube's API calls them embeddable, and two other channels only play in Canada. Apple TV's channel has only trailers and a singalong for the reboot, In the City. Checked December 2026.
- **Two LeapFrog videos** (`_TynRmHMhCA`, `WD5TVriftSc`) belong to YouTube Movies. They fail with error 5 in some test browsers but play for viewers.

## Where the commercials came from

Commercials should look like ones Sprout viewers saw around 2007 to 2012. Go by when the ad was made, not when it was uploaded.

- **Crayola** and **Mattel** have some from 2008 to 2012 among thousands of newer videos. Crayola's 2008 ones are short "Creative Workshop" spots, and Mattel's are all Hot Wheels.
- **Snackeez** (`@snackeez5690`) has only 2015 and later, **Hasbro Brands** (`@hasbrobrandsofficial`) only 2015 to 2017, and **Moose Top TV Commercials** only 2017 and later. Nothing was used from them.
- **Toys and games:** MattelShop (Mattel's old shop channel), LEGOClubTV, WowWee, VTechToys, Radio Flyer, Melissa & Doug, Play-Doh Compound (the official one) and spindirect. "As seen on TV" ones are from OntelProducts, Hutton Miller and Infomercials, Inc., who sold or made them.
- **Not toys:** Capri Sun, Pull-Ups, Kings Island, Knott's Berry Farm, The Children's Museum of Indianapolis, Starfall, Scholastic, letsmove (public service spots, some with PBS and Sesame Street characters) and Universal Kids (DreamWorks films).
- **Looked at but not used:** Moose Toys has about 80 from 2008 to 2012, but it is an Australian company. Smokey Bear's and Tootsie Roll's older ones were made long before Sprout.

## Not proven yet

- The whole finder page on the live server was never watched end to end by whoever wrote it. The full check has been used for real and worked.
- Real phones: layouts were checked in emulated screens, plus tester screenshots.
- Episodes that use `file` (your own MP4s) work in the code but no real disc rip has been tried.
- Spanish captions depend on an undocumented YouTube option.
- Passkeys were tested with Chromium's pretend device, not on a real iPhone, iPad, Mac or Windows computer, and `/account` was never tried through Tailscale.

## Testing without YouTube

`test.js` stands in for YouTube's script, so it is quick, repeatable and can't trigger the rate limit. It needs Node with Playwright, and Python with `cryptography` for logging in, but no web server. Run it from the project folder:

```
npm install --no-save playwright && npx playwright install chromium   # first time only
node test.js
```

It turns the TV on, pauses and plays, presses Live, walks two weeks of schedule to see that every show comes up, checks that favorites reorder the show lists but not the schedule, checks for sideways overflow at the five screen widths, moves the clock into other months, checks what PostHog would be given and what is hidden from it, logs in on two browsers with Chromium's pretend passkey device and the real `accounts.py`, runs the finder's full check on made-up videos, and fails on any page error. Two traps it works around:

- The page clips anything too wide, so `scrollWidth` looks fine even when something sticks out. The test turns the clipping off before measuring.
- Playwright's fake clock swallows errors thrown inside timers, so the test reports those itself.

Top-level names such as `mode`, `cur`, `eps`, `onAt()` and `live()` can be used from `page.evaluate`. Also worth testing after player changes: an error from the player, sound being blocked, a video ending, and picking a show many times.

## Ideas not done

- Oobi, Blue's Clues with Steve and other gaps, from discs.
