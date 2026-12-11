const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { db, WORK_DIR, getSetting } = require('./db');
const { ytdlp, commonArgs } = require('./ytdlp');
const { addVideo, VIDEO_PATH } = require('./scanner');
const { matchKey, normaliseArtist } = require('./match');

let current = null; // { id, child, stopAs }

// Characters Windows, Linux and NAS shares can't have in a file or folder name.
function safeName(s) {
  return String(s || '')
    .replace(/[<>:"/\\|?*]/g, '')
    .split('')
    .filter((c) => c.charCodeAt(0) >= 32)
    .join('')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/, '')
    .trim()
    .slice(0, 150) || 'Unknown';
}

// Artist\Artist - Title.mp4, the layout Music Video Cataloguer reads. If you already have a
// folder for the artist spelt a little differently ("Killers" for "The Killers"), that folder
// and its spelling are used. A file that is already there gets " (2)" and so on, so nothing is
// ever overwritten.
function artistFolder(artist) {
  const want = normaliseArtist(artist);
  try {
    const found = fs.readdirSync(VIDEO_PATH, { withFileTypes: true })
      .find((d) => d.isDirectory() && !d.name.startsWith('_') && normaliseArtist(d.name) === want);
    if (found) return found.name;
  } catch {
    // folder can't be read: make a new one below
  }
  return safeName(artist);
}

function targetPath(artist, title) {
  const a = artistFolder(artist);
  const dir = path.join(VIDEO_PATH, a);
  let file = path.join(dir, `${a} - ${safeName(title)}.mp4`);
  for (let n = 2; fs.existsSync(file); n++) file = path.join(dir, `${a} - ${safeName(title)} (${n}).mp4`);
  return { dir, file };
}

function formatFor(maxHeight) {
  const h = Number(maxHeight) || 1080;
  // Best MP4-friendly video up to the chosen height with its best audio; anything else as a
  // fallback, then made into an MP4 by ffmpeg.
  return `bv*[height<=${h}][vcodec^=avc1]+ba[ext=m4a]/bv*[height<=${h}]+ba/b[height<=${h}]/bv*+ba/b`;
}

function setRow(id, fields) {
  const keys = Object.keys(fields);
  db.prepare(`UPDATE downloads SET ${keys.map((k) => `${k} = @${k}`).join(', ')} WHERE id = @id`).run({ ...fields, id });
}

// Puts the right artist, title and year inside the file, keeping the picture and cover art.
function tagFile(src, dest, row) {
  const args = ['-y', '-v', 'error', '-i', src, '-map', '0', '-c', 'copy',
    '-metadata', `artist=${row.artist}`, '-metadata', `title=${row.title}`, '-metadata', `comment=${row.url}`];
  if (row.year) args.push('-metadata', `date=${row.year}`);
  if (row.genre) args.push('-metadata', `genre=${row.genre}`);
  args.push('-movflags', '+faststart', dest);
  return new Promise((resolve, reject) => {
    execFile('ffmpeg', args, { timeout: 10 * 60 * 1000 }, (err, _o, stderr) => (err ? reject(new Error(String(stderr || err.message).trim())) : resolve()));
  });
}

// Moves a video you had into <music videos>/_Replaced/<same place>, after a better copy is
// downloaded. Only files inside the music video folder are touched.
function keepOldCopy(oldPath) {
  const rel = path.relative(VIDEO_PATH, oldPath);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || !fs.existsSync(oldPath)) return;
  let dest = path.join(VIDEO_PATH, '_Replaced', rel);
  const ext = path.extname(dest);
  for (let n = 2; fs.existsSync(dest); n++) dest = path.join(VIDEO_PATH, '_Replaced', `${rel.slice(0, -ext.length)} (${n})${ext}`);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  moveFile(oldPath, dest);
  db.prepare('DELETE FROM videos WHERE filepath = ?').run(oldPath);
}

// Keeps <music videos>/_Playlists/Music Video Finder downloads.m3u8 up to date: every video this
// app downloaded that is still there, newest first. Paths are relative, so it works from any
// computer that sees the folder. Playlist Maker's "Import playlists" turns it into a playlist of
// the same songs from your music; video players play it as it is.
const PLAYLIST_DIR = () => path.join(VIDEO_PATH, '_Playlists');
const PLAYLIST_NAME = 'Music Video Finder downloads.m3u8';
function writePlaylist() {
  try {
    const file = path.join(PLAYLIST_DIR(), PLAYLIST_NAME);
    if (!getSetting('keepPlaylist', true)) {
      fs.rmSync(file, { force: true });
      return;
    }
    const rows = db.prepare("SELECT artist, title, filepath FROM downloads WHERE status = 'done' AND filepath IS NOT NULL ORDER BY finished_at DESC, id DESC").all();
    const seen = new Set();
    const lines = ['#EXTM3U', '#PLAYLIST:Music Video Finder downloads'];
    for (const r of rows) {
      if (seen.has(r.filepath) || !fs.existsSync(r.filepath)) continue;
      seen.add(r.filepath);
      lines.push(`#EXTINF:-1,${r.artist} - ${r.title}`);
      lines.push(path.relative(PLAYLIST_DIR(), r.filepath).split(path.sep).join('/'));
    }
    if (seen.size === 0) return;
    fs.mkdirSync(PLAYLIST_DIR(), { recursive: true });
    fs.writeFileSync(file, `${lines.join('\n')}\n`, 'utf8');
  } catch (err) {
    console.error(`Couldn't write the downloads playlist: ${err.message}`);
  }
}

function moveFile(src, dest) {
  try {
    fs.renameSync(src, dest);
  } catch (err) {
    if (err.code !== 'EXDEV') throw err;
    // Different drive or share: copy, then remove the original.
    fs.copyFileSync(src, dest);
    fs.rmSync(src, { force: true });
  }
}

