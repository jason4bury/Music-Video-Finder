// The weekly check: looks for the newest official videos from the artists in your music video
// folder, and lists the ones of songs you have but no video of yet on the New videos tab.
const { db, getSetting, setSetting } = require('./db');
const { ytdlp, commonArgs, scoreResult } = require('./ytdlp');
const { execFile } = require('child_process');
const { matchKey, normaliseArtist } = require('./match');
const { videoIndex, findVideo } = require('./library');
const { scanState } = require('./scanner');

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const state = { running: false, done: 0, total: 0, found: 0, current: '', stopRequested: false };

// "Artist - Song (Official Video)" -> "Song". Falls back to the whole title without the extras.
function songTitleFrom(videoTitle, artist) {
  let t = String(videoTitle || '')
    .replace(/\s*[([][^)\]]*(official|video|audio|lyric|hd|4k|remaster|visuali[sz]er|explicit|clean)[^)\]]*[)\]]/gi, '')
    .replace(/\s*\|.*$/, '')
    .trim();
  const dash = t.search(/\s[-–—]\s/);
  if (dash > 0) {
    const left = t.slice(0, dash);
    const right = t.slice(dash).replace(/^\s[-–—]\s/, '');
    t = normaliseArtist(left).includes(normaliseArtist(artist)) ? right : normaliseArtist(right).includes(normaliseArtist(artist)) ? left : right;
  }
  return t.replace(/^["'“]|["'”]$/g, '').trim();
}

function ytJson(bin, args) {
  return new Promise((resolve, reject) => {
    execFile(bin, [...commonArgs(), '--flat-playlist', '-J', ...args], { timeout: 90000, maxBuffer: 32 * 1024 * 1024 }, (err, out) => {
      if (err) return reject(err);
      try {
        return resolve(JSON.parse(out));
      } catch (e) {
        return reject(e);
      }
    });
  });
}

// The artist's own YouTube channel (or their VEVO one): the channel that posts most of their
// official videos. Remembered for a month, so it is only looked for now and then.
async function artistChannel(bin, artist) {
  const key = `channel:${normaliseArtist(artist)}`;
  const cached = getSetting(key, null);
  if (cached && Date.now() - Date.parse(cached.at) < 30 * 24 * 60 * 60 * 1000) return cached.id;
  const json = await ytJson(bin, [`ytsearch15:${artist} official music video`]);
  const votes = new Map();
  for (const e of json.entries || []) {
    if (!e || !e.channel_id) continue;
    const { labels } = scoreResult({ ...e }, artist, e.title || '');
    if (labels.includes('VEVO') || labels.includes("Artist's channel")) votes.set(e.channel_id, (votes.get(e.channel_id) || 0) + 1);
  }
  const id = [...votes.entries()].sort((x, y) => y[1] - x[1]).map((v) => v[0])[0] || '';
  setSetting(key, { id, at: new Date().toISOString() });
  return id;
}

// The newest uploads on the artist's channel.
async function newestUploads(bin, artist) {
  const id = await artistChannel(bin, artist);
  if (!id) return [];
  const json = await ytJson(bin, ['--playlist-end', '20', `https://www.youtube.com/channel/${id}/videos`]);
  return (json.entries || []).map((e) => ({ ...e, channel: e.channel || json.channel || json.title || '' }));
}

// Your songs, so only videos of songs you have (as MP3 or other music files) are listed.
// Matched the same way as songs and videos: an artist name that contains the other counts
// ("Killers" and "The Killers").
function songIndex() {
  const exact = new Set();
  const byTitle = new Map();
  for (const { match_key: key } of db.prepare('SELECT DISTINCT match_key FROM songs').all()) {
    exact.add(key);
    const [a, t] = key.split('|');
    if (!byTitle.has(t)) byTitle.set(t, []);
    byTitle.get(t).push(a);
  }
  return { exact, byTitle };
}

function haveSong(songs, key) {
  if (songs.exact.has(key)) return true;
  const [a, t] = key.split('|');
  return !!(a && t && (songs.byTitle.get(t) || []).some((sa) => sa && (sa.includes(a) || a.includes(sa))));
}

// The artists to check: the folders in your music video folder (where you already collect them).
function artistsToCheck() {
  return db.prepare("SELECT artist, COUNT(*) n FROM videos WHERE artist <> '' GROUP BY artist COLLATE NOCASE ORDER BY artist COLLATE NOCASE").all().map((r) => r.artist);
}

async function runCheck() {
  if (state.running) return false;
  const artists = artistsToCheck();
  Object.assign(state, { running: true, done: 0, total: artists.length, found: 0, current: '', stopRequested: false });
  const add = db.prepare(`INSERT OR IGNORE INTO new_videos (video_id, artist, title, source_title, channel, duration, thumbnail)
    VALUES (?, ?, ?, ?, ?, ?, ?)`);
  try {
    const { path: bin } = await ytdlp();
    for (const artist of artists) {
      if (state.stopRequested) break;
      state.current = artist;
      try {
        const index = videoIndex();
        const songs = songIndex();
        // Songs you already have a video of under a different artist folder name count too.
        const queued = new Set(db.prepare('SELECT video_id FROM downloads').all().map((r) => r.video_id));
        for (const e of await newestUploads(bin, artist)) {
          if (!e || !e.id || queued.has(e.id)) continue;
          const title = songTitleFrom(e.title, artist);
          if (!title) continue;
          const { labels } = scoreResult({ ...e }, artist, title);
          const official = labels.includes('Official video');
          const unwanted = labels.some((l) => !['Official video', 'VEVO', "Artist's channel"].includes(l));
          // Only official videos (not remixes, live or behind the scenes), and only songs you
          // don't have a video of.
          if (!official || unwanted) continue;
          // Solo or side projects posted on the band's channel ("Roger Taylor - ..." on Queen's)
          // don't count: the artist's name has to be in the video's title.
          if (!String(e.title).toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '').includes(normaliseArtist(artist))) continue;
          const key = matchKey(artist, title);
          if (findVideo(index, key)) continue;
          // Only songs you have in your music folder.
          if (!haveSong(songs, key)) continue;
          const info = add.run(e.id, artist, title, e.title, e.channel || e.uploader || '', e.duration || null, `https://i.ytimg.com/vi/${e.id}/mqdefault.jpg`);
          if (info.changes) state.found++;
        }
      } catch (err) {
        console.error(`New videos check: ${artist}: ${err.message}`);
      }
      state.done++;
      await new Promise((r) => setTimeout(r, 1500));
    }
    // A check that had no artists to look at (folders not read yet) doesn't count as done.
    if (!state.stopRequested && artists.length) setSetting('lastNewCheck', new Date().toISOString());
    console.log(`New videos check: ${state.found} new video(s) from ${state.done} artist(s)`);
  } finally {
    state.running = false;
    state.current = '';
  }
  return true;
}

