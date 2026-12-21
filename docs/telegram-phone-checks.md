# Telegram group: what to check on a real phone

Everything here passes the automatic tests (a stand-in Telegram, a robot browser at phone size), but has not been tried inside the real Telegram app on a phone. Check them in the band group before inviting everyone. Tick each one; anything that misbehaves, tell the assistant in plain words ("Share in Media did nothing") and it becomes a test before it is fixed.

Use a test topic, or the NYE topic for things that only read. Don't delete or change real entries on the NYE and Mulshi pages to test.

## Pages (the Mini App)

- [ ] **Media library: Share.** NYE page → Media → Select → pick 2 photos → Share. The phone's share sheet opens with both (Telegram on iPhone may refuse to share files from inside the Mini App: then say so). Also Save with one photo.
- [ ] **Media library: filters and Best of.** By kind, by person, Best of; mark one as best and unmark it.
- [ ] **"Show me" posts.** Ask the bot "how do I add my guests?". The post with a picture and a **Show me** button appears; tap it: the page opens on that part, briefly outlined. (Old "Show me" buttons already in the chat keep their old behaviour.)
- [ ] **Waiting on** (new). On a page where someone hasn't answered or a to-do is open, a yellow-dot line under the time and place names them. NYE shows none today (everyone answered).
- [ ] **Needs work** (new). NYE → Setlist → close the big view → under a song tap **Needs work?**; it turns red. Tap the **Needs work** chip at the top: only marked songs, most marked first. Tap again to take your mark off.
- [ ] **Add rehearsal** (new). NYE → Itinerary → Add: the chips Rehearsal / Soundcheck / Gig appear; tap Rehearsal (11:00, 3 hours, AJ's fill in), pick a day, leave "Ask in the chat who is coming" ticked, Add. In the NYE topic: the post with **I'm in / Can't make it**; tap one, and the count shows on the page. Take the test rehearsal off again from the page.
- [ ] **Paying from the page.** On Money, Pay (only shown to someone who owes): does the payment app open from the browser page? The UPI id can always be copied.
- [ ] **Back button and home.** From a gig page, the chip at the top goes back to the band home; Telegram's own back button leaves a view.

## The bot in the group

- [ ] **Sonnet answers.** Ask the bot anything, then ask the assistant (Claude) "how did the bot's last answer go?" (`telegram_replies`): `model` should be Claude Sonnet. If `first_model.why` says the key was refused, the Anthropic key needs replacing.
- [ ] **Typing…** shows before every answer, also after `/help`, `/persona`, `/app`.
- [ ] **Follow-ups without Reply** (new). Ask the bot something; then, without replying or naming it, send a follow-up ("and what time is soundcheck?"): it should answer. Then send something clearly for the band ("see you all at 6"): it stays quiet. Something in between may get **Was that for me?** with Yes / No that only you can tap.
- [ ] **Hand-over** (new). Ask the bot for something it can't do ("can you book AJ's for Sunday?"). It says it passed it on; you get an app notification; in Claude ask "anything from the band group?" and close it with an answer, which the bot posts under the request.
- [ ] **Photos in the chat** (new). Send 2 photos in the NYE topic: about 20 seconds later they are in NYE → Media, and a line "… added 2 photos" appears. Take them off again from the page if they were only a test.
- [ ] **Edits from the chat** (new). "Put the YouTube link https://… on Zombie", "change the tickets link to …", "the line under the title should say …". Only you can move the date or rename the page from the chat.
- [ ] **Money from the chat** (new). On a test page with Money: "the fee is around 25 to 30k" (shown as an estimate), then "the fee is confirmed at 28k" (the estimate is replaced).
- [ ] **Pins.** The bot must be an admin who may pin: check in the group's admin settings.

## Scheduled posts (they come by themselves)

- [ ] **Day sheet** (new): 31 Dec, 8:00 in the NYE topic, pinned: time and place, dress code, the soundcheck, who's in, what's left to do.
- [ ] **Wrap** (new): 1 Jan, 10:00: thanks, photo count, money on the page; the day sheet is unpinned.
- [ ] **Reminders**: 30 Dec at 23:00 and an hour before; a rehearsal's reminder ends with "Needs work: …" when songs are marked.
