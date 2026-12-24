# Thicket TV

A homemade TV channel website that recreates the feel of PBS Kids Sprout around 2007 for a nostalgic adult. One central TV plays episodes from many shows on a schedule, with bumpers and era commercials between them. The host is Bramble, a hedgehog. "Thicket TV" is a placeholder name.

People use this every day on computers, iPads and phones. This folder is the live site: saving a file here changes what they see on their next refresh.

## Rules that matter most

1. It must feel like an old kids' network site, not a modern app and not YouTube.
2. Only use videos from official channels or rights holders. No fan uploads, and no downloading or restreaming.
3. Never test many YouTube videos quickly (see "Testing videos").
4. Never remove a show for good. Move it to `removed-shows.json`.
5. Ask before deploying, changing hosting, or making the site public.

## Files

| File | What it is |
|---|---|
| `index.html` | The whole site: CSS, JavaScript and SVG art inline. No build step, no framework, no dependencies. |
| `episodes.json` | Every episode on the channel, one per line |
| `breaks.json` | Commercials (`"kind": "ad"`) and Sprout clips (`"kind": "sprout"`) |
| `removed-shows.json` | Shows taken off after feedback. The site never loads it. |
| `check.html` | Plays every video and lists the broken ones. Read the warning below first. |
| `CLAUDE.md` | This file. The web server serves it too, so keep personal details and secrets out. |

External requests: the YouTube IFrame API and one Google Font (Grandstander).

## Running it

It needs a web server, because it loads JSON with `fetch` and YouTube embeds don't work from `file://`:

```
cd "Thicket TV" && python3 -m http.server 8000
```

Then open `http://localhost:8000`. The live server may use another port, so don't stop or replace it without asking.

If YouTube's script can't load, the site switches to demo mode and shows "Preview" cards instead of videos. That is expected in sandboxed previews and is not a bug.

## Episodes

```json
{"id": "d0zt3IEC2SQ", "show": "Bear in the Big Blue House", "title": "Home Is Where the Bear Is", "block": "sunny", "ratio": "4:3", "seconds": 1495}
```

| Field | Needed | Meaning |
|---|---|---|
| `id` | yes, unless `parts` or `file` | YouTube video ID |
| `show` | yes | Must match a key in `ICONS` exactly, or it won't appear under Shows |
| `title` | yes | Plain title. Remove emojis, "FULL EPISODE" and channel names. |
| `block` | yes | Part of the day (see "Schedule") |
| `seconds` | yes | Real length. The schedule depends on it. |
| `start` | no | Start this many seconds in, and stop after `seconds`. Used to split long compilations. |
| `month` | no | 1 to 12. Only loaded in that month (12 for Christmas). |
| `parts` | no | Several short videos played as one episode: a list of `{id, title, seconds}`. The episode's `seconds` is their total. |
| `parts[].day` | no | 0 (Sunday) to 6. That part only plays on that weekday. Count only one of the seven in the total. |
| `file` | no | Path to your own video, such as `videos/name.mp4`, instead of a YouTube `id` |
| `ratio` | no | Not used by the page |

- `start: 0` is not the same as leaving `start` out. With it, the video is cut at `seconds`. Use it for uploads with junk at the end.
- Shows that already air can have their episodes in more than one block.
- Order within the file sets the order a show's episodes rotate in.

### Add a show

1. Find an official source, and check the uploader's name, not just the title.
2. Check that it embeds, that `seconds` is right, and that there is no ad or logo burned into the picture. Look at a few frames.
3. Add the episodes to `episodes.json`.
4. In `index.html`, add the show to `ICONS` and add a matching `<symbol id="i-name" viewBox="0 0 48 48"><g class="ic">...</g></symbol>`.
5. If it is in the `SOON` list ("Coming soon to Thicket"), take it out.
6. Run the checks below.

Icons are simple objects, not characters from the show: thick brown outline, flat bright fills, one white shine line (`class="s"`). Match the existing ones.

### Remove or restore a show

- **Remove:** move its lines from `episodes.json` to `removed-shows.json`. Leave its `ICONS` entry and symbol, because shows with no episodes are hidden.
- **Restore:** move the lines back. Nothing else is needed.
- Both files are plain JSON arrays: a comma after every line except the last.

### Check the data

Run this after every edit:

```
python3 - <<'EOF'
import json, re
html = open('index.html').read()
icons = re.search(r'const ICONS = \{(.*?)\};', html, re.S).group(1)
blocks = {'wake-up', 'sunny', 'make-and-build', 'explorers', 'big-kid', 'good-night'}
eps, old = json.load(open('episodes.json')), json.load(open('removed-shows.json'))
json.load(open('breaks.json'))
for e in eps + old:
    n = f"{e.get('show')} - {e.get('title')}"
    assert e['block'] in blocks, n
    assert e['seconds'] > 100, n
    assert e.get('id') or e.get('file') or e.get('parts'), n
    assert e['show'] in icons.replace("\\'", "'"), 'no icon: ' + n
both = {e['show'] for e in eps} & {e['show'] for e in old}
assert not both, f'on the site and removed: {both}'
print(len(eps), 'episodes,', len({e['show'] for e in eps}), 'shows,', round(sum(e['seconds'] for e in eps) / 3600), 'hours')
EOF
```

## Testing videos

**YouTube blocks this network if you test too fast.** It has happened twice. About 75 videos in four minutes was enough, and videos were then refused for up to ten minutes for anyone on the same connection.

- Leave at least 7 seconds between videos, and use one player.
- Stop after a few failures in a row, then try a video known to work.
- **A rate limit looks exactly like a real block: both give error 150.** Never delete videos because of errors during a fast run.
- Real error 150 or 101: the owner turned off embedding. Error 100: removed or private.
- Error 5 usually means that browser can't play a protected video. It may still work for viewers.