function checkNow() {
  if (state.running) return false;
  runCheck().catch((err) => console.error('New videos check failed:', err));
  return true;
}

// Runs the check when a week has passed since the last one (looked at every hour).
function startWeekly() {
  const tick = () => {
    // Waits for the folders to be read first, so it knows your artists.
    if (!getSetting('weeklyCheck', true) || state.running || scanState().running || !artistsToCheck().length) return;
    const last = Date.parse(getSetting('lastNewCheck', '')) || 0;
    if (Date.now() - last >= WEEK_MS) checkNow();
  };
  setTimeout(tick, 2 * 60 * 1000);
  setInterval(tick, 15 * 60 * 1000);
}

function list() {
  // A video you've got since it was found drops off the list, and so does one of a song that
  // isn't in your music folder.
  const index = videoIndex();
  const songs = songIndex();
  return db.prepare('SELECT * FROM new_videos ORDER BY hidden, found_at DESC, artist COLLATE NOCASE').all()
    .filter((v) => {
      const key = matchKey(v.artist, v.title);
      return haveSong(songs, key) && !findVideo(index, key);
    });
}

function count() {
  return list().filter((v) => !v.hidden).length;
}

function hide(videoId, hidden) {
  db.prepare('UPDATE new_videos SET hidden = ? WHERE video_id = ?').run(hidden ? 1 : 0, videoId);
}

function checkState() {
  return { ...state, last: getSetting('lastNewCheck', null), weekly: getSetting('weeklyCheck', true) };
}

module.exports = { checkNow, startWeekly, list, count, hide, checkState, stopCheck: () => { state.stopRequested = true; }, songTitleFrom };
