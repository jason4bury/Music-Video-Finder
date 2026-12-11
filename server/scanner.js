const fs = require('fs');
const { execFile } = require('child_process');
const path = require('path');
const { db } = require('./db');
const { matchKey, parseVideoName } = require('./match');

const MUSIC_PATH = process.env.MUSIC_PATH || '/music';
const VIDEO_PATH = process.env.VIDEO_PATH || '/videos';

// Folders the app makes inside the music video folder: old copies kept after a better one is
// downloaded (and _Playlists, which earlier versions used). Not part of the collection.
const OWN_FOLDERS = new Set(['_Replaced', '_Playlists']);

const SONG_EXTS = new Set(['.mp3', '.m4a', '.flac', '.ogg', '.opus', '.wma', '.aac', '.wav']);
const VIDEO_EXTS = new Set(['.mp4', '.m4v', '.mkv', '.webm', '.mov', '.avi']);

const state = { running: false, stage: '', done: 0, total: 0, found: 0, lastRun: null, warning: '', songs: 0, videos: 0 };

// music-metadata is an ES module, so it is loaded once with import().
let mmPromise = null;
function musicMetadata() {
  if (!mmPromise) mmPromise = import('music-metadata');
  return mmPromise;
}

// Every file under a folder with one of the given extensions. Folders that can't be read are
// noted and skipped rather than stopping the scan. Reads folders without blocking, so the page
// can still show progress while a big collection is looked through.
async function walk(root, exts, unreadable) {
  const out = [];
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      unreadable.push(dir);
      continue;
    }
    for (const e of entries) {
      if (e.name.startsWith('.') || e.name.startsWith('@')) continue; // hidden and NAS system folders
      if (e.isDirectory() && dir === root && OWN_FOLDERS.has(e.name)) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) stack.push(full);
      else if (e.isFile() && exts.has(path.extname(e.name).toLowerCase())) {
        out.push(full);
        state.found = out.length;
      }
    }
  }
  return out;
}

function mtimeOf(file) {
  try {
    return fs.statSync(file).mtime.toISOString();
  } catch {
    return null;
  }
}

// Artist and title when a song file has no tags: "Artist - Title.mp3", else the folder names.
function guessFromPath(file) {
  const base = path.basename(file).replace(/\.[^.]+$/, '').replace(/^\d{1,3}[\s.\-_]+/, '');
  const dash = base.indexOf(' - ');
  if (dash > 0) return { artist: base.slice(0, dash).trim(), title: base.slice(dash + 3).trim() };
  const parts = file.split(/[\\/]/);
  return { artist: parts[parts.length - 3] || '', title: base };
}

// music-metadata 13 calls it "genres"; older versions "genre".
function firstGenre(tags) {
  const g = tags.genres || tags.genre;
  return Array.isArray(g) && g.length ? String(g[0]).trim() || null : null;
}

async function scanSongs(unreadable) {
  const { parseFile } = await musicMetadata();
  Object.assign(state, { stage: 'Finding your songs (step 1 of 2)', total: 0, done: 0, found: 0 });
  const files = await walk(MUSIC_PATH, SONG_EXTS, unreadable);
  const existing = new Map(db.prepare('SELECT id, filepath, file_mtime FROM songs').all().map((r) => [r.filepath, r]));
  const upsert = db.prepare(`
    INSERT INTO songs (filepath, artist, title, album, year, genre, match_key, file_mtime)
    VALUES (@filepath, @artist, @title, @album, @year, @genre, @match_key, @file_mtime)
    ON CONFLICT(filepath) DO UPDATE SET artist = excluded.artist, title = excluded.title, album = excluded.album,
      year = excluded.year, genre = excluded.genre, match_key = excluded.match_key, file_mtime = excluded.file_mtime`);
  state.stage = 'Reading your songs (step 1 of 2)';
  state.total = files.length;
  state.done = 0;
  const seen = new Set();
  for (const file of files) {
    seen.add(file);
    state.done++;
    // Let the page ask for progress now and then, even when nothing has changed.
    if (state.done % 200 === 0) await new Promise((r) => setImmediate(r));
    const mtime = mtimeOf(file);
    const old = existing.get(file);
    if (old && old.file_mtime === mtime) continue;
    let tags = {};
    try {
      const meta = await parseFile(file, { duration: false, skipCovers: true });
      tags = meta.common || {};
    } catch {
      // unreadable tags: fall back to the file name below
    }
    const guess = guessFromPath(file);
    const artist = (tags.artist || tags.albumartist || guess.artist || 'Unknown artist').trim();
    const title = (tags.title || guess.title).trim();
    upsert.run({
      filepath: file,
      artist,
      title,
      album: tags.album || null,
      year: Number.isInteger(tags.year) && tags.year > 1900 && tags.year < 2100 ? tags.year : null,
      genre: firstGenre(tags),
      match_key: matchKey(artist, title),
      file_mtime: mtime,
    });
  }
  return { seen, existing };
}

