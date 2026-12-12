# AI Virtual Classroom: live classroom for Moodle™

AI Virtual Classroom is a live class activity for Moodle™ from LMS Labs. Install it and teach: there is nothing to host and nothing to configure. Live audio, video and screen shares run on LMS Labs live class servers with smart load balancing, so a class of 1 and a class of 500 get the same Full HD quality.

## What the Marketplace purchase includes

The Moodle Marketplace purchase (US$100, one-off) is the plugin itself: the activity with every feature listed below. The same plugin can instead be unlocked with 1,000 LMS Labs credits on lms-labs.com; you need only one of the two.

**The purchase does not include LMS Labs credits or any class time.** The live class service (audio, video, screen share, recordings, captions and translation, AI summaries and AI quizzes) runs on LMS Labs live class servers and is paid for separately, as you use it, with LMS Labs credits bought from LMS Labs. Without an LMS Labs account and credits the plugin installs and the activity can be set up, but classes cannot start.

## How classes are paid for

- **What you buy from LMS Labs:** credits, at https://lms-labs.com/pricing. Credits cost US$0.10 each and come in packs from 100 credits (US$10) to 100,000 credits (US$10,000). Credits do not expire, and one balance is shared by every LMS Labs plugin on the site.
- **What a class costs:** 1 credit covers 3 learner-hours (about US$0.033 per learner per hour). Teachers are never counted. That one rate covers the class, including Full HD video, recordings kept for 12 months, captions and translation, AI class summaries and AI note summaries. Making an AI quiz from the slides uses credits from the same balance, and the class room shows how many each quiz used. There is no subscription and nothing to pay when you are not teaching.
- **Examples:** 3 learners in a 1-hour class = 1 credit (US$0.10); 30 learners for an hour = 10 credits (US$1.00); 30 learners, 2 hours a day for 20 days = 400 credits (US$40).
- **Free trial:** LMS Labs gives 500 free trial credits on request (form on https://lms-labs.com, "Request 500 Free Trial Credits"), which is about 1,500 learner-hours. Trial credits are ordinary credits and do not expire.
- **Top-ups:** buy more credits at any time on lms-labs.com, or turn on automatic top-up there. The plugin's settings page and the activity page say when the site is not connected.

## Getting started

1. Install the plugin (below).
2. Get LMS Labs credits for your site at https://lms-labs.com: request the 500 free trial credits, or buy a credit pack at https://lms-labs.com/pricing. Your Site ID is your Moodle site's identifier (normally its web address); LMS Labs emails the API key to the contact address you give.
3. Enter the Site ID and API key once (see Setup step 2), and add an AI Virtual Classroom activity to a course.

## Setup (2 minutes)

1. **Site administration → Plugins → Install plugins**: upload the ZIP and run the upgrade.
2. Enter the LMS Labs Site ID and API key (see "Getting started" above for how to get them). If LMS Labs Central Config already has them, you are done. If not, enter them once in **LMS Labs Central Config** (or in the AI Virtual Classroom settings if Central Config is not installed).
3. Make sure cron runs (it sends the recording emails) and outgoing email works.
4. In a course, add an **AI Virtual Classroom** activity.

**Site administration → Plugins → Activity modules → AI Virtual Classroom** shows whether the site is connected. Options: whether students may share their screen, and whether browsers may load background-effect models from Google (see Privacy).

To present Word, Excel or PowerPoint files, enable a Moodle document converter (**Site administration → Plugins → Document converters**, for example unoconv). Without one, Office files are converted by the LMS Labs service. PDFs and images never need converting.

## Requirements

- Moodle™ 4.5 or later (tested on 4.5 to 5.3), PHP 8.1 or later, PostgreSQL or MySQL/MariaDB.
- An LMS Labs account with credits (https://lms-labs.com), bought separately from the Marketplace purchase. The plugin installs without one, but classes cannot start until the site is connected.
- Optional: LMS Labs Central Config (`local_aiconfig`) to share one Site ID and API key across LMS Labs plugins; Client Portal (`local_clientportal`) 2.0.1 or later to see and invoice each client's AI usage.
- Working cron and outgoing email (recording notifications).

## Features

**Core:** Full HD 1080p trainer camera, HD 720p learner cameras, Full HD screen share, audio, mute and camera controls, gallery and speaker views, screen sharing, chat with private messages and links, participant roster. Works in a browser on desktop and mobile with no download, and uses a link-based guest invite.

**Classroom:**
- **Breakout rooms**, one per teacher.
  - Students are assigned in Moodle: automatically (by shared group, then balanced) or by hand.
  - Rooms can auto-close on a timer, extend +5 minutes, or be closed with one click.
  - Teachers can visit any room and broadcast messages to all rooms.
  - **Everything works inside breakouts:** whiteboard, slides, notes, Q&A, polls, chat and captions.
- **Whiteboard:** pen, highlighter, eraser, colours and undo; can be saved as PNG. Teachers control whether students can draw (on by default in breakouts).
- **Slides:** upload a PDF or image. Every browser renders it locally and the presenter's page turns sync to everyone. Teachers can annotate slides with the whiteboard tools.
- **Polls**, including a one-click "Did that make sense?". Results stay hidden until the teacher shares them.
- **Live Q&A** with upvotes, anonymous questions (the teacher still sees who asked) and "mark answered".
- **Notes:**
  - Shared live notes per room.
  - Private notes for each student, auto-saved to Moodle.
  - Export as Markdown or HTML: students export their own notes; teachers export every room's shared notes and caption transcripts (in the meeting or from the activity page).
- **Captions and translation in one click.** One pop-up asks "Which language do you want the class in?" (search by language or country, grouped by region). Words appear instantly from the browser, then each sentence is corrected by AI (primed with the activity's key terms and the slide on screen) and translated by AI once per language, with the previous sentence as context. Students can also **hear the class in their language** (the speaker is turned down under a synthetic voice). Transcripts are saved to Moodle.
- **Student boards:** the teacher sends a question and every student gets their own board. The teacher sees all boards split-screen, can **mark all correct** or mark one, and annotate with pen, ticks, crosses and stamps. Each tile shows the student's picture and name; a student can hide either. Marks use green for correct and amber for "nearly", never red.
- **Flying emoji reactions** and **hand raising**.
- **Waiting room:**
  - Settings: off, guests only, or everyone except teachers.
  - Teachers can admit or deny people, lock the meeting, mute one person or everyone, turn a camera off, spotlight a student, and remove someone (they can't rejoin that session).
- **Background blur and noise suppression.**

**Moodle integration:**
- **Activity completion:** require "attended at least N minutes" and/or "raised hand at least N times". Time from reconnections is added together.
- **Attendance report:** minutes, connections, hand raises, learner-hours and completion, with CSV export.
- **Recordings:** the teacher records in their browser and the file streams to LMS Labs cloud storage while recording. When it stops, **every student is emailed a link** (Moodle notification + email). Playback links are signed and expire, and Moodle checks access first.
- **AI class summary** at the end of each class (from the captions, shared notes and slides), and an **AI summary** button for each learner's private notes.
- Calendar event, privacy API (GDPR export and delete), course reset, guest invite links.

## Known limits / notes
- **Recording** happens in the recording teacher's browser: it captures what that teacher sees, plus everyone's audio. Keep that tab open until "Recording saved" appears (the tab warns you if you try to close it).
- **Captions:** instant words come from the browser's Web Speech API (in Chrome, processed by Google); corrected sentences, translations and AI summaries are processed by LMS Labs cloud AI. Tell schools this for Privacy Act purposes, or leave captions off.
- **Background blur** uses the device's built-in blur if there is one. Otherwise it loads Google MediaPipe from a CDN (CPU-heavy on old laptops).
- **Remote control** of a shared screen isn't possible from a browser.
- **Backup/restore** copies the activity settings and, with user data, attendance, hand raises, breakout assignments and notes. Recordings stay with the original activity (they live in LMS Labs cloud storage) and a restored activity gets a new guest link.
- Shared notes are designed for one or two editors at a time. Concurrent typing resyncs automatically but isn't a full collaborative editor.

## Privacy and outside services

AI Virtual Classroom sends data to services outside your Moodle site. Tell your learners, and check this against your privacy obligations.

- **LMS Labs live class servers** (Cloudflare, plus LMS Labs media servers when used; AI captions, translation and summaries run on Cloudflare Workers AI): each person's Moodle user ID, name and picture; audio, video and screen shares; chat, Q&A, polls, whiteboard and shared notes; files presented; speech and caption text when captions are on (corrected, translated and summarised by AI); private notes when a learner asks for an AI summary; recordings (kept 12 months).
- **lms-labs.com**: the site address, Site ID and API key; text a teacher turns into an AI quiz; Office files a teacher presents when the site has no document converter.
- **The browser's speech recognition** (Google in Chrome) for instant captions, only when captions are on.
- **Google and jsDelivr** for background blur, background pictures and Studio look framing models, unless an administrator turns off *Background effects from Google*.

The plugin implements the Moodle privacy API (export and delete of all data it stores in Moodle).

## Support

- Issues: https://github.com/lmshostingservices/moodle-mod_aivirtualclassroom/issues
- Source: https://github.com/lmshostingservices/moodle-mod_aivirtualclassroom
- Documentation: https://lms-labs.com/docs/ai-virtual-classroom
- Pricing and credits: https://lms-labs.com/pricing
- Support: support@lmshostingservices.com or https://lms-labs.com/contact

## Licence

GNU GPL v3 or later. Bundled third-party code is listed in `thirdpartylibs.xml`.

---

Moodle™ is a registered trademark of Moodle Pty Ltd. LMS Labs is not affiliated with or endorsed by Moodle Pty Ltd.
