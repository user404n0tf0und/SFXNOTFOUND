<div align="center">

<img src="build/icon.png" width="112" alt="SFXNOTFOUND icon" />

# SFXNOTFOUND

**The soundboard your Discord didn't ask for.**
Your own MP3s, global hotkeys, a glass UI, and updates that install themselves.

### [⬇ Download for Windows](https://github.com/user404n0tf0und/sfxnotfound/releases/latest)

<sub>Windows 10 / 11 · free · no admin rights needed</sub>

<br />

<img src="docs/screenshot.jpg" alt="SFXNOTFOUND screenshot" width="820" />

</div>

---

## Features

- 🎵 **Your own sounds.** Drag MP3s onto the window. WAV, OGG, M4A, FLAC and Opus play as they are.
- 🎬 **Video clips too.** Drop a Medal/ShadowPlay `.mp4`, `.mov` or `.mkv` and the audio gets pulled out and saved as MP3.
- 🔗 **Add from link.** Paste a direct file link, like a Discord attachment, and it's on your board.
- ⌨️ **Global hotkeys** that work while you're in-game. Bind any sound to something like `Ctrl + Num 1`, plus a stop-all key.
- 🎙️ **Play into Discord.** A second audio output sends sounds into voice chat through a virtual cable while you hear them too.
- ✂️ **Trim editor.** Drag handles on a waveform to cut out just the part you want, like the drop of a song or the actual bruh.
- 🦆 **Ducking.** Looping music on your board gets quieter while another sound plays, then fades back.
- 📦 **Sound packs.** Export your board (or one category) as a `.sfxpack` and send it to friends. They double-click it and it's on their board, trims and all.
- 🎨 **Customize every pad** with a name, emoji, color, volume (up to 150%), loop and category.
- ⭐ **Favorites, categories and search** (`Ctrl + F`) so you can find the right sound fast.
- 🔀 **Three play modes:** overlap sounds, restart the same sound, or solo (stop everything else first).
- 📌 **Always on top**, so you can pin it over your game or stream.
- 🔄 **Auto-updates.** New versions download in the background, and one click restarts into them.

## Install

1. Download **`SFXNOTFOUND-Setup-x.x.x.exe`** from the [latest release](https://github.com/user404n0tf0und/sfxnotfound/releases/latest).
2. Run it. If Windows shows *"Windows protected your PC"*, click **More info → Run anyway**.
   This happens because the app isn't code-signed. Those certificates cost hundreds a year.
3. Done. It's in your Start menu and on your desktop.

Your sounds live in `%APPDATA%\SFXNOTFOUND` and survive updates and reinstalls.

## Play sounds into Discord

1. Install the free [VB-Audio Virtual Cable](https://vb-audio.com/Cable/) and restart your PC.
2. In SFXNOTFOUND, go to **Settings → Second output** and choose **CABLE Input (VB-Audio Virtual Cable)**.
   Don't pick the *16ch* one.
3. In Discord, go to **Settings → Voice & Video → Input Device** and choose **CABLE Output**.
4. Keep your real mic working: in Windows **Sound settings → More sound settings → Recording**, open your mic's
   **Properties → Listen**, tick **Listen to this device** and set playback to **CABLE Input**.
5. Turn off **Noise Suppression / Krisp** in Discord, or it will eat your sounds.

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| Your hotkeys | Play a sound, even when the app isn't focused |
| `Esc` | Stop all sounds / close a dialog |
| `Ctrl + F` | Search |
| Right-click a pad | Play, edit, favorite or delete |
| Drag a pad | Reorder |
| Drop a `.sfxpack` on the window | Import a sound pack |

> **Tip:** Hotkeys need `Ctrl`, `Alt` or `Shift` (you can hold them or tap them first), or use F-keys. Single letters aren't allowed, because they'd block that key in every other app.

## Build it yourself

You'll need [Node.js](https://nodejs.org) (LTS).

```bash
npm install
npm start        # run from source
npm run dist     # build the installer into /dist
```

Built with [Electron](https://www.electronjs.org/). Releases are built and published by GitHub Actions when a `v*` tag is pushed (see `release.bat` and [HOW-TO-UPDATE.md](HOW-TO-UPDATE.md)).

## Credits

MP3 encoding uses [LAME](https://lame.sourceforge.io/) via [lamejs](https://github.com/zhuker/lamejs) (LGPL-3.0, shipped unmodified as `renderer/vendor/lame.min.js`).

## License

[MIT](LICENSE) © page404notfound

<div align="center"><sub>404: silence not found.</sub></div>