// Picture height of a video file (1080, 720...), or null if ffprobe can't read it.
function videoHeight(file) {
  return new Promise((resolve) => {
    execFile('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=height', '-of', 'csv=p=0', file],
      { timeout: 30000 }, (err, out) => resolve(err ? null : parseInt(String(out).trim(), 10) || null));
  });
}

async function scanVideos(unreadable) {
  Object.assign(state, { stage: 'Finding your music videos (step 2 of 2)', total: 0, done: 0, found: 0 });
  const files = await walk(VIDEO_PATH, VIDEO_EXTS, unreadable);
  const existing = new Map(db.prepare('SELECT id, filepath, file_mtime, height FROM videos').all().map((r) => [r.filepath, r]));
  const upsert = db.prepare(`
    INSERT INTO videos (filepath, artist, title, match_key, file_mtime, height)
    VALUES (@filepath, @artist, @title, @match_key, @file_mtime, @height)
    ON CONFLICT(filepath) DO UPDATE SET artist = excluded.artist, title = excluded.title,
      match_key = excluded.match_key, file_mtime = excluded.file_mtime, height = excluded.height`);
  state.stage = 'Reading your music videos (step 2 of 2)';
  state.total = files.length;
  state.done = 0;
  const seen = new Set();
  for (const file of files) {
    seen.add(file);
    state.done++;
    if (state.done % 200 === 0) await new Promise((r) => setImmediate(r));
    const rel = path.relative(VIDEO_PATH, file).split(/[\\/]/);
    const folderArtist = rel.length > 1 ? rel[0] : '';
    const { artist, title } = parseVideoName(folderArtist, rel[rel.length - 1]);
    const mtime = mtimeOf(file);
    const old = existing.get(file);
    // The picture size is only read for new or changed files: it takes a moment per video.
    const height = old && old.file_mtime === mtime && old.height ? old.height : await videoHeight(file);
    upsert.run({ filepath: file, artist, title, match_key: matchKey(artist, title), file_mtime: mtime, height });
  }
  return { seen, existing };
}

// A folder that has gone missing or empty (an unplugged drive, a NAS asleep) keeps what was found
// last time, so "Missing" doesn't suddenly fill up with every song.
function removeGone(table, result, root, unreadable) {
  const rootGone = unreadable.includes(root) || (result.seen.size === 0 && result.existing.size > 0);
  if (rootGone) return `couldn't read ${root}, so the last list was kept`;
  const del = db.prepare(`DELETE FROM ${table} WHERE id = ?`);
  for (const [file, row] of result.existing) {
    if (!result.seen.has(file) && !unreadable.some((d) => file.startsWith(d + path.sep))) del.run(row.id);
  }
  return '';
}

async function scanAll() {
  if (state.running) return state;
  state.running = true;
  state.warning = '';
  const warnings = [];
  try {
    const unreadable = [];
    const songs = await scanSongs(unreadable);
    const w1 = removeGone('songs', songs, MUSIC_PATH, unreadable);
    const videos = await scanVideos(unreadable);
    const w2 = removeGone('videos', videos, VIDEO_PATH, unreadable);
    if (w1) warnings.push(w1);
    if (w2) warnings.push(w2);
    const other = unreadable.filter((d) => d !== MUSIC_PATH && d !== VIDEO_PATH);
    if (other.length) warnings.push(`${other.length} folder(s) couldn't be read`);
  } catch (err) {
    warnings.push(`scan failed: ${err.message}`);
    console.error('Scan failed:', err);
  } finally {
    state.running = false;
    state.stage = '';
    state.lastRun = new Date().toISOString();
    state.warning = warnings.join('; ');
    state.songs = db.prepare('SELECT COUNT(*) n FROM songs').get().n;
    state.videos = db.prepare('SELECT COUNT(*) n FROM videos').get().n;
  }
  return state;
}

// Adds one new video to the list straight away (after a download), without a full rescan.
async function addVideo(file) {
  const rel = path.relative(VIDEO_PATH, file).split(/[\\/]/);
  const folderArtist = rel.length > 1 ? rel[0] : '';
  const { artist, title } = parseVideoName(folderArtist, rel[rel.length - 1]);
  const height = await videoHeight(file);
  db.prepare(`
    INSERT INTO videos (filepath, artist, title, match_key, file_mtime, height) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(filepath) DO UPDATE SET artist = excluded.artist, title = excluded.title, match_key = excluded.match_key,
      file_mtime = excluded.file_mtime, height = excluded.height`).run(
    file, artist, title, matchKey(artist, title), mtimeOf(file), height);
  return height;
}

module.exports = { scanAll, addVideo, OWN_FOLDERS, scanState: () => ({ ...state }), MUSIC_PATH, VIDEO_PATH };
