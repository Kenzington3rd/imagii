# imagii — Product Guide

What imagii is, who it's for, and the principles that decide what gets
built. This is the orientation document for anyone — human or agent —
working on the product. End-user instructions are in `USER_GUIDE.md`.

---

## In one line

A free, local-first creative studio for streamers — record, clip,
clean audio, make stream graphics, and gather references, all on your
own computer.

---

## Who it's for

Twitch / YouTube / TikTok creators who need a working toolset without a
subscription stack. The reference user is a solo streamer on a Windows
PC who wants to capture a stream, cut clips for socials, fix the audio,
and make a thumbnail — without OBS + a video editor + a paid graphics
tool + three accounts.

---

## The five studios

imagii is a `react-router` app; each studio is a route.

| Studio | Route | What it does |
|---|---|---|
| **Record** | `/record` | Capture a screen or window to one video, with an optional webcam and mic. The webcam composites into the recording (picture-in-picture, user-chosen corner). Game and desktop sound are not captured. Stop saves MP4 or WebM straight into the recordings folder (default `Videos/imagii`), and a card keeps the last one a click from Video Studio. Two global hotkeys work from inside a game, only while recording: Ctrl+Shift+F9 stops and Ctrl+Shift+F8 drops a marker; Video Studio turns a recording's markers into clips. |
| **Video Studio** | `/video` | Trim and clip video; export per-platform (YouTube, YouTube Shorts, Reels, TikTok, X, Facebook). Smart highlight finder, Chat spike finder, reframe to 9:16 (a fixed center/left/right strip, or "Facecam over gameplay": two boxes you place, webcam on top third and game below — it tracks nothing; the 9:16 platform exports and Clip Kit's vertical files use it too, wide ones do not), captions (saved as .srt, burned into a copy of the original, or into the platform exports and Clip Kit), color grading, GIF export, compilation, picture-in-picture, Clip Kit batch export. "Even volume" brings exports, Clip Kit, Compile and Reframe to the same loudness (-14 LUFS); on by default when only short-form platforms are ticked, and for Reframe until you choose otherwise. On TikTok, Reels and Shorts files (and Reframe's) the watermark keeps its corner but moves in past the area the apps' buttons cover. |
| **Audio Studio** | `/audio` | Clean noise, level volume, denoise, sidechain-duck a secondary track, and polish raw audio to podcast quality. A "fix wizard" picks settings for non-experts. "Hear it cleaned" plays 15 seconds through the export's own chain before anything is exported. |
| **Stream Graphics** | `/image` | A Konva canvas editor for thumbnails, Twitch overlays, banners, and emotes. Templates-first: pick a preset (1080p / 2K / 4K), edit, export PNG/JPG. The Export card says how big the file will be and offers JPG when a thumbnail PNG is over YouTube's 2 MB. |
| **References** | `/references` | Search inspiration (DuckDuckGo image search, SafeSearch locked on), save mood boards, and drop a curated CC0 stream asset straight onto the Stream Graphics canvas. |

A **project** (`.imagii.json`) captures the full state of every studio
and round-trips through Save / Open and autosave.

---

## Principles — what decides what gets built

1. **$0 to the user, forever.** No paid services, no subscriptions, no
   cloud spend. If a feature would cost money to run, it doesn't ship.
2. **Local-first.** Everything runs on the user's machine, except what is
   named here. No accounts, no telemetry, no upload. FFmpeg and Whisper.cpp
   run as local sidecars. The only network traffic is user-triggered:
   - References searches (DuckDuckGo), and the search-result thumbnails those
     return (loaded over https, no referrer, generic browser user agent).
   - Saving a result to a mood board (caches its thumbnail locally;
     "Refresh thumbnails" fetches missing ones again).
   - The one-click Whisper model download from Hugging Face (SHA-256
     verified).
   - Two links in the captions panel that open in the user's own browser:
     the whisper.cpp releases page on GitHub and the model page on Hugging
     Face.

   Nothing goes out on launch. The spellchecker is off with an empty language
   list, because Electron otherwise downloads a dictionary from Google.
3. **Streamer-shaped.** Features, presets, and defaults target the
   streaming workflow. Generic "image editor" features lose to
   "thumbnail maker" features.
4. **Works clean, runs smooth, well tested.** Correctness over feature
   count. Every fixed bug gets a regression test and a
   `LESSONS_LEARNED.md` entry.
5. **Governed code.** The Power of Ten rules apply to every new
   function and every diff (see `STYLE_GUIDE.md`).
6. **Resolution-aware.** The app is usable and sharp on 1080p, 1440p,
   and 4K displays (see `DESIGN_GUIDE.md`).

---

## Architecture at a glance

- **Electron** — `src/main` (Node, privileged) + `src/renderer` (React
  UI) + `src/preload` (the bridge). `src/shared` is the typed code both
  sides import.
- **State** — Zustand stores per studio; `electron-store` for settings.
- **Media** — `ffmpeg-static` / `ffprobe-static` for video/audio;
  Whisper.cpp for transcription (model auto-installed on first use).
- **Canvas** — Konva (`react-konva`) for Stream Graphics.
- **Build** — `electron-vite` + `electron-builder` → a portable Windows
  `.exe` carrying only the Windows x64 media binaries.
- **Shell** — one instance (a second launch brings the window forward); a
  crashed window reloads, says so, and keeps any recording on disk; the
  window only ever shows the app and is granted camera, mic, screen capture
  and clipboard writing. The packaged app has no menu (Ctrl +, - and 0 still
  zoom).

---

## What's deliberately out of scope

- Cloud sync / accounts — contradicts local-first.
- Anything that costs per-use money to run.
- AI image *generation* — the References module is search + curated
  assets, not a generator.

---

## When this guide changes

A change in product direction, a new studio, or a dropped feature
updates this file in the **same commit**. `USER_GUIDE.md` and the
`README` must stay consistent with it.