async function runOne(row) {
  const work = path.join(WORK_DIR, String(row.id));
  fs.mkdirSync(work, { recursive: true });
  const { path: bin } = await ytdlp();
  const args = [
    ...commonArgs(),
    '-f', formatFor(getSetting('maxHeight', 1080)),
    '--merge-output-format', 'mp4',
    '--remux-video', 'mp4',
    '--embed-thumbnail', '--convert-thumbnails', 'jpg',
    '--continue', '--newline', '--no-mtime',
    '--progress-template', 'download:MVF %(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s',
    '-o', path.join(work, 'video.%(ext)s'),
    row.url,
  ];
  setRow(row.id, { status: 'downloading', error: null });
  const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  current = { id: row.id, child, stopAs: null };
  let errText = '';
  let pass = 0;
  let lastPct = -1;
  child.stdout.on('data', (buf) => {
    for (const line of String(buf).split('\n')) {
      const m = line.match(/^MVF\s+([\d.]+)%\|([^|]*)\|(.*)$/);
      if (!m) continue;
      let pct = parseFloat(m[1]);
      // Video and sound come down one after the other: show them as one bar.
      if (pct < lastPct - 50) pass++;
      lastPct = pct;
      pct = pass === 0 ? pct * 0.85 : 85 + Math.min(pct, 100) * 0.13;
      setRow(row.id, { progress: Math.min(98, Math.round(pct * 10) / 10), speed: m[2].trim(), eta: m[3].trim() });
    }
  });
  child.stderr.on('data', (buf) => {
    errText += String(buf);
    if (errText.length > 20000) errText = errText.slice(-20000);
  });
  const code = await new Promise((resolve) => child.on('close', resolve));
  const stopAs = current && current.stopAs;
  current = null;

  if (stopAs === 'paused') return setRow(row.id, { status: 'paused', speed: null, eta: null });
  if (stopAs === 'cancelled') {
    fs.rmSync(work, { recursive: true, force: true });
    return setRow(row.id, { status: 'cancelled', speed: null, eta: null });
  }
  if (code !== 0) {
    const msg = errText.split('\n').filter((l) => l.includes('ERROR')).pop() || errText.trim().split('\n').pop() || `yt-dlp stopped (${code})`;
    return setRow(row.id, { status: 'failed', error: msg.replace(/^ERROR:\s*/, '').slice(0, 500), speed: null, eta: null });
  }

  try {
    const made = fs.readdirSync(work).find((f) => /^video\.(mp4|m4v|mkv|webm)$/i.test(f));
    if (!made) throw new Error('yt-dlp finished but no video file was made');
    setRow(row.id, { status: 'finishing', progress: 99, speed: null, eta: null });
    const tagged = path.join(work, 'tagged.mp4');
    await tagFile(path.join(work, made), tagged, row);
    // A better copy: the old file is kept in _Replaced (same artist folder inside it), never deleted.
    if (row.replace_path) keepOldCopy(row.replace_path);
    const { dir, file } = targetPath(row.artist, row.title);
    fs.mkdirSync(dir, { recursive: true });
    moveFile(tagged, file);
    fs.rmSync(work, { recursive: true, force: true });
    const height = await addVideo(file);
    setRow(row.id, { status: 'done', progress: 100, filepath: file, height, finished_at: new Date().toISOString() });
    writePlaylist();
    db.prepare('DELETE FROM best_matches WHERE match_key = ?').run(matchKey(row.artist, row.title));
  } catch (err) {
    setRow(row.id, { status: 'failed', error: err.message.slice(0, 500) });
  }
  return undefined;
}

let busy = false;
async function pump() {
  if (busy) return;
  busy = true;
  try {
    for (;;) {
      const row = db.prepare("SELECT * FROM downloads WHERE status = 'queued' ORDER BY id LIMIT 1").get();
      if (!row) break;
      try {
        await runOne(row);
      } catch (err) {
        setRow(row.id, { status: 'failed', error: err.message.slice(0, 500) });
      }
    }
  } finally {
    busy = false;
  }
}

function enqueue(item) {
  const info = db.prepare(`
    INSERT INTO downloads (artist, title, year, genre, video_id, url, source_title, replace_path)
    VALUES (@artist, @title, @year, @genre, @video_id, @url, @source_title, @replace_path)`).run({
    replace_path: item.replacePath || null,
    artist: item.artist, title: item.title, year: item.year || null, genre: item.genre || null,
    video_id: item.videoId, url: `https://www.youtube.com/watch?v=${item.videoId}`, source_title: item.sourceTitle || null,
  });
  setImmediate(pump);
  return info.lastInsertRowid;
}

function stop(id, as) {
  if (current && current.id === id) {
    current.stopAs = as;
    current.child.kill('SIGTERM');
    return true;
  }
  const row = db.prepare('SELECT status FROM downloads WHERE id = ?').get(id);
  if (!row) return false;
  if (as === 'cancelled') {
    fs.rmSync(path.join(WORK_DIR, String(id)), { recursive: true, force: true });
    setRow(id, { status: 'cancelled' });
  } else if (row.status === 'queued') setRow(id, { status: 'paused' });
  return true;
}

function resume(id) {
  setRow(id, { status: 'queued', error: null });
  setImmediate(pump);
}

// After a restart, anything that was mid-download goes back in the queue (it carries on from
// where it got to).
function start() {
  db.prepare("UPDATE downloads SET status = 'queued' WHERE status IN ('downloading', 'finishing')").run();
  setImmediate(pump);
}

module.exports = { enqueue, stop, resume, start, pump, safeName, targetPath, writePlaylist };
