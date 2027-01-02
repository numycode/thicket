# Thicket TV notes

Background for anyone working on the code: how it got here, why things are the way they are, what was tried, and what is still unproven. The rules are in `CLAUDE.md`. Read this before changing the player, the schedule, the finder or the show list.

## Where things stand (2 January 2027)

- 1,493 episodes, 57 shows, about 588 hours. 247 more episodes from 14 shows are in `removed-shows.json`.
- `breaks.json` has about 100 commercials and 9 Sprout clips.
- The finder's full check, run with a real API key, found no dead videos. It found 12 wrong lengths, which are fixed.
- The site runs on an always-on server on a private network, and the owner confirmed it works. Before that it ran on a local web server on a Mac.
- Several people test it on computers, an iPad and phones. Feedback comes as short messages and marked-up screenshots.
- PostHog has been counting since 25 December. Visits, watch time, votes and problems have arrived from the live site.

## How it got here

1. Planned as a Noggin or PBS Kids style site, then narrowed to a recreation of Sprout.
2. The first player looked like YouTube in a box. It was rebuilt so YouTube only supplies the picture, and Thicket does everything around it.
3. Added on request: autoplay, station breaks with era commercials, the Sprout morning and night shows, the Christmas theme, phone layout, playroom games, Spanish.
4. The show list grew to 59 shows, then testers cut 14 and asked for Bear in the Big Blue House.
5. `check.html` became the episode finder, and the project moved to git.
6. The site moved from the Mac to the server, which gets updates with `git pull`.
7. "Write to Bramble" was added for notes from viewers, then PostHog, then thumbs up and down for shows.

`index.html` used to be produced by one-off scripts. Those are gone. It is the source now, so edit it directly.

## Why it works this way

| Decision | Reason |
|---|---|
| YouTube embeds instead of downloaded files | Streaming tools like yt-dlp were considered and turned down. Embeds from official channels need no storage and don't copy anything. |
| The TV shrinks for older, squarer shows | Black bars beside the picture looked wrong to the owner. The shape is looked up as each video starts, so episodes need no extra field. |
| No backend, no build | A few static files run anywhere, and there is nothing to maintain. |
| One exception: `feedback.py` | Notes from viewers have to be saved somewhere. The owner chose their own server over Web3Forms and Formspree, which would store viewers' notes with an outside company. |
| PostHog, with click tracking, recordings and a saved number for each browser | The owner chose it for the charts, said click tracking and recordings are fine, and later asked to tell returning browsers apart. Birthdays and notes are hidden from it. |
| PostHog's number is in `localStorage`, not a cookie | Safari deletes both after 7 days without a tap or click on the site, so a cookie wouldn't last longer. |
| The About section talks about tracking in one short line | The owner asked for it to be short and in Bramble's words. The people who use the site have agreed to the counting. |
| Thumbs vote for the show, not the episode, and don't change the schedule | The owner wants to collect votes first, then decide what they should do. |
| Two PostHog scouts were written for Thicket, Broken videos and Show ratings | The ready-made ones look for changes in large audiences, and none covered `problem` or `vote`. Broken videos looks for the same failure in two browsers or on two days, because percentages mean nothing with a few viewers. |
| The thumbs sit small under the show's title | In their own row on phones they looked as heavy as the main controls. |
| Schedule worked out from the clock | Every device shows the same thing with no server. |
| A hash orders the shows each day | It varies daily but still agrees across devices. |
| Commercials count as a fixed 170 seconds (`ADS`) | Their real length varies, so the schedule uses an average and `live()` corrects small drift. |
| Pausing covers the video with a Bramble card | YouTube shows its own "More videos" panel when paused. |
| A picked show starts after 5 seconds, not 9 | "Start now" was the most pressed button in PostHog's first days. |
| Big TV always shows its buttons and frame | Hiding them after 4 seconds, so the picture could fill the screen, was built and turned down before it went live. The owner wants them there at all times. |
| Picking a show plays a random episode of it | It should feel like a channel, not an episode menu. |
| Tailscale serves the folder, not nginx or Caddy | The files are static and only the private network needs them. It also provides HTTPS. |
| Not Cloudflare Workers | Everyone who uses the site is on the private network, and files there are limited to 25 MB, which rules out disc rips. |
| Not Vercel | It would be another public host, with no advantage here. |
| Pressing a heart moves the show to the front straight away | It shows what the heart is for. The second click of a double click is ignored, because another card may be there by then. |
| `cryptography` comes from `pip`, not `apt` | Debian 13 has version 43 and Ubuntu 26.04 has 46. Checking post-quantum passkeys needs 48. |
| Our own passkeys, not Clerk | Clerk's live version needs a domain the owner controls, and the site is on a private Tailscale address. |
| The notes have their own page, `inbox.html` | The owner was reading raw JSON on the server and wanted to mark notes done. A separate page keeps the notes out of the main page, where PostHog records. |
| Done marks are kept apart from the notes | `feedback.jsonl` never has to be rewritten, so marking can't damage it. Two identical notes from the same minute share a mark. |
| Logins live in `feedback.py`'s service | One service to run on the server instead of two. |
| The login button is first in the strip of shows | It was the only place for it on phones, until the menu there got a Login tile too (26 December 2026). |
| About isn't in the menu on phones | Login and Write to Bramble were asked for there, and eight tiles don't fit on a small phone. |
| The login looks like membership cards on a wooden board | The owner asked for what it would have looked like in 2007. Kids' sites then had member cards with your character's picture, your name and things you collected. |
| A die picks a name | 2007 sites had name makers, and a made-up name is also a private one. |
| The language button is a menu tile | A toggle switch was tried first and looked AI-made. |
| Wrapped is worked out by a command, not when someone opens it | The key that can read everyone's events never stays on the server, a slow or blocked PostHog can't break it, and the numbers survive PostHog deleting old events. |
| Wrapped needs a login | A login is the only thing that proves whose numbers they are. Safari also forgets a browser that isn't logged in after a week. |
| Wrapped waits behind a PostHog feature flag | The owner asked for a flag (26 December 2026), so it can be merged a year early and tried by one login first. PostHog hands over the previous flags again when it can't get new ones, so the page skips those and remembers which login an answer was for. |
| Christmas waits behind a PostHog feature flag, not the calendar | It used to fill all of December, and on the 28th a viewer said there were too many Christmas episodes. The owner asked for a flag for the whole theme (28 December 2026). |
| Wrapped has no page about everyone together | With a few viewers, a total would give away what the others watched. |
| The quiz comes after a show, not during it | A viewer asked for either (26 December 2026). Nothing may be drawn on a playing video, and stopping the show for questions would feel less like TV. |
| "Skip ads" offers a missed quiz again | A viewer wrote that skipping the ads loses the quiz (2 January 2027). The offer comes before the ads and is easy to miss in 12 seconds. Someone who said no or started the quiz isn't asked again. Both times that viewer had skipped ads, the episode had no quiz at all (My Little Pony's Boast Busters and The Magic School Bus's Season 1, episode 3), so more quizzes matter more than this. |
| Only some episodes have a quiz | Every question has to match its episode, and nobody can watch them all. Only episodes with a written summary or a readable transcript were used. 269 more were written on 2 January 2027, because the owner asked for a ton more, mostly for the most watched shows: 405 of 1,493 episodes have one now. |
| Each quiz brings its own Spanish (`quizES`) | The words of all quizzes used to go into `ES` together, so "Yellow" or "Grandma" needed the same Spanish in every show. With hundreds of quizzes that forced odd wording. |
| Each quiz has five questions | They had three until a viewer asked for 5 to 10 (28 December 2026). Five is quick, and many episodes don't have ten good questions in their sources. |
| Handy Manny's quiz is about Spanish words | A viewer asked for the important ones from the episode (26 December 2026), and teaching them is what the show is for. |
| The sleep timer steps through 5, 10, 15, 30, 45, 60 and 90 minutes, then off | It started at 30, and a viewer asked for shorter times. |
| The TV switches on from a dark screen | The white line used to open over a card that was already fading in, so the picture showed above and below it. The owner sent a recording of that (27 December 2026). |

