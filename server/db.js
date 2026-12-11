const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
// Each download is made in its own folder here, then moved into the music video folder once it
// is finished, so a half-done file never shows up in the library.
const WORK_DIR = path.join(DATA_DIR, 'downloads');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(WORK_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, 'finder.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  -- One row per song file in the music folder, read from its tags.
  CREATE TABLE IF NOT EXISTS songs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    filepath TEXT NOT NULL UNIQUE,
    artist TEXT NOT NULL,
    title TEXT NOT NULL,
    album TEXT,
    year INTEGER,
    genre TEXT,
    match_key TEXT NOT NULL,
    file_mtime TEXT
  );

  -- One row per music video file already in the music video folder.
  CREATE TABLE IF NOT EXISTS videos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    filepath TEXT NOT NULL UNIQUE,
    artist TEXT NOT NULL,
    title TEXT NOT NULL,
    match_key TEXT NOT NULL,
    file_mtime TEXT
  );

  -- Songs you don't want a video for, kept by match key so they survive a rescan.
  CREATE TABLE IF NOT EXISTS not_wanted (
    match_key TEXT PRIMARY KEY,
    artist TEXT NOT NULL,
    title TEXT NOT NULL,
    added_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- The best online match found for a song by "Find matches", waiting for you to tick it.
  CREATE TABLE IF NOT EXISTS best_matches (
    match_key TEXT PRIMARY KEY,
    video_id TEXT NOT NULL,
    url TEXT NOT NULL,
    title TEXT NOT NULL,
    channel TEXT,
    duration REAL,
    thumbnail TEXT,
    score INTEGER NOT NULL,
    labels TEXT,
    found_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- The download queue.
  CREATE TABLE IF NOT EXISTS downloads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    artist TEXT NOT NULL,
    title TEXT NOT NULL,
    year INTEGER,
    genre TEXT,
    video_id TEXT NOT NULL,
    url TEXT NOT NULL,
    source_title TEXT,
    status TEXT NOT NULL DEFAULT 'queued',
    progress REAL NOT NULL DEFAULT 0,
    speed TEXT,
    eta TEXT,
    error TEXT,
    filepath TEXT,
    height INTEGER,
    added_at TEXT NOT NULL DEFAULT (datetime('now')),
    finished_at TEXT
  );

  -- Picture quality found for an online video, so it isn't looked up twice.
  CREATE TABLE IF NOT EXISTS quality_cache (
    video_id TEXT PRIMARY KEY,
    height INTEGER,
    checked_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- New official videos from your artists, found by the weekly check.
  CREATE TABLE IF NOT EXISTS new_videos (
    video_id TEXT PRIMARY KEY,
    artist TEXT NOT NULL,
    title TEXT NOT NULL,
    source_title TEXT NOT NULL,
    channel TEXT,
    duration REAL,
    thumbnail TEXT,
    found_at TEXT NOT NULL DEFAULT (datetime('now')),
    hidden INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS sessions (
    sid TEXT PRIMARY KEY,
    expires INTEGER,
    data TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_songs_key ON songs(match_key);
  CREATE INDEX IF NOT EXISTS idx_songs_artist ON songs(artist);
  CREATE INDEX IF NOT EXISTS idx_videos_key ON videos(match_key);
  CREATE INDEX IF NOT EXISTS idx_downloads_status ON downloads(status);
`);

// Columns added while building v1.00; older test databases get them on start.
function addColumn(table, column, type) {
  const cols = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
  if (!cols.has(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
}
addColumn('videos', 'height', 'INTEGER');
addColumn('best_matches', 'height', 'INTEGER');
addColumn('downloads', 'replace_path', 'TEXT');

function getSetting(key, fallback) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  if (!row) return fallback;
  try {
    return JSON.parse(row.value);
  } catch {
    return fallback;
  }
}

function setSetting(key, value) {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, JSON.stringify(value));
}

module.exports = { db, DATA_DIR, WORK_DIR, getSetting, setSetting };
