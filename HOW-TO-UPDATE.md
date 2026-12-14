# Pushing SFXNOTFOUND updates

Everyone who installed SFXNOTFOUND from version 1.1.0 onward gets updates automatically.
Their copy checks GitHub on startup and every 3 hours, downloads the new version in the background,
and shows a "Restart now" banner. If they ignore it, the update installs the next time they close the app.
Their sounds and settings are kept.

---

## One-time setup (about 10 minutes)

1. **Install the tools** (skip any you already have):
   - Node.js LTS: https://nodejs.org
   - Git for Windows: https://git-scm.com/download/win

2. **Create the repo on GitHub.** Make a new repository called **`sfxnotfound`**.
   It must be **Public**, so people's apps can download updates without a password.
   Don't add a README; leave it empty.

3. ~~Put your username in the app.~~ Already done: `package.json` points to `user404n0tf0und/sfxnotfound`.

4. **Upload the code.** Open a terminal in this folder and run:

   ```
   npm install
   git init
   git add -A
   git commit -m "SFXNOTFOUND 1.1.0"
   git branch -M main
   git remote add origin https://github.com/user404n0tf0und/sfxnotfound.git
   git push -u origin main
   git tag v1.1.0
   git push origin v1.1.0
   ```

   Git will ask you to log in to GitHub the first time.

5. **Wait about 5 minutes.** On GitHub, open the **Actions** tab to watch the build. When it's green, open **Releases**.
   `SFXNOTFOUND-Setup-1.1.0.exe` will be there. **That's the installer to share from now on.**
   Anyone still on the old GlassBoard 1.0.0 has to install it once by hand, because 1.0.0 didn't have the updater yet.
   The installer removes the old GlassBoard and their sounds come along automatically.

---

## Pushing an update (every time after that)

Change whatever you want, then run **one** of these in this folder:

```
release          → small fix       (1.1.0 → 1.1.1)
release minor    → new feature     (1.1.0 → 1.2.0)
release major    → big change      (1.1.0 → 2.0.0)
```

That's it. GitHub builds it, and every installed SFXNOTFOUND picks it up within a few hours, or right away on its next launch.

**Patch notes.** Before releasing, add a section to the top of `CHANGELOG.md`:

```
## 1.3.1

### Fixed
- Fixed an issue where ...
```

The version number must match the one you're releasing. The build copies that section onto the GitHub release,
the update banner shows the first line, and the app shows the full notes in a "What's new" window after updating.
House style: describe the bug exactly as it happened, in a completely serious tone.

---

## Testing before you release

`npm start` runs the app from the code without installing it. The updater is switched off in this mode.

## If something goes wrong

- **Actions build fails**: open the failed run and read the red step. It's usually a typo in `package.json`.
- **"Couldn't check for updates"** in the app: the repo is private, or the `owner`/`repo` in `package.json` is wrong.
- **Never delete releases** that people are still on. That's what their app checks against.