## Finding your way around `index.html`

It is about 1,500 lines: SVG symbols, then CSS, HTML and JavaScript. Sections are marked, so list them with:

```
grep -n '/\* ----' index.html
```

- Icons for shows and games are `i-...` symbols, button icons `u-...`, menu icons `n-...`.
- A round `svg` cuts its icon to a circle that fits inside its padding, so the corners of wide icons went missing until 26 December 2026. The rule above `.shut` turns that off with `overflow:visible`. Add any new round icon spot to it; `test.js` names the ones that were missed. Every `i-` icon was measured and fits inside the circles.
- Later CSS overrides earlier CSS in several places, mostly for phones. Search for every rule on a selector before changing one.
- When a rule changes `#frame`'s sides or width, set `--wood` or `--w` with it. The shrinking is worked out from them.
- A 16:9 Sid the Science Kid episode showed a black bar on the left only, on an iPhone in Big TV (26 December 2026). The video has no bars. YouTube's page had its picture 47 pixels too far right, which seems to have cut off its right side. On iPhones that page works out the picture's place from its own size, but only when the size changes, and it got offsets like that while the TV slid from one shape to another. So the TV now changes in one step, and `settle()` changes the size once more. With YouTube's real player and a pretend iPhone, that put a picture moved by 47 pixels back in place, and a `resize` event without a new size didn't. What made it stick on the real iPhone wasn't seen, and the fix wasn't tried on one.
- `PHONE` is true for small touch screens, and drops extras such as falling snow.
- `body[data-time]` is `day`, `dusk` or `night`. `body.xmas` is on all December.
- The playroom has five games in `GAMES`: dress up, colouring, matching, garden, music. Stickers for playing are in `TOYS`, and a show's sticker comes after watching it for 3 minutes.
- Garden: a seed can be watered right away, and after that every drink needs 3 minutes (`DRINK`). A sprout used to skip the wait, and the owner asked for one (26 December 2026).
- A watered plant once vanished until it was clicked again (26 December 2026). It was never reproduced. The plant grew from size zero on each drink, and a browser that stops there would show nothing until the next click redraws it, so the plant now only squashes and never starts from nothing. A double click could also bloom a flower and pick it at once, so a new bloom can't be picked for a second.
- Space pauses. Keys 1 to 8 play the mushrooms.
- The thumbs are `#votes`, and show only while an episode is on or paused. The owl explains them on the loading screen (`#tip`).

## How safe logging in is

An audit on 25 December 2026 attacked it and found these, all fixed since. `test_accounts.py` repeats the ones on the server.

- **Another app on the same hostname could pass on a login meant for Thicket**, because a passkey only knows the hostname. Each passkey is now tied to the address with its port.
- **One slow sender blocked everyone.** The service now answers several at once, and `turn` lets one at a time change anything.
- **Another machine on the network could plant its own login cookie.** `__Host-` in the cookie's name stops that. The price is that the cookie goes to everything on that hostname, so the other apps there have to be trusted.
- **Logging out failed if the last change was refused.** Now it always works.
- **PostHog kept the old name after the server ended a login.** The page now resets it, and never records what login requests hold.
- **Smaller ones:** a passkey always needs a face, finger or PIN, can't be used inside another website, and must be a kind the page asked for. Logging in again ends that browser's old login.

Later reviews found ways to lose or misplace progress, all fixed and in `test.js`:

- **A page closed while saving forgot what it was sending.** Changes stay in `thicket-unsent` until the server answers.
- **Two tabs of one login overwrote each other's changes.** Each now rereads what the other stored. A heart pressed within a few hundredths of a second of another tab's save can still be lost.
- **A save from one tab could land in the login another tab had just opened,** because tabs share the cookie. Saves, logins and logouts now take turns through the browser's lock (`inTurn()`). A login also stops if another tab logged someone in while its passkey prompt was open, or it would get that person's hearts and stickers.
- **A change made while logging out was wiped.** The page can't be used until the server answers, 15 seconds at most. A change made in another tab in that moment is still lost.

**Everything follows a login since 26 December 2026.** The owner asked for "everything", including fireflies and flowers. What decided the design:

- **Counts were merged by taking the larger one,** so 7 fireflies on a phone and 5 on an iPad made 7. Sending each new catch would count twice when an answer gets lost. So each logged-in browser sends its own running total, and the server remembers how much of it is already in. It also tells the browser, because Safari can empty a page's storage and keep its login. Without that, new catches didn't count until they passed the old total.
- **A browser that was already logged in** has fireflies, flowers and more that the login never got. `me.all` is missing there, so they join on the next visit. This was checked by upgrading two logged-in browsers from the old page and server.
- **A new page with an old server** is refused (400) until the service restarts. Changes wait in the browser. A logout in those seconds loses what wasn't sent, so restart right after the pull.
- **Lost for good:** plants when both gardens are full, and a drawing when the login already had that page.
- **Known, rare:** if the server ends a login right after counting a catch and before the browser hears it, that catch counts twice at the next login.

**Birthday cards** go to the server locked, on the owner's condition: post-quantum and encrypted there.