**Don't run `check.html` on the full list as it is.** It plays videos back to back, so it will hit the limit and then report good videos as broken. Add a pause between videos first, or test a short list. Its output also drops episodes that use `file`, so don't paste it over `episodes.json` without comparing.

## Schedule

Set in `BLOCKS`. Times are the viewer's local time.

| Block | Hours | On screen |
|---|---|---|
| `wake-up` | 6 am to 9 am | Rise and Wiggle |
| `sunny` | 9 am to 12 pm | Sunny Side Porch |
| `make-and-build` | 12 pm to 3 pm | Make and Build |
| `explorers` | 3 pm to 5 pm | Creature Trail |
| `big-kid` | 5 pm to 6 pm | Treehouse Club |
| `good-night` | 6 pm to 3 am | Lantern Time |
| `overnight` | 3 am to 6 am | Night Owl Reruns. Picks from everything, so never use it as an episode's `block`. |

- Nothing is stored on a server. `onAt(date)` works out what is on from the clock and the episode list, so devices in the same time zone agree.
- `lineup()` takes turns between shows and reorders them each day. Don't replace its hash with `Math.random()`, or devices will disagree.
- Shows in a block take turns equally, so a show with two episodes repeats them often.
- `HOSTED` brings back Sprout Mornings every 2 shows in the morning and The Good Night Show every 3 at night.
- Changing any length shifts the rest of that block for the day.

## How the TV works

`mode` is the current state:

| `mode` | On screen |
|---|---|
| `off` | "Turn it on!" sign |
| `bumper` | "Coming up next" card (`BREAK`, 9 seconds) |
| `show` | The episode |
| `ads` | Station break: ident, 3 ads, ident, 1 Sprout clip |
| `break` | Paused, with Bramble covering the video |

| Function | Job |
|---|---|
| `live()` | Join whatever is on now |
| `air()` | Bumper, then the show |
| `roll()` / `show()` | Start the episode / load a YouTube video |
| `commercials()` / `clip()` | Run a station break |
| `ended()` | Break, then back to the schedule |
| `broken()` / `another()` | Skip a video that won't play |
| `pause()` / `resume()` | Pause and play |
| `back()` | Catch up after a phone was locked |
| `paint()` / `build()` | Refresh the schedule / build the show lists |

Keep these behaviours. Each one was asked for or fixes a real bug:

- Autoplay works. If the browser blocks sound, the video starts muted and the next click or key turns sound on.
- Thicket does the pausing, not YouTube. The paused card hides YouTube's own pause screen.
- No arrow-key skipping and no hold for 2x speed (`controls: 0`, `disablekb: 1`).
- Picking a show stays on that show, even if a video fails. It must not jump to another show.
- The TV follows the schedule without a refresh.
- Nothing is drawn on top of a playing video. Bumpers and games appear between videos.

## Look and feel

The look mixes Sprout's 2007 and 2012 sites, leaning toward 2007.

- **Do:** glossy buttons, chunky outlines, bright colours, slightly tilted cards, wood and leaves, lots to click.
- **Don't:** flat minimal cards, gradient hero sections, generic toggles or pills, or anything that looks like a template or AI-made.
- **Bramble:** a simple hedgehog, not overly cute. Flips only when clicked and otherwise doesn't turn. The Santa hat must not be cut off.
- **Mushrooms** have no faces.
- **Background:** one tall picture that scrolls with the page, not a fixed one.
- **Phones** get the same design, not a simplified one.
- The page changes with day, dusk and night, and has a Christmas theme.
- Keep it light on phone battery. Constant animations are turned off on touch screens, and `prefers-reduced-motion` is respected.

## English and Spanish

The page is written in English, and `speak()` swaps the text. Episodes don't change, only the site and captions.

- **New fixed text:** add it to `ES`.
- **New text with a name or number in it:** add a pattern to `SAY_ES`.
- Show and episode titles stay in English.
- Spanish captions use a YouTube option that isn't documented (`setOption('captions', 'track', ...)`). If it breaks, captions fall back to English.

## Saved data

Stickers, birthdays, language, volume and game progress are in `localStorage` under keys starting with `thicket-`. They belong to one browser at one address, so changing the site's address or port resets them for everyone. Don't rename the keys.

## Before you finish a change

1. Run the data check above.
2. Load the page and check the console for errors.
3. Turn the TV on, pause, play, and pick a show from the list.
4. Check widths of 320, 390, 760, 1100 and 1440: nothing overflows and no labels overlap.
5. Check both languages. Spanish text is longer.
6. If the schedule code changed, check all six blocks and a night after midnight.

## Hosting

It currently runs on a local web server on a Mac. The plan under discussion is an always-on server reachable only over Tailscale, using `tailscale serve` (never `funnel`, which makes it public). Nothing has been moved yet.

Disc rips must never go on a public host.

## Shows people asked for

- **Wanted, with no official full episodes found:** Oobi, Blue's Clues with Steve (the original, not the newer series), Noodle and Doodle, Kratts' Creatures, Bill Nye, Fetch! with Ruff Ruffman, Rugrats.
- **Doc McStuffins:** Disney's two full episodes have a Disney+ ad burned into the corner, so the site uses compilations and clips instead.
- **Bear in the Big Blue House:** only two official full episodes found.
- **LeapFrog:** wanted as TV shows, not the movies.
- **Discs:** these may fill the gaps. Put the MP4s in `videos/` and use `file`. Oobi clips are bonus features on some 2003 and 2004 Nick Jr. DVDs.
- **Removed after feedback (24 Dec 2026):** the 14 shows in `removed-shows.json`. Don't add them back unless asked.
