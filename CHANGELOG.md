# Changelog

All notable changes to Music Video Finder are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), with versions in the form
v<major>.<minor> (two-digit minor) to match the Git tags and Docker image tags.

## [Unreleased]

## [1.10] - 2026-12-26

### Fixed
- The slim scrollbars are now easy to see in the light look (they were very faint). The dark look is
  unchanged.
- `npm test` works again: it ran a test folder that wasn't there. There are now tests for how
  song and video names are matched, run with Node's own test runner.

## [1.09] - 2026-12-26

### Changed
- Runs on Node.js 24 (the current long-term version) instead of Node.js 22.
- The app no longer runs as root inside its container. It starts as the ordinary user `node`
  (uid 1000) and first makes its data folder belong to that user, so the database, queue and
  settings from an older version carry on working. Your songs are still only read, and your
  music video folder is never handed over to anyone: downloads are just saved into it.
- If `node` can't save into the music video folder, the app runs as the user who owns that
  folder instead. New optional `PUID` and `PGID` settings pick the user yourself, such as your
  NAS user. If the user still can't use the folders, the app runs as root as before and its log
  says why.

## [1.08] - 2026-12-11

### Added
- While a video downloads, a bar under the top bar shows which one, how far it's got, the speed,
  time left and how many more are waiting, on every tab. Click it to open Downloads.

## [1.07] - 2026-12-11

### Removed
- The playlist of downloads (and its tick in Settings). The playlist file it made in
  `_Playlists` is deleted when the app starts, and the folder too if nothing else is in it.

## [1.06] - 2026-12-11

### Changed
- The top bar, search boxes and buttons stay in place and only the list scrolls, with the
  list's column headings kept at the top.

## [1.05] - 2026-12-11

### Changed
- New videos only lists videos of songs you have in your music folder. Videos already found
  of songs you don't have drop off the list.

## [1.04] - 2026-12-11

### Added
- A Rescan button in the top bar, so the folders can be read again from any tab. Both Rescan
  buttons are greyed out while a read is already going.

## [1.03] - 2026-12-11

### Added
- Upload cookies.txt and Remove in Settings, with step-by-step help for getting one with the
  Get cookies.txt LOCALLY add-on (Chrome, Edge, Brave, Opera) or cookies.txt (Firefox). The file
  is checked (Netscape format, has YouTube cookies) and kept in the data folder.

## [1.02] - 2026-12-11

### Added
- A progress bar while the app reads your folders: how many songs (step 1) or music videos
  (step 2) it has read so far, out of how many, with the percentage.

### Changed
- Best picture quality lists 4K first, down to 360p.
- Folders are looked through without holding up the page, so it answers straight away during
  a big first read.

## [1.01] - 2026-12-11

### Fixed
- The first weekly New videos check could run before your folders had been read, find no
  artists, and then wait a week. It now waits for the first read and only counts a check that
  looked at your artists.

### Changed
- Best picture quality in Settings also offers 360p and 480p, for smaller files.
- Find matches looks at up to 1,000 songs at a time (was 200), so "Have, but below 720p" for a
  big collection can be done in one go.

## [1.00] - 2026-12-11

### Added
- First release. Reads the tags of your songs (MP3, M4A, FLAC, OGG, Opus, WMA, AAC, WAV) and
  your music video folder (one folder per artist), and marks each song Have, Missing or Not
  wanted. Names written a little differently still match, and the same song on several albums
  counts once.
- Songs tab with search (and Clear), Show (Missing, Match found, Have, Not wanted, All),
  decade buttons with missing counts, Year and Genre.
- Artists tab: songs, have and missing per artist, sorted A to Z or by most missing.
- Find matches: searches YouTube with yt-dlp for every missing song shown and keeps the best
  video for each. Official videos, VEVO, the artist's own channel and sharper pictures come
  first; lyric, live, cover, audio-only, remix and reaction videos are hidden unless ticked.
- Choices for one song: every result with picture quality, a preview in the page, Download and
  Use as match.
- Search tab for any song or artist, with the name to save it under.
- Download queue, one at a time, with progress, Pause, Carry on, Cancel and Try again. Saved as
  Artist/Artist - Title.mp4 with artist, title, year, genre and cover picture inside the file;
  nothing is overwritten.
- Better copies: the picture size of every video you have is read; Show "Have, but below 720p"
  and "Better copy found" find sharper official copies. The old file is moved into _Replaced
  in the music video folder, never deleted.
- New videos tab: a weekly check (or Check now) of the newest uploads on each of your artists'
  official channels, listing official videos you don't have yet, with Download and Hide.
- A playlist of downloads, _Playlists/Music Video Finder downloads.m3u8, kept up to date for
  video players and for Playlist Maker's Import playlists.
- Downloads go into your existing artist folder when it is spelt a little differently.
- Settings: best picture quality (720p to 4K), kinds to show when searching, the weekly check
  and the downloads playlist, Update yt-dlp.
  Optional cookies.txt for age-restricted videos.
- Look: Dark, Light or System, in the same style as Music Video Cataloguer with teal as its own
  colour; Help; About; version in the title; sign-in with lockout;
  /healthz health check.
