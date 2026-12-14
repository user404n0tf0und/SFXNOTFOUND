# Changelog

## 1.3.1

### Fixed
- Fixed an issue where playing two or more sounds at the same time caused audible distortion. Measured output exceeded the maximum level on up to 26% of samples. Audio is now passed through a limiter before output.
- Fixed an issue where setting a sound's volume above 100% caused the same distortion.

## 1.3.0

### Fixed
- Fixed an issue where modifier keys (Ctrl, Alt, Shift) were not registered when recording a hotkey if they were released before the main key was pressed. The hotkey was saved as the main key only.
- Fixed an issue where a single letter could be assigned as a hotkey. Assigning **I** as a hotkey prevented the letter I from being typed in any application on the system and played the assigned sound instead. Existing single-letter hotkeys are removed automatically.

### Added
- Video files (.mp4, .mov, .mkv and others) can now be imported. The audio track is extracted and saved as MP3.
- Sounds can now be added from a direct file link, such as a Discord attachment.
- A "What's new" window is now shown after an update.

## 1.2.1

### Changed
- New application icon.

### Fixed
- Fixed an issue where the 1.2.1 release was published twice, one copy of which contained only a .blockmap file and no application.

## 1.2.0

### Added
- Trim editor. Sounds can now be shortened by dragging handles on a waveform.
- Ducking. Looping sounds are lowered while another sound is playing.
- Sound packs (.sfxpack) for importing and exporting sounds.

### Fixed
- Fixed an issue where trimmed sounds ignored the trim and played from the beginning of the file.

## 1.1.0

### Added
- Automatic updates.

### Changed
- Renamed from GlassBoard to SFXNOTFOUND. Existing sounds are carried over.
