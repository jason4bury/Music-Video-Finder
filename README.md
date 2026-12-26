<p align="center">
  <img src="assets/Music-Video-Finder.png" alt="Music Video Finder icon" width="128">
</p>

# Music Video Finder

A self-hosted web app that matches your songs against your music videos, then finds and downloads the missing videos, run in Docker.

![Version](https://img.shields.io/badge/version-v1.10-blue)
![Platform](https://img.shields.io/badge/platform-Docker-2496ED?logo=docker&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-24-339933?logo=nodedotjs&logoColor=white)
![Licence](https://img.shields.io/badge/licence-MIT-green)
![Last commit](https://img.shields.io/github/last-commit/jason4bury/Music-Video-Finder)

Music Video Finder reads the tags of your songs (MP3, M4A, FLAC and more), looks at your music video folder, and shows which songs already have a video and which are missing one. It then searches YouTube for the missing ones with [yt-dlp](https://github.com/yt-dlp/yt-dlp), picks the best official upload, and downloads it into your music video folder with the right name and tags. No API keys and nothing to pay for.

## ✨ Features

- **Have or Missing**: every song is matched against your music videos, even when the names are written a little differently ("The Beatles" and "Beatles", "Don't Stop Me Now (Remastered 2011)" and "Don't Stop Me Now", "Simon & Garfunkel" and "Simon and Garfunkel"). The same song on several albums counts once.
- **Search by decade, year and genre**, taken from your song tags, with the number of missing videos on each decade button.
- **Artists**: how many of each artist's songs have a video, with the most missing at the top if you like. Click one to see their missing songs.
- **Find matches**: searches online for every missing song shown, one after another in the background, and keeps the best video for each. Tick the good ones and press **Download ticked**.
- **The right video first**: official videos, VEVO and the artist's own channel come first, and sharper pictures (1080p, 4K) beat fuzzy ones. Lyric videos, live versions, covers and karaoke, audio-only uploads, remixes and reaction videos are hidden unless you tick them. Fan-made "upscaled" copies come after the real thing.
- **See every choice**: click a song to see all the results with their picture quality, preview them in the page, and download one or keep it as the match.
- **Search anything**: look up any song or artist, including ones that aren't in your music, and choose the name it's saved under.
- **Downloads**: one at a time, with progress (a bar under the top bar shows the one downloading now on every tab), Pause (carries on later from where it stopped), Cancel and Try again. Videos are saved as `Artist/Artist - Title.mp4` in your music video folder, with the artist, title, year, genre and cover picture inside the file. Nothing is ever overwritten.
- **Not wanted**: stops a song showing as missing. Show Not wanted to put it back.
- **Better copies**: the picture size of every video you have is read, so Show **Have, but below 720p** lists the fuzzy ones. Find matches looks for sharper official copies, and **Better copy found** lists them. Downloading one moves your old file into `_Replaced` in your music video folder, never deletes it.
- **New videos**: once a week the app looks at the newest uploads on the official channel of each artist in your music video folder and lists the official videos of songs you have in your music folder but no video of yet. **Check now** does it straight away; **Hide** takes one off the list.
- **Works with Music Video Cataloguer**: it uses the same one-folder-per-artist layout (and your own spelling of an artist's folder, if you have one), so new videos turn up there on its next scan. The `_Replaced` folder is skipped by both apps.
- **Progress while reading**: a bar shows how many songs and music videos have been read so far, and **Rescan** in the top bar reads the folders again.
- **YouTube sign-in**: **Upload cookies.txt** in Settings, with step-by-step help for Chrome, Edge, Brave, Opera and Firefox, for videos YouTube only shows to signed-in adults.
- **Update yt-dlp** from Settings, as YouTube changes often. The update is kept in the data folder, so it survives a restart.
- **Look**: Dark (the usual look), Light, or System to follow the device. Help, About, and the version in the title.
- **Sign-in**: one account from `.env`, sessions that survive a restart, and a lockout after 10 wrong passwords in 15 minutes.
- **Health check**: `GET /healthz` for Docker, Portainer and uptime monitors.

## 🖼️ Screenshots

![Music Video Finder songs list](docs/screenshots/main-window.png)

![Choosing a video for one song](docs/screenshots/choices.png)

![New videos from your artists](docs/screenshots/new-videos.png)

![The Light look](docs/screenshots/light.png)

## 📋 Requirements

- Docker with Docker Compose v2 (Docker Desktop on Windows, or Docker Engine on Linux or a NAS)
- Your music folder (any layout; the tags are read) and your music video folder, reachable from the Docker host. Music videos are laid out as one folder per artist:

  ```
  Music Videos/
    Daft Punk/
      Daft Punk - Around the World.mp4
    Sia/
      Sia - Chandelier.mp4
  ```

  Videos straight in the top folder named `Artist - Title.mp4` are counted too.
- To run without Docker: Node.js 24 or later, with ffmpeg, yt-dlp and Deno on the PATH

## 📦 Installation

1. Put `docker-compose.yml` and `.env.example` from this repository in a folder on the Docker host (or clone the repository).
2. In `docker-compose.yml`, change `/path/to/music` and `/path/to/music-videos` under `volumes` to your own folders (for example `D:/Music` and `D:/Music Videos` on Windows, or `/volume1/music` and `/volume1/music-videos` on a NAS).
3. Copy `.env.example` to `.env` in the same folder and set at least `AUTH_PASSWORD` (see Configuration below).
4. Start it from that folder:

   ```
   docker compose up -d
   ```

   This pulls `jason4bury/music-video-finder` from Docker Hub. To build the image yourself, run `docker build -t jason4bury/music-video-finder .` in this repository first.
5. Open `http://<your-server>:3090` and sign in. Your folders are read on their own the first time.

To use a different port on the host, change the first number in `"3090:3220"` in `docker-compose.yml`.

If you left `AUTH_PASSWORD` blank, the generated password is in `docker compose logs music-video-finder`. It's only shown on the very first start.

**Updating:** `docker compose pull` then `docker compose up -d`. Your matches, Not wanted list, downloads list and settings are kept.

## 🚀 Usage

1. The **Songs** tab opens on the songs missing a video. Pick a decade, year, genre or artist to narrow it down.
2. Press **Find matches for these**. The status bar shows how far it has got; matches appear as it goes.
3. Look down the **Best match online** column, tick the ones you want (or **Tick all with a match**) and press **Download ticked**.
4. Click any song to see every choice, preview it, and download a different one or keep it as the match with **Use as match**.
5. The **Downloads** tab shows progress. Finished videos show as **Have** straight away.
6. For sharper copies of what you have, Show **Have, but below 720p**, press **Find matches for these**, then Show **Better copy found**, tick and download.
7. The **New videos** tab lists new official videos from your artists (checked weekly, or press **Check now**).

**Settings** has the best picture quality to download (360p up to 4K; 1080p unless you change it), which kinds of video to show when searching, the weekly new videos check (on unless you untick it), and **Update yt-dlp**.

### If nothing shows up

The app can't see anything at the paths you gave it. Check the mounts from inside the container:

```
docker compose exec music-video-finder ls -la /music /videos
```

If a folder looks empty, check its path under `volumes` in `docker-compose.yml`. A folder that goes offline (an unplugged drive, a NAS asleep) keeps the last list rather than marking everything missing.

### If searches or downloads stop working

Open **Settings** and press **Update yt-dlp**: YouTube changes often and a newer yt-dlp usually fixes it. For videos YouTube only shows to signed-in adults, or if YouTube asks you to sign in, press **Upload cookies.txt** in Settings. **How to get a cookies.txt** there explains it step by step: use the [Get cookies.txt LOCALLY](https://chrome.google.com/webstore/detail/get-cookiestxt-locally/cclelndahbckbenkjhflpdbgdldlbecc) add-on (Chrome, Edge, Brave, Opera) or [cookies.txt](https://addons.mozilla.org/en-GB/firefox/addon/cookies-txt/) (Firefox), sign in to YouTube in a private window, export the youtube.com cookies from youtube.com/robots.txt, then close the private window. A spare Google account is safer than your main one. The file is kept in the data folder and **Remove** deletes it.

## ⚙️ Configuration

Your folders and the port are set in `docker-compose.yml`. The app settings live in `.env` next to it, which the compose file passes to the container. `.env` is gitignored; `.env.example` shows every setting.

| Setting | Required | What it does |
| --- | --- | --- |
| `SCAN_INTERVAL_MINUTES` | | How often to read the folders again, in minutes (default `360`); `0` turns it off. **Rescan** in the app does it at any time |
| `AUTH_USERNAME` | | Sign-in username (default `admin`) |
| `AUTH_PASSWORD` | | Sign-in password, at least 8 characters. Blank generates one on the first start |
| `SESSION_SECRET` | | Random string of 32+ characters that signs session cookies. Blank generates one and keeps it in the database |
| `TRUST_PROXY` | | `true` behind a reverse proxy, so the lockout sees real client addresses |
| `PUID`, `PGID` | | The user and group the app runs as in the container, such as `1026` and `100` for a Synology user. Default: the image's `node` user (1000), or the owner of the music video folder if `node` can't save there. The app makes its data folder belong to them when it starts; if they can't use the folders, it runs as root and its log says so |

The account always matches `.env`: change `AUTH_USERNAME` or `AUTH_PASSWORD` and restart the container to change it in the app (everyone is signed out). The app refuses to start with an example password such as `changeme`.

### Where data is stored

The database (`finder.db`: songs, matches, Not wanted, the download queue, settings and sessions), part-done downloads and any updated yt-dlp are in the container's `/data` folder, which is the `music-video-finder-data` Docker volume. To keep them in a folder instead, replace `music-video-finder-data` in that volume line with a path such as `D:/Docker/music-video-finder`. The music folder is mounted read-only. In the music video folder the app only adds finished videos and old copies moved into `_Replaced`.

### Putting it on the internet

- Put it behind a reverse proxy with HTTPS (Nginx Proxy Manager, Caddy, Traefik, Synology) rather than forwarding the port from your router, and set `TRUST_PROXY=true`.
- Use a strong `AUTH_PASSWORD`.
- If you only need it yourself, a WireGuard or Tailscale tunnel avoids exposing it at all.

### Please note

Only download videos you have the right to keep, and follow the rules of the site they come from. Music Video Finder is a personal tool for filling gaps in your own collection.

### Running without Docker

Install Node.js 24+, ffmpeg, yt-dlp and Deno, run `npm ci --omit=dev`, set `MUSIC_PATH`, `VIDEO_PATH` and `DATA_DIR` in `.env` to real folders on that machine, and start it with `npm start`. It listens on port `3220` unless you set `PORT`.

### Project layout

```
server/
  index.js               Express app, start-up checks, sessions, security headers
  auth.js                sign-in account, sign-in and lockout
  db.js                  SQLite schema and settings
  scanner.js             reads song tags and the music video folder
  match.js               decides when a song and a video are the same
  library.js             Have / Missing / Not wanted, decades, genres, artists
  ytdlp.js               YouTube search, ranking, picture quality, yt-dlp updates
  finder.js              Find matches for many songs in the background
  newvideos.js           the weekly check for new videos from your artists
  downloader.js          the download queue, tags and file names
  sqliteSessionStore.js  keeps sessions in SQLite
  version.js             shows package.json's version as v1.00
  routes/api.js          the app's endpoints
public/                  the browser app (index.html, login.html, app.js, look.js, style.css, icons)
assets/                  icon
docs/screenshots/        README pictures
```

Run `npm run lint` (ESLint) and `npm test` (the name-matching tests, Node's own test runner) before committing.

## 📝 Changelog

See [CHANGELOG.md](CHANGELOG.md).

## 📄 Licence

MIT, see [LICENSE](LICENSE). Copyright (c) 2026 Jason Rhodes. yt-dlp, ffmpeg and Deno, included in the Docker image, have their own licences.