- AES-256 and HKDF-SHA-256 aren't broken by quantum computers. This doesn't make every step post-quantum: Apple syncs the passkeys themselves with P-384.
- Apple Passwords gives the same `prf` result on every device with the passkey, also for passkeys made before Thicket asked for it (Safari 18, iOS 18 and macOS 15 or later). That comes from Apple's documentation and Corbado's tests, not from a try on a real device here. iOS 18.0 to 18.3 gave wrong results when a phone was used to log in on another machine by QR code.
- Anyone who can change the site's code could still have the page send the cards. The lock protects what is stored.
- If the passkey is lost, so are the saved cards.
- **Not every password app gives a key.** The owner's passkey is in Bitwarden, and in December 2026 the page said it couldn't lock cards. That was true: [Corbado's tests](https://www.corbado.com/blog/webauthn-l3-credential-manager-support) got no `prf` from Bitwarden on iOS with Safari or on macOS with Chrome, only on Linux with Firefox, although Bitwarden tells websites it can. So a login can now get a second passkey from another app, such as Apple Passwords, and keep the first. The page lists the login's passkeys as `excludeCredentials`, or an app would replace the one it has. If Bitwarden starts giving keys later, its key still won't open cards that the other passkey locked. The page then asks for the one that locked them, and the cards stay as they are. The first passkey's answer waits up to 9 minutes for the second one, out of reach of other scripts on the page. A hostile script could still take over the passkey prompt itself, here as at every login, and add its own passkey, which would outlast the session. Tried with Chromium's pretend passkeys, not yet with Bitwarden and Apple Passwords on a real device.
- The same message also appeared when the browser couldn't store the key, which isn't the passkey's fault. That now has its own words.
- **"Birthdays aren't syncing" (26 Dec 2026)** came less than an hour after the move to the new address. Two gaps in the page fit it. Nobody has confirmed which one it was, and neither was tried on a real iPhone.
  - A site added to the Home Screen or Dock starts with a copy of Safari's cookies and none of its other storage ([WebKit, Safari 17.2](https://webkit.org/blog/14787/webkit-features-in-safari-17-2/)). So it opens logged in but without the key: everything else followed the login, and cards silently didn't until someone pressed "Use my passkey". Safari's 7-day cleaning can leave the same state. The owl now says so.
  - A page only asked the server for news when it loaded or after 30 minutes away. A card added on one device didn't show on another that was already open. It now asks every minute and whenever someone comes back.
  - A smaller one, found in review: with two tabs open, a new card could stay missing in the second tab until a reload, because `cards` was saved before `birthdays` and other tabs read both when `cards` changes. Now `cards` is saved last. `test.js` opens a second tab, but the bad timing didn't happen there without the fix either.
- **Known and left alone:** a Home Screen icon and Safari also share one login token. Logging out in one ends the login in the other, and catches made in both within the same minute can count once instead of twice, because the server counts per token.
- A removed card's name and date stay in the browser that knew it, unlocked, and in the locked list, so other devices remove it too. Logging out clears them.
- Cards that can't be locked stay in the browser after a logout, and the owl says so. The next login there takes them in.
- **Known and left alone:** if the server refuses the cards because the login is full (50,000 characters, far above normal use), logging out right after removing a card fails until a reload. And if the server itself ends a login, PostHog can count one like too few when that person logs in again there.
- The server can see roughly how long the list is, and when it changed.
- In tests, Chromium's pretend passkeys can't take their secret to a second device, so `test.js` copies it by hand.

CodeQL reports `save()` as storing birthdays in plain text. That is known and was dismissed, but editing that line makes it report it again.

Left as they are, on purpose: anyone on the private network can use up all 1,000 logins in seconds, a login lasts a year, and a lost passkey can't be recovered.

The inbox uses the same login, so two risks accepted then now cover the notes too. PostHog's and YouTube's scripts run on the main page and could ask for the notes while the owner is logged in, and the other apps on that hostname get the login cookie.

**Post-quantum,** as of December 2026:

| Part | State |
|---|---|
| Passkeys | Thicket asks for ML-DSA-65 first. 1Password and Dashlane can make those, though 1Password not on iPhones or in Mac autofill. Apple, Google and Windows Hello can't yet, so their passkeys are still today's kind (ES256). |
| The connection | Post-quantum only when both the server and the viewer's device have Tailscale 1.106 or later. `tailscale status --verbose` shows `hybrid-pq`. |
| The HTTPS certificate and Tailscale's own signatures | Not post-quantum yet, and not in Thicket's hands. |
| The cookie, the questions and the saved copies | Random numbers and SHA-256, which quantum computers don't break. |

A passkey is a signature, so nobody can collect one today and break it later. The old kinds only become a risk once such a computer exists. A login can have a second passkey (see "Birthday cards"), but the page offers it only when the first one can't lock cards, so switching to a new kind still needs a button and a way to remove the old one.

## Moving to a new address

The owner asked for a nicer address on 26 December 2026, and chose a real move over a short link that forwards.

- **Why the passkeys stay with the old name.** A passkey can't change its name, and the key for birthday cards comes from the passkey, so new passkeys would have meant locking everyone's cards again, one person at a time. Browsers have a way around it, [related origins](https://www.w3.org/TR/webauthn-3/#sctn-related-origins): the old name says which other address may use its passkeys. The price is that the old name can never go away. New passkeys use the old name too, because a page can only ask for one name at a time.
- **It works on Apple devices** from iOS 18 and macOS 15. [The device itself fetches the file](https://mysk.blog/2026/08/04/webkit-proxy-icloud-private-relay-ip-leak/), not Apple's servers, so a private address is fine. The owner tried it on 26 December 2026, on the real server and with real devices, and said it was all good.
- **What was tried:** Chromium with its pretend passkeys, two made-up `ts.net` names over HTTPS, and the real `accounts.py`. The old passkey opened its login at the new address, the cards opened, and a new login could be made there. `test.js` can't check the related origins part, because it only has `localhost`.
- Firefox had no related origins in December 2026.
- On the server itself, `curl` to port 443 failed with `tlsv1 alert internal error`, while other devices got the file. Probably another program there also listens on that port and answers the server's own requests. So check from another device.
- **`feedback.py` serves the file, not Tailscale,** because Tailscale would call it plain text (it has no `.json` in its name) and browsers insist on `application/json`.
- Someone who played at both addresses without a login keeps what they had at both: `both()` joins them.
- **Known and left alone:** if someone used the old address without a login and is already logged in at the new one, what that old browser kept stays behind there.
- At the new name, other apps on the server no longer get the login cookie.

## Installing it as an app

The owner asked for a web app with a manifest, for computers and phones, on 26 December 2026.

- **One icon file.** Safari on a Mac wants a [square, full-bleed `maskable` icon of 1024 pixels](https://webkit.org/blog/14787/webkit-features-in-safari-17-2/), and iPhones want one marked `any`, so `icon.png` is listed twice. The usual advice for Chrome is a 192 and a 512 pixel icon, but Chromium installed the site with only this one and made its own small ones from it.
- **The icon is linked in the `<head>` too,** which the owner asked for. With only the manifest, browser tabs showed a plain globe.
- **It is called `manifest.json`, not `.webmanifest`,** because Tailscale picks the type from the ending, and Go, which it is written in, has none for `.webmanifest`. Any JSON type is fine for a manifest.
- **Storage:** Safari [copies cookies into a new app, but nothing else](https://webkit.org/blog/14787/webkit-features-in-safari-17-2/). From iOS 26 every site added to the Home Screen is such an app, so this was already so before the manifest.
- **Known and left alone:** because Safari and a new app share one login on the server, they also share its row in `counted`. If both are open at once, a firefly or a step toward a sticker can go uncounted. That comes from reading the code, not from a test. Logging out and in again in one of them ends that.
- **Passkeys in the app:** they [work in Home Screen apps](https://progressivewebapps.com/platforms/ios-safari/), and related origins came with Safari 18. Nothing was found that says both work together, or that says they don't.
- Videos in Home Screen apps could [freeze on the first picture after reopening](https://bugs.webkit.org/show_bug.cgi?id=300990) in iOS 26.0 and 26.1. Apple fixed it in 26.2.
- Chromium's `Page.getInstallabilityErrors` answers "no errors" without a window, even when there is no manifest, so `test.js` doesn't use it.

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
- Browsers hold videos back while the page is hidden, and Safari gives hidden pages a timer turn only every 20 seconds or so. So a video that hasn't started isn't reported until the page is visible, and watch time is measured by the clock, not by counting turns. Before that, 3 minutes in a hidden tab counted as 9 seconds. The clock is reset when a video starts, so the time before it isn't counted.
- Coming back after a minute away used to jump to the schedule even when a show had been picked by hand. Now `back()` carries on with a picked show, and rejoins the schedule only when nothing was picked.
- YouTube can send a second error for a video the TV has already left. `onError` ignores errors when nothing is on the screen.
- Error 5 means the player crashed, so `retry()` loads the video once more in the same player. A new player was left out on purpose: shows picked after a crash played fine in the old one, and a new one may start without sound on iPhones. YouTube once sent error 5 twice within 0.1 seconds, so the retry waits a second and ignores the repeat.
- Since 2 December 2026, embedded videos on some Linux, Android and Windows players stop with error 5 after about 45 seconds. Google is [looking into it](https://issuetracker.google.com/issues/594831880). Nobody there reported Safari, and one tester's Mac was fine, so it may not be what Thicket's viewers had.
- When the main video of an episode with `parts` failed, only its short fillers played. Now the whole episode is skipped if the failed part is more than half of it.
- `after()` doesn't cancel the timer before it. The quiz offer's 12 seconds kept running after "Quiz me!" and cut the first question short, so `quizCard()` calls `halt()` first.
- `watched` counts a whole show, for its sticker. The quiz needs time on one episode, so it has its own count, `saw`.
- YouTube remembers captions. Going back to English has to turn them off, or Spanish captions stick.
- YouTube also turned English subtitles on by itself for a new viewer, and there was no button to stop them. Seen with its real player on 26 December 2026.
- Wrong subtitles are YouTube's automatic ones. Of the 872 episode videos on that day, YouTube's Data API listed subtitles written by people for 196. The site takes those first. Thicket can't correct the automatic ones.
- The player's `tracklist` holds only subtitles written by people. Asking for a plain `{languageCode: 'en'}` gets the automatic ones too. After they were off, a new video ignores that until `loadModule('captions')`.
- The owner asked to be rid of the title bar, the suggestions on pause and the logo (27 December 2026). No setting does it: [YouTube's list](https://developers.google.com/youtube/player_parameters) says `modestbranding` has no effect, `showinfo` is ignored, and the title always shows before a video plays, when it pauses and when it ends. Its [policies](https://developers.google.com/youtube/terms/developer-policies) forbid hiding its name or links, and Google [told a developer in 2026](https://issuetracker.google.com/issues/561306844) that zooming in until they are cut off counts too. So the title can show for the first seconds of each video and when the mouse moves over it. Only your own files (`file`) have none of this.
- `iv_load_policy: 3` was left out. It turns off notes on the video, but the player YouTube gives other sites no longer comes with the code that draws them (checked for a computer and an iPhone, 27 December 2026).
- A click on the video showed YouTube's suggestions for a quarter of a second before Bramble's card. That wait has to stay, because YouTube also says "paused" for a moment by itself, so the screen now goes dark during it.
- Pieces of a joined show used to flash YouTube's loading screen between them, because the player faded in before the video had loaded.
- YouTube reports buffering, and `playing` stays true through it. A phone that came back to a picked show at that moment got sound with a black picture, because only a change of `playing` ends the dark. So `toYt()` clears it first.
- Changing language rebuilds the player at the same spot, because caption language is set when a player is made.

**Data**
- Guessed lengths look harmless and aren't. LeapFrog songs saved as 2:00 were really 0:47 to 1:33, which shifted the schedule.
- Some videos have black bars in the picture itself: about 70 of 928 in December 2026, mostly Mister Rogers, The Berenstain Bears, The Magic School Bus, Arthur and The Good Night Show. YouTube calls them 16:9, so the TV doesn't shrink for them. Cutting the bars off would hide part of the player, which [YouTube's rules](https://developers.google.com/youtube/terms/required-minimum-functionality) forbid.
- Many Rolie Polie Olie uploads start over after the credits, so they use `start: 0` with `seconds: 1442`.
- A video's title can name one show while a playlist holds several. Check the title and channel of each video, not the playlist's name.

**Finding where to cut a video**
- The three still frames are too few, and the third isn't always at three quarters: going by it cut 36 seconds off the bull hippo clip. YouTube's player also loads small pictures of every second or two (its storyboard). Start the video in the player with the network's video host (`googlevideo.com`) blocked, so nothing streams, and read `playerStoryboardSpecRenderer` from the answer to `youtubei/v1/player`. Leave 6 seconds or more between videos, because this may count as playing.
- Long videos only have a picture every 10 seconds. Their captions are more exact: with `loadModule('captions')` and `setOption('captions', 'track', {languageCode: 'en'})`, the player asks `api/timedtext` for every line with its time, and Bluey even says each episode's name. YouTube often refuses this with error 429, so try once and wait. It never answered for `BoeAH4at-HU`, so its cut at 1023 comes from pictures and may be 2 seconds off.

- **End cards** (27 December 2026): the owner wanted YouTube's end cards gone. YouTube's own clickable ones never show here: the player it gives other sites, for computers and iPhones, has `creatorendscreen` and `endscreen` switched off in its code. What people saw is part of the videos. The ends of 659 videos were looked at and 385 now stop before a card, which YouTube allows (`end` and `endSeconds` do the same).
  - A picture every 10 seconds can't show where a card starts, but a channel's cards are all equally long and its videos aren't, so the pictures of many videos together narrow it down. In seconds: Nick Jr. 10, Octonauts 19, PBS KIDS 18 (10 for the older Arthur ones), Mister Rogers and The Wiggles 5, Disney Kids and Star Wars Kids 5, LazyTown 18, Kidzuko 9, Henson's logo and web address 9.
  - **Less sure:** Phineas and Ferb's purple Disney XD card runs beside the credits. It starts 13 to 20 seconds before the end, and the cut is at 15. VeggieTales and single videos may be off by a few seconds too. Only credits are at risk.
  - **Left in:** old station logos (Sprout, HiT, PBS), The Good Night Show's own ads, one Muppets sketch that plays on inside its card (`EmI77ZBeJrQ`), and Daniel Tiger Songs, whose card couldn't be timed.
  - **Not looked at:** the commercials, and all but one or two videos each of The Big Comfy Couch, Liberty's Kids, Thomas, Kipper, Caillou, The Berenstain Bears, Boohbah, The Backyardigans, Yo Gabba Gabba!, Franklin, Teletubbies and Bob Ross, because the ones checked had no card.

**Finder**
- `cuePlaylist` on an existing player returns the previous playlist. This returned the wrong shows until each lookup got a new player.
- Only "removed" and "embedding is off" take an episode out of the full check's download. A slow answer, error 5 or a country block is listed and left in, because the video may be fine.
- `cueVideoById` gives no title when embedding is blocked. That is how blocked videos are spotted.

**Page**
- Browsers may keep using an old `episodes.json` for days, even after a reload, so the page loads it with `cache: 'no-cache'`.
- Browsers keep an old `index.html` too. With a fresh `episodes.json` it doesn't know the new shows, so they all get the same star. A viewer probably saw this when Bill Nye and Lilo & Stitch arrived together and asked for two different pictures. The page now asks the server for its own date while the loading screen is up (`latest`), and reloads if there is a newer one. A page that was just reloaded never checks, so it can't loop. It also leaves the page alone once someone has clicked or typed, because the loading screen can be closed early and a reload would wipe their note, and it gives up after 4 seconds. Playwright's `page.route` turns the browser's cache off, so to see the real thing, use a plain web server and change the file between two visits.
- The page can stay open for weeks. Anything that depends on the date belongs in `season()`, or is worked out when it is shown.
- Two controls side by side can cover each other's tap area. Check with `document.elementFromPoint` at phone widths.
- The flowers someone picks stand at the very bottom of the forest, and the menu on phones covered their stems. Room under `#glade` didn't help, because the forest grew with it. So `#scene` has a border as high as the menu.
- Safari on iPhone showed white around its address bar, because the page's colors were all gradients and it only reads `background-color`. That comes from a report of a WebKit engineer (bug 301756) and developers' tests, not from a try on a real iPhone here.
- iPhones can't make a page full screen, so Big TV uses a CSS version (`fill()`).
- Phones stop everything when locked. After a minute away, `back()` carries on with a show that was picked by hand, or else rejoins the schedule.
- The row under the TV is tight on phones, above all in Spanish. Touch phones hide the volume slider, so a narrow computer window doesn't show the same row. Test with a touch screen (`isMobile` and `hasTouch` in Playwright).

**PostHog**
- Its script silently sends nothing from an automated browser, because it takes it for a bot. `test.js` uses a stand-in, so it can't show whether the real script works.
- Events take 2 to 4 minutes to show up, and not in order. An empty list right after a visit doesn't mean it is broken.
- Its SQL reads a date without a time zone in the project's own time zone, not UTC. `now() - INTERVAL 1 HOUR` avoids the question.
- Every scout run costs money, even when it finds nothing: about $0.08 to $0.13 each in December 2026. The Viewing depth and Visit to watch scouts need 30 and 50 viewers a week by their own rules, so a pre-check keeps them from starting until there are that many.
- Its free plan keeps events for one year and clears old ones monthly, early in the month. The Thicket project was set to that on 26 December 2026.
- A person's `name` is on an event only if they were already logged in when it was sent, even though PostHog later joins the older events to them. By default a chart filters by what is on the event, so it misses what they did before logging in. The dashboard's five charts are set to look up the person's `name` as it is now instead (`personsOnEventsMode`, 26 December 2026). Their numbers then matched each login's full totals. PostHog calls this slower, which doesn't matter with this few events. The project's own setting was left alone, so a new chart starts without it.
- `viewer` was added in December 2026 for dropdowns on the dashboard (quick filters), but PostHog had removed those in July 2026. Its older code still shows them. `viewer` stays because it shows the name on an event by itself, but events from before it, or from before a login, don't have it.
- Until pull request 16 (25 December 2026) each visit counted as a new browser, so older visits can't be joined.

## What was found for each show

- **Treehouse Direct** is run by Nelvana and has full seasons: Little Bear, Franklin, Max & Ruby, The Berenstain Bears, The Backyardigans, and several removed shows. It also has Babar, Rupert and George Shrinks, which the owner turned down, and Seven Little Monsters, which was never added. One source says the first season of Seven Little Monsters is blocked in the US.
- **PBS KIDS** blocks embedding on many older videos, such as its Peep episodes. The Peep channel's own copies work.
- **Four Mister Rogers videos** refused to embed and were taken out.
- **Oobi** left Paramount+ in the US in December 2024 and never had its own DVD. The copies on YouTube and the Internet Archive are fan uploads.
- **Doc McStuffins** has seven DVDs, a clean source for full episodes.
- **Bear in the Big Blue House** has over a dozen DVDs, mostly three episodes each.
- **Bob the Builder** has official videos, but only of the 2015 remake, so it was left out. The classic series is only on fan channels.
- **Shows with fewer than 10 episodes** (26 December 2026): a viewer asked for more, so every upload of the shows' official channels was looked through by title and length. 135 episodes were added to 20 shows, and 5 cut in the middle of a story were replaced.
  - **Nothing more found:** Bear in the Big Blue House stays at 2, Bill Nye at 3 and Kratts' Creatures at 3. LeapFrog and Sprout Mornings only had enough songs and shorts left for 2 and 1 more. The rest of LeapFrog's channel is toy ads and tips for parents.
  - **Holiday episodes hide the real number.** The cards count only what is on this month, so Sid the Science Kid showed 7 with 11 in the file. Count without `month` too. Outside their holidays WordWorld has 8, and Sesame Street, The Muppets and LEGO Star Wars 9.
  - **Full episodes:** LazyTown, VeggieTales, Sid the Science Kid (from Jim Henson's Family Hub; its How Does Heat Change Things? looks like The Perfect Pancake again), Sesame Street, The Good Night Show, Pajanimals (all 26 on Jim Henson's Family Hub are now on), Dora, Winnie the Pooh, Doc McStuffins (2, with a Disney+ ad in the corner), one each of Daniel Tiger and Dinosaur Train, and Dinosaur Big City in its two real parts. My Friends Tigger & Pooh (2007) is under Winnie the Pooh.
  - **Boohbah** has nearly all of its 104 episodes on its channel, each uploaded many times. Episodes 1 to 20 and 54 are on. "Count the hidden Boohbahs" uploads have things added to the picture. The long "Bouncers" video was cut every 1253 seconds, but its stories are about 1046 long, so its real episodes took its place.
  - **Joined clips:** The Clone Wars, LEGO Star Wars, Handy Manny (from Disney Kids, with a Disney Junior logo), Doc McStuffins, The Muppets, LeapFrog, and one of songs for WordWorld. Most Star Wars, Muppets, LeapFrog, Handy Manny and Doc McStuffins clips end with a logo, an ad or "Subscribe" for 5 to 40 seconds. The parts with `start: 0` stop before it, going by the storyboard, so a cut can be a second or two off. LEGO Star Wars' Mini-adventures (`OMMIBZVDwPg`) plays in two parts to skip a Halloween short in the middle.
  - **Left out:** Daniel Tiger and Arthur with a sign language interpreter; Dinosaur Train's Adventure Island (`F99AB4945YY`), an 86 minute film with no clear place to cut; LEGO Star Wars "1 hour" videos; Pingu's "Best of" seasons 4 to 6, whose short stories have no titles to cut at; Pingu in the City, a newer series; and Doc McStuffins: The Doc Is In, about staying home in 2020.
- **283 more episodes** (31 December 2026): a viewer asked for more episodes without naming a show. Every upload of most of the official channels was listed again, and the shows under 20 with real full episodes left got them: Barney (60), Reading Rainbow (48), Octonauts (43), The Wiggles (34), Franklin (31), The Joy of Painting (29), Sesame Street (27), Mister Rogers (5), The Good Night Show (2), and one each for Bill Nye, Dragon Tales, Steven Universe and We Bare Bears. The three stills of nearly all of them were looked at, and the ends of 2 to 12 videos per channel. The rest are cut by the same length.
  - **Reading Rainbow:** Kidzuko has about 50 of LeVar Burton's episodes, some uploaded two or three times. The new series on `@readingrainbow` and Kidzuko (Moo Hoo, More Than Peach and others) was left out. The long "Full Episodes" on the first one are three or four episodes in one.
  - **The Wiggles:** uploads of the first TV series (2020 and 2021) end with 15 seconds of "Subscribe now". The later ones (2026) have no card. Funny Greg was cut 8 seconds too late and is fixed.
  - **Sesame Street:** the 2022 and 2023 uploads have no card. The ones already on do.
  - **Octonauts** uploads the same episode under several names: The Jawfish is also Bubble Booster Jetpacks, and The Slime Eels is also The Amber Spyglass, going by the stills. Bubble Booster Jetpacks, The Amber Spyglass and The Hostile Damsel Fish were left out for that.
  - **More to take if someone asks:** about 350 of Bob Ross, dozens of Max & Ruby (its own channel and Treehouse Direct), Franklin and Friends (the later computer animated show), many of Teletubbies and Zoboomafoo under made-up titles, and Thomas season 11 compilations.
  - **Nothing new** for Bear in the Big Blue House, Kratts' Creatures and PAW Patrol. Helpsters', How It's Made's, My Little Pony's and The Big Comfy Couch's channels were not looked at again.
- **Mister Rogers with an interpreter** (31 December 2026): three of his episodes have a sign language interpreter in the corner, and their titles say "(ASL)". All 123 uploads of the official channel were looked through, and none is the same episode without it.
- **School for Tools** (Handy Manny) is 16 clips of three minutes, each with a greeting, a song of about 15 seconds and a closing title. A viewer said the intro came too often (29 December 2026), so all but the first of each part start after the song and stop before the title. That also drops Manny's "today we're going to learn". Pictures are 2 seconds apart, so a cut can be a second or two off. All the quiz words are still said.
- **Arthur** has its own official channel (`@arthur`) with over 100 full episodes, but they are blocked in the US. PBS KIDS allows embedding on only some of its Arthur episodes.
- **Liberty's Kids:** WildBrain's `@libertyskids` has all 40 episodes, each uploaded many times. The January 2016 set is used: all 40, one length, no words added to the picture.
- **Gone from YouTube** (26 December 2026): WordWorld's Duck's Hiccups / Achoo!, Dragon Tales' Small Time / Roller Coaster Dragon and Mister Rogers' Little Red Riding Hood. No official channel has them any more, so a different full episode from each show's own channel took their place. All 996 videos were looked up then, and only these three were gone.
- **Gone from YouTube** (28 December 2026): Winnie the Pooh's Pooh Skies (`oKEv2v5zn24`), Lilo & Stitch's Frenchfry (`IHriakQoFEk`) and Rufus (`adEalxCjmZA`), and Star Wars Rebels' The Last Battle (`OtnRcbkwCYw`). They are off, with the two Lilo & Stitch quizzes, which are still in git if the episodes return. Nothing took their place: every upload of the shows' official channels was looked through, the marathons don't have them, and all other full episodes there of these three shows are already on. The only other copies found are fan uploads. All 1,482 videos, commercials too, were looked up, and only these four were gone.
- **Gone from YouTube** (2 January 2027): Dragon Tales' All That Glitters (`aXsL68-yCMQ`), Mister Rogers' Harvest Season (`DDGKJpuGTrs`) and LEGO Star Wars' Holiday Special (`IOTars5TPIw`). All 1,793 videos, commercials too, were looked up, and only these three were gone.
  - Fly with a New Friend and Neighborhood Arts Festival took the place of the first two. Both went up that same day, on Kidzuko, where the other Dragon Tales episodes come from, and on Mister Rogers' own channel.
  - No official full copy of the Holiday Special was found, only three short clips. Its December place went to Celebrate the Season: 11 LEGO Star Wars shorts from the same channel, joined. Each ends with a logo of about 3 seconds, which stays.
- **The Magic School Bus** (2 January 2027): a viewer asked for more, and all 52 episodes are on now, from its own channel (`@themagicschoolbusofficial`). The 12 called "Season 1, episode 1" and so on came from one long video. The same stories are now single videos with real titles. Going Batty is set on Halloween and Gets Charged on Valentine's Day, so they have a `month`. Three stills of each new video were looked at, and the ends of a few. None had a "Subscribe" card, so nothing is cut.
- **Science shows that were turned down** (2 January 2027): viewers asked for more science. SciGirls (`@scigirlstv`), Science Max (`@sciencemax`), The Zula Patrol (`@zulapatrol`) and Earth to Luna! (`@earthtoluna`) have full official episodes that can be embedded in the US, but the owner wants no other science shows, only Bill Nye. They never went on the site, so they aren't in `removed-shows.json`.
- **The bumper that isn't from Sprout** (2 January 2027): a viewer said one is weird, without saying which. All 10 clips come from people who worked on Sprout. "Kaitlin and Chica highlights" (`XeMj0pbupRM`) was taken out of `breaks.json` as the best guess, because it is an actor's reel of scenes, not something Sprout showed. It is still part of two Sprout Mornings episodes. If that wasn't it, look at "Playing Dinosaurs with Sean" (`S84IvpnfcjY`) next.
- **How It's Made:** the official Science Channel (`@sciencechannel`) has over 100 long videos of it, free in the US. They are compilations, not the TV episodes: each piece of about 5 minutes comes from the show, but from different seasons. 41 half hours were cut from 32 of them (28 December 2026), at the chapter times in their descriptions and between pieces, and pictures from around every cut were looked at.
  - The videos end with a card of 15 or 20 seconds ("Watch more", "Subscribe"). The cuts stop just before it and can be a few seconds off. Four older episodes still showed it and now stop earlier too.
  - The compilations repeat pieces a lot, so compare the chapter lists before adding more. About ten of the new pieces are also in another episode.
  - **Left out:** the ones about alcohol, guns, medicine and single cars, and more Christmas ones. "How Even More Delicious Foods are Made" and "Pots, Pans, Stoves and More!" would give more. The Halloween one has `"month": 10`.
- **WordWorld:** 8 full episodes from PBS KIDS and 2 more from its own free channel, `@wordworld`. PBS KIDS' single stories are blocked in the US. A second channel titled "WordWorld" with 36 episodes looks like a paid store listing, like the "Martha Speaks" one, where the one episode opened says "This video requires payment to watch".
- **pbskids.org** can't be used: PBS retired its stations' PBS KIDS player in January 2024 and tells them to link to the site instead.
- **Phineas and Ferb:** Disney Channel Animation has all 26 season 1 episodes, Star Wars and Mission Marvel free. Its long season 1 and summer compilations repeat those. Seasons 2 to 4 are on a channel named "Phineas and Ferb", but the one checked says "This video requires payment to watch", even though YouTube's API calls it embeddable. The newer season 5 uploads have a Disney+ ad in the corner, so the Halloween one (`dI_15M9ZCYE`) was left out.
- **Wonder Pets** (2006) has no free official episodes in the US. The three checked on the US channel, one per season, need payment, even though YouTube's API calls them embeddable, and two other channels only play in Canada. Apple TV's channel has only trailers and a singalong for the reboot, In the City. Checked December 2026.
- **Bill Nye the Science Guy** has no free full episodes in the US (checked again 2 January 2027). JustWatch lists it only to buy. YouTube's own listing (14 episodes) plays only in Canada, Netflix's channel has one clip, and the channels with full episodes, such as Seriously Scientific and Bill Nye The Science Guy HD, are fan uploads. Bill Nye's own channel (`@therealbillnye`) has 26 pieces of about two minutes from 2009, which the site uses, and `@billnyevevo` has one song from the show, Sound Is a Vibe. Each starts with 11 seconds of titles and ends with a short one, and a viewer said the intro played far too often. So only the first piece of each episode keeps its intro (`start: 0`), the others have `start: 11`, and all stop before the closing title. A viewer then asked for the pieces to run in the order of a real episode, so the five short episodes became three of 14 to 19 minutes: titles, Bill's talks and experiments with a related piece next, the music last (the real show ends with a "Soundtrack of Science" song), then the closing title. Pressure and The Brain end with a song, so they go last and keep their closing title. Sound Is a Vibe ends Energy and forces. On 31 December 2026 a viewer asked for all the episodes possible, and it was looked for again: still nothing official in full. The only other official pieces found were his visit to Mister Rogers (1997) and to Sesame Street, which are a fourth, short episode. They air in Make and Build, which is three hours long, so they come up more often than in Treehouse Club. Disney sold every episode on its own disc.
- **The Eyes of Nye** (2005) is Bill Nye's later show for teenagers and adults. Its producer, Cascade PBS (`@cascadepbs`), has 10 full episodes free in the US. The owner said no to it, because it isn't Bill Nye the Science Guy.
- **Kratts' Creatures** (1996) has no official full episodes. JustWatch lists it only on a paid channel or to buy, and the full ones on YouTube are fan uploads. The brothers' own channel (`@thekrattbros`) has seven clips, two long behind the scenes videos and the theme song, joined into three episodes. Each clip ends with about 11 seconds of "Subscribe here", so all seven have `start: 0` and stop just before it.
- **Helpsters** (2019) is Sesame Workshop's show for Apple TV. Apple TV's channel (`@appletv`) has no full episode, only clips: six "We've Got A Plan!" stories of about five and a half minutes, the six Helpsters Help You shorts, twelve songs with guests, and two for Halloween. All of those are on, whole. Trailers and promos were left out. The clips have title cards, but where they start wasn't checked: YouTube asked for a login when its player was used for it. If they are annoying, add `start: 0` and shorter `seconds`.
- **My Little Pony: Friendship Is Magic** (2010 to 2019): `@friendshipismagicofficial` has all 221 numbered episodes free in the US, in one set from May 2025 to March 2026 (two are newer uploads). `@mylittleponyofficial`, the brand's main channel, has some of the same. Channels named "My Little Pony: Friendship Is Magic Season 2" and so on weren't used: they look like paid store listings. The ends of 49 videos, some from every season, were looked at (28 December 2026) and none had a "Subscribe" card, so nothing is cut. Holiday episodes have a `month`. The films, Best Gift Ever, Equestria Girls and the newer pony shows were left out.
  - The lineup starts from the top every day, so a block gets to one pony episode a day at most. The long list doesn't crowd out other shows.
- **PAW Patrol** (2013): Spin Master's `@pawpatrolofficial` and its channel for each pup have the same few full episodes, uploaded many times under different names. Every upload of 15 official channels was looked up by length, title and country (28 December 2026). The others, over 200 videos, are allowed only in Canada. Pups Get a Rubble and Pups Save a Walrus are from `@chasepawpatrolofficial`, and the Swiped Speakers one is from Nick Jr., cut before its "Subscribe" card.
  - **Left out:** "Full Episodes" of about 35 minutes, which are To The Rescue or Rocky's Garage, short cartoons made for YouTube; "PAW Patrol Episode" videos made of scenes from many stories; toy and game videos; and Rubble & Crew, a different show with dozens of full episodes there.
  - Pups Save Christmas (`RhQ_TWK9gFM`) is titled "Limited Time", so it may be gone next December.
- **The Book of Pooh** (2001): neither Disney Kids nor Disney Jr. has anything from it. The "Playhouse Disney" channel (`@playhousedisney9192`) with many episodes describes itself as a fan's. Checked December 2026.
- **The Chica Show:** a channel with that name has 25 full episodes, but the two opened say "This video requires payment to watch", even though YouTube's API calls them embeddable. Universal Jr. (Sprout's old channel) made its 32 clips private. The rest are fan uploads. Checked December 2026.
- **Caillou's puppets** were only in seasons 2 and 3 on PBS, and were cut from later versions. A viewer asked for them between shows. The official channel (`@caillou`, 3137 videos) has none by title. The three stills of one video of each length up to 32 minutes (557 videos) show only cartoons and stop motion. The clips on YouTube come from channels such as Art Fan and Chip Schmidt, which nothing links to the show. Checked December 2026.
- **Lilo & Stitch: The Series:** 8 full episodes from Disney Kids and 2 from Disney Channel Animation. Disney Kids' 90 minute marathon repeats 4 of them. All but Richter have a Disney+ ad in the corner; they were added anyway because someone asked for the show and there is no cleaner source. Disney Kids adds one every few weeks, so look again now and then. Spooky is for Halloween and Topper for Christmas.
- **Star Wars:** `@starwarskids` is the official channel. In December 2026 it had The Clone Wars season 1, episodes 1 to 4, and Rebels season 1, episodes 1 to 5, and the first six of season 4. It adds one or two a month, so look again now and then. Its marathons repeat them. LEGO Star Wars is one Freemaker Adventures episode, the All-Stars shorts, The Mandalorian and, in December only, Celebrate the Season. The rest of it, and six Clone Wars episodes, are joined clips. Nearly all have a small show logo and Disney+ line in the corner, with no cleaner source. Left out because nobody asked: three episodes of Droids (1985), Young Jedi Adventures and Jedi Temple Challenge. Most other "full episodes" on YouTube are fan uploads.
- **Bluey's Christmas compilations** were 26 to 52 minutes long, so a viewer asked for shorter ones. They are now seven December episodes of 12 to 20 minutes, cut between stories. Most of the stories in them also air all year, but not Christmas Swim, which was taken out of an all-year episode.
- **Rocky Mountain Holiday** (1983) is on YouTube only as fan uploads, including one from a channel named "John Denver" (`@channelusa66`). The estate's channel is `@johndenver`, and it has two songs from the special.
- **Two LeapFrog videos** (`_TynRmHMhCA`, `WD5TVriftSc`) belong to YouTube Movies. All error 5 reports up to 28 December 2026 came from these two, in Safari: two within seconds of starting, and one after at least 90 seconds of playing, probably on coming back from another app. Both also fail in some test browsers, although YouTube's API calls them embeddable in the US. YouTube's copy protection for films may be the cause, but that is a guess. The TV tries once more, then skips the episode. If they keep failing twice in a row, take them out.

## Where the quiz questions came from

All were written from episode summaries and transcripts, not by watching: the first three of each on 26 and 27 December 2026, the last two on 31 December, unless a line below says otherwise. A wrong one is possible, so fix or remove any that a viewer reports.

- **Phineas and Ferb** (31): Wikipedia's season 1 page and the fan wiki, which has no page for Boyfriend From 27,000 B.C. Vendpocalypse, Summer Is Starting Right Now and Doofenclaus are from their transcripts, and so are the last two questions of Mission Marvel and Star Wars. Most uploads hold two stories. The questions are only about the one in the title.
- **Lilo & Stitch: The Series** (10) and **The Magic School Bus** (all 52): their fan wikis on Fandom. 42 of the Magic School Bus ones were written on 2 January 2027, from the wiki and Wikipedia's episode list. Topper, Link, Slushy, Amnesio and Swapper only have short summaries there.
- **LazyTown** (19): the videos' transcripts and the fan wiki. The two Christmas videos are the same episode in two cuts, so they share their questions. Mr X is left out because it is a compilation. The wiki has only a line or two about Prince Stingy, The Blue Knight, Swiped Sweets and Mystery of the Pyramid, so those are from the transcripts alone.
- **Bill Nye the Science Guy** (4): the transcripts of the pieces. The Sun, The Atmosphere, Pressure, Magnetism, Momentum, Balance, Plants and The Food Web had none, so nothing is asked about them.
- **Handy Manny** (5): the transcripts. Automatic subtitles garble Spanish ("muy olympio"), so only words that came out clearly, mostly with their English right after them, were used. The Earth Day Challenge, Part 1 has no quiz because only one word (la camioneta) was sure.
- **Sid the Science Kid** (15): the videos' transcripts, plus PBS's own transcript for Special Dad Day and transcripts on Forever Dreaming for Clean Air and Rock and Roll Easter, which were compared with PBS's or Henson's summaries.
- **A viewer wrote that no quizzes show** (27 December 2026), right after LazyTown's Prince Stingy. It was one of 14 LazyTown and Sid episodes added after those shows got their quizzes, so it had no questions. All 14 have them now, and so do the last five of Phineas and Ferb.
- **Not possible yet:** compilations (Mr X and four of Handy Manny's), because it isn't certain which story is in them. The same goes for numbered parts, unless a transcript shows what is in that part.
- **From 2 January 2027,** all five questions at once:
  - Episode lists and season pages on Wikipedia: My Little Pony, Octonauts, Franklin, Liberty's Kids, The Backyardigans, VeggieTales, The Berenstain Bears, The New Adventures of Winnie the Pooh, Dragon Tales and Star Wars Rebels. Wikipedia has only a sentence or two per Clone Wars episode, so those four quizzes are simple.
  - Everything else: the videos' own transcripts and descriptions.
- **Can't have one:** Pingu (nobody speaks real words). Sprout Mornings and Kratts' Creatures, because several of their episodes start with the same video.
- **No transcript could be read** for The Big Comfy Couch and Yo Gabba Gabba! (five and three videos tried), nor for Ned's Bicycle.
- **Good next ones:** the other 167 episodes of My Little Pony. Wikipedia has about 100 words on each.

## Where the commercials came from

Commercials should look like ones Sprout viewers saw around 2007 to 2012. Go by when the ad was made, not when it was uploaded.

- **Crayola** and **Mattel** have some from 2008 to 2012 among thousands of newer videos. Crayola's 2008 ones are short "Creative Workshop" spots, and Mattel's are all Hot Wheels.
- **Snackeez** (`@snackeez5690`) has only 2015 and later, **Hasbro Brands** (`@hasbrobrandsofficial`) only 2015 to 2017, and **Moose Top TV Commercials** only 2017 and later. Nothing was used from them.
- **Toys and games:** MattelShop (Mattel's old shop channel), LEGOClubTV, WowWee, VTechToys, Radio Flyer, Melissa & Doug, Play-Doh Compound (the official one) and spindirect. "As seen on TV" ones are from OntelProducts, Hutton Miller and Infomercials, Inc., who sold or made them.
- **Not toys:** Capri Sun, Pull-Ups, Kings Island, Knott's Berry Farm, The Children's Museum of Indianapolis, Starfall, Scholastic, letsmove (public service spots, some with PBS and Sesame Street characters) and Universal Kids (DreamWorks films).
- **Taken off (25 Dec 2026):** "LeapFrog Tag, 2008" (`uWFF6OSBVmk`). It was a shopper's own video on a channel named TagReaderSystem, not LeapFrog's. A channel named after a product isn't proof: check who runs it. Every other commercial's channel was checked the same day, and no more fan uploads turned up.
- **Too new, taken off the same day:** "Smokey Bear: Friends" (`8P3--c11aEk`, first shown in 2023) and "Zhu Zhu Pets Dance" (`ElhPyy99ctg`, for the 2025 return of the toys). Both are official.
- **Looked at but not used:** Moose Toys has about 80 from 2008 to 2012, but it is an Australian company. Smokey Bear's and Tootsie Roll's older ones were made long before Sprout.

## Not proven yet

- Wrapped's query ran on real events through PostHog's own tools (26 December 2026), but `wrapped.py` itself was only tried with a pretend PostHog, not with a real key or on the server. The flag was only tried with a stand-in script.
- The whole finder page on the live server was never watched end to end by whoever wrote it. The full check has been used for real and worked.
- Post-quantum passkeys worked in Chromium's pretend device during the audit, but were never tried with 1Password or Dashlane.
- Passkeys have been used on the live site with Apple devices, through Tailscale, but never on a Windows computer.
- Installed as an app, the site was only tried in Chromium on Linux. Nobody has yet logged in, used "Use my passkey" or watched a video in one on an iPhone, iPad or Mac.
- Real phones: layouts were checked in emulated screens, plus tester screenshots.
- Episodes that use `file` (your own MP4s) work in the code but no real disc rip has been tried.
- The quiz questions were never compared with the videos themselves.
- Subtitles depend on an undocumented YouTube option. Turning them on and off worked with YouTube's real player and a pretend iPhone, but video can't stream in the test network, so nobody saw the words. The fades between videos weren't seen with real videos either.
- PostHog recognizing a browser that comes back worked in a test with its real script and a stand-in server. It hasn't been seen yet on the live site.

## Testing without YouTube

`test.js` stands in for YouTube's script, so it is quick, repeatable and can't trigger the rate limit. It needs Node with Playwright, and Python with `cryptography` 48 or later for logging in, but no web server. Run it from the project folder:

```
npm install --no-save playwright && npx playwright install chromium   # first time only
node test.js
```

It turns the TV on, pauses and plays, presses Live, steps through the sleep timer and lets it run out, walks two weeks of schedule to see that every show comes up, checks that favorites reorder the show lists but not the schedule, checks for sideways overflow at the five screen widths, checks the menu on a phone, moves the clock into other months, turns the Christmas flag on and off, checks what PostHog would be given and what is hidden from it, logs in on two browsers with Chromium's pretend passkey device and the real `accounts.py`, opens Wrapped in both languages, reads, copies and marks notes in the inbox, opens the site as a new app would, with only the login cookie, moves two browsers to a new address, answers a quiz and checks every question's format, runs the finder's full check on made-up videos, crashes the player, lets YouTube's script fail to load, and fails on any page error. Two traps it works around:

- The page clips anything too wide, so `scrollWidth` looks fine even when something sticks out. The test turns the clipping off before measuring.
- Playwright's fake clock swallows errors thrown inside timers, so the test reports those itself.

Until 28 December 2026 it failed at random, more often on a busy computer: 6 of 8 runs with four at once. All of it was the test, not the site:

- PostHog's stand-in arrives a moment after the episodes. `ready()` waits for both. Use it after every load of `index.html`. It can't wait for `window.flags`, because the page has a picture with `id="flags"`, which browsers also offer under that name.
- A stopped stand-in player still started its video 10 milliseconds later, so the next check could find it playing. Now stopping, or any other change, cancels that start.
- A `<dialog>` reports that it closed a moment after `close()`, so wait for what follows instead of checking at once.
- A click could miss when the button moved between the press and the release: the login card flips, and the page scrolls to the owl. The browsers that log in now ask for less motion, which turns both off.
- `waitForFunction` takes a promise as a yes, whatever it answers. Only give it plain conditions.

Top-level names such as `mode`, `cur`, `eps`, `onAt()` and `live()` can be used from `page.evaluate`. Also worth testing after player changes: an error from the player, sound being blocked, a video ending, and picking a show many times.

## Ideas not done

- Full Bill Nye and Kratts' Creatures episodes, Rocky Mountain Holiday, Oobi, Blue's Clues with Steve and other gaps, from discs.
