const express = require('express');
const fs = require('fs');
const { db, getSetting, setSetting } = require('../db');
const { scanAll, scanState } = require('../scanner');
const { songList, filterSongs, facets, artistSummary, isBetter } = require('../library');
const newVideos = require('../newvideos');
const { search, bestHeight, ytdlp, updateYtdlp, COOKIES } = require('../ytdlp');
const { findAll, stopFinding, finderState } = require('../finder');
const downloader = require('../downloader');
const { matchKey } = require('../match');

const router = express.Router();
const KINDS = ['lyric', 'live', 'cover', 'audio', 'remix', 'reaction'];
const HEIGHTS = [360, 480, 720, 1080, 1440, 2160];

function wrap(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

function settings() {
  return {
    maxHeight: getSetting('maxHeight', 1080),
    include: getSetting('include', []),
    weeklyCheck: getSetting('weeklyCheck', true),
  };
}

router.get('/status', wrap(async (_req, res) => {
  const counts = db.prepare('SELECT status, COUNT(*) n FROM downloads GROUP BY status').all();
  const y = await ytdlp();
  res.json({
    scan: scanState(),
    finder: finderState(),
    downloads: Object.fromEntries(counts.map((c) => [c.status, c.n])),
    // The one being downloaded now, for the bar under the top bar.
    current: db.prepare("SELECT artist, title, status, progress, speed, eta FROM downloads WHERE status IN ('downloading','finishing') ORDER BY id LIMIT 1").get() || null,
    ytdlp: y.version,
    newVideos: newVideos.count(),
    newCheck: newVideos.checkState(),
    cookies: fs.existsSync(COOKIES),
  });
}));

router.post('/scan', (_req, res) => {
  scanAll();
  res.json({ ok: true });
});

router.get('/songs', (req, res) => {
  const all = songList();
  const list = filterSongs(all, req.query);
  const limit = Math.min(500, parseInt(req.query.limit, 10) || 200);
  const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
  const totals = { songs: all.length, have: 0, missing: 0, notwanted: 0, found: 0, lowq: 0, better: 0 };
  for (const s of all) {
    totals[s.status]++;
    if (s.status === 'missing' && s.best) totals.found++;
    if (s.status === 'have' && s.lowQuality) totals.lowq++;
    if (isBetter(s)) totals.better++;
  }
  res.json({ total: list.length, totals, songs: list.slice(offset, offset + limit) });
});

router.get('/facets', (req, res) => {
  res.json(facets(songList()));
});

router.get('/artists', (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  let rows = artistSummary(songList());
  if (q) rows = rows.filter((r) => r.artist.toLowerCase().includes(q));
  if (req.query.sort === 'missing') rows.sort((a, b) => b.missing - a.missing);
  res.json({ artists: rows });
});

router.get('/search', wrap(async (req, res) => {
  const artist = String(req.query.artist || '').trim();
  const title = String(req.query.title || '').trim();
  const text = String(req.query.text || '').trim();
  if (!text && !(artist && title)) return res.status(400).json({ error: 'Type something to search for' });
  const include = String(req.query.include || '').split(',').filter((k) => KINDS.includes(k));
  try {
    res.json(await search({ artist, title, text, include, count: 15 }));
  } catch (err) {
    res.status(502).json({ error: `Search didn't work: ${err.message}` });
  }
  return undefined;
}));

router.get('/quality/:videoId', wrap(async (req, res) => {
  if (!/^[\w-]{6,20}$/.test(req.params.videoId)) return res.status(400).json({ error: 'bad video id' });
  try {
    res.json({ height: await bestHeight(req.params.videoId) });
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
  return undefined;
}));

// Not wanted: by artist and title, so it still applies if the file is moved or retagged.
router.post('/not-wanted', (req, res) => {
  const items = Array.isArray(req.body.items) ? req.body.items : [req.body];
  const add = db.prepare('INSERT OR IGNORE INTO not_wanted (match_key, artist, title) VALUES (?, ?, ?)');
  for (const it of items) if (it.artist && it.title) add.run(matchKey(it.artist, it.title), it.artist, it.title);
  res.json({ ok: true });
});

router.delete('/not-wanted', (req, res) => {
  const items = Array.isArray(req.body.items) ? req.body.items : [req.body];
  const del = db.prepare('DELETE FROM not_wanted WHERE match_key = ?');
  for (const it of items) if (it.artist && it.title) del.run(matchKey(it.artist, it.title));
  res.json({ ok: true });
});

// Find matches for the songs on screen (the same filters as the song list), missing ones only.
router.post('/find', (req, res) => {
  if (finderState().running) return res.status(409).json({ error: 'Already finding matches' });
  // Missing songs, or with Show "below 720p", the videos you have that could be sharper.
  const show = req.body.show === 'lowq' || req.body.show === 'better' ? 'lowq' : 'missing';
  const list = filterSongs(songList(), { ...req.body, show }).filter((s) => req.body.again || !s.best);
  const max = Math.min(2000, parseInt(req.body.max, 10) || 1000);
  findAll(list.slice(0, max));
  return res.json({ ok: true, songs: Math.min(list.length, max) });
});

router.post('/find/stop', (_req, res) => {
  stopFinding();
  res.json({ ok: true });
});

// "Use as match": keeps a result you picked as the song's match, to download later.
router.post('/best', (req, res) => {
  const { artist, title, result: r } = req.body || {};
  if (!artist || !title || !r || !/^[\w-]{6,20}$/.test(String(r.videoId || ''))) return res.status(400).json({ error: 'Missing details' });
  db.prepare(`INSERT OR REPLACE INTO best_matches (match_key, video_id, url, title, channel, duration, thumbnail, score, labels, height)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(matchKey(artist, title), r.videoId, `https://www.youtube.com/watch?v=${r.videoId}`,
    String(r.title || ''), String(r.channel || ''), Number(r.duration) || null, `https://i.ytimg.com/vi/${r.videoId}/mqdefault.jpg`,
    100, JSON.stringify(['Picked by you']), parseInt(r.height, 10) || null);
  return res.json({ ok: true });
});

router.delete('/best/:key', (req, res) => {
  db.prepare('DELETE FROM best_matches WHERE match_key = ?').run(req.params.key);
  res.json({ ok: true });
});

router.get('/downloads', (_req, res) => {
  const rows = db.prepare(`SELECT * FROM downloads ORDER BY
    CASE status WHEN 'downloading' THEN 0 WHEN 'finishing' THEN 0 WHEN 'queued' THEN 1 WHEN 'paused' THEN 2 WHEN 'failed' THEN 3 ELSE 4 END,
    CASE WHEN status IN ('done','cancelled') THEN -id ELSE id END LIMIT 500`).all();
  res.json({ downloads: rows });
});

router.post('/downloads', (req, res) => {
  const items = Array.isArray(req.body.items) ? req.body.items : [];
  const ids = [];
  const busy = db.prepare("SELECT id FROM downloads WHERE video_id = ? AND status IN ('queued','downloading','finishing','paused')");
  for (const it of items) {
    if (!it.artist || !it.title || !/^[\w-]{6,20}$/.test(String(it.videoId || ''))) continue;
    if (busy.get(it.videoId)) continue; // already in the queue
    // A better copy may only replace a video the app knows is in the music video folder.
    const replacePath = it.replacePath && db.prepare('SELECT filepath FROM videos WHERE filepath = ?').get(it.replacePath) ? it.replacePath : null;
    ids.push(downloader.enqueue({ ...it, replacePath }));
  }
  res.json({ ok: true, added: ids.length });
});

router.post('/downloads/:id/:action', (req, res) => {
  const id = parseInt(req.params.id, 10);
  const action = req.params.action;
  if (action === 'pause') downloader.stop(id, 'paused');
  else if (action === 'cancel') downloader.stop(id, 'cancelled');
  else if (action === 'resume' || action === 'retry') downloader.resume(id);
  else return res.status(400).json({ error: 'unknown action' });
  return res.json({ ok: true });
});

router.post('/downloads-clear', (_req, res) => {
  db.prepare("DELETE FROM downloads WHERE status IN ('done','cancelled')").run();
  res.json({ ok: true });
});

// New videos from your artists (the weekly check).
router.get('/new-videos', (_req, res) => {
  res.json({ videos: newVideos.list(), state: newVideos.checkState() });
});

router.post('/new-videos/check', (_req, res) => {
  if (!newVideos.checkNow()) return res.status(409).json({ error: 'Already checking' });
  return res.json({ ok: true });
});

router.post('/new-videos/stop', (_req, res) => {
  newVideos.stopCheck();
  res.json({ ok: true });
});

router.post('/new-videos/:videoId/hide', (req, res) => {
  newVideos.hide(req.params.videoId, req.body && req.body.hidden !== false);
  res.json({ ok: true });
});

router.get('/settings', (_req, res) => res.json(settings()));

router.put('/settings', (req, res) => {
  const b = req.body || {};
  if (b.maxHeight !== undefined) {
    const h = parseInt(b.maxHeight, 10);
    if (!HEIGHTS.includes(h)) return res.status(400).json({ error: 'Pick 360, 480, 720, 1080, 1440 or 2160' });
    setSetting('maxHeight', h);
  }
  if (Array.isArray(b.include)) setSetting('include', b.include.filter((k) => KINDS.includes(k)));
  if (typeof b.weeklyCheck === 'boolean') setSetting('weeklyCheck', b.weeklyCheck);
  return res.json(settings());
});

// cookies.txt: lets yt-dlp see videos YouTube only shows when signed in. Kept in the data folder,
// readable by the app only.
router.post('/cookies', express.text({ type: '*/*', limit: '2mb' }), (req, res) => {
  const text = String(req.body || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const first = text.split('\n', 1)[0].trim();
  const looksRight = /^# (Netscape )?HTTP Cookie File/i.test(first) ||
    text.split('\n').some((l) => !l.startsWith('#') && l.split('\t').length === 7);
  if (!looksRight) {
    return res.status(400).json({ error: "That doesn't look like a cookies.txt file (Netscape format). Export it again with one of the add-ons in Settings." });
  }
  if (!/youtube\.com/i.test(text)) {
    return res.status(400).json({ error: 'That cookies.txt has no YouTube cookies in it. Export it while on youtube.com.' });
  }
  fs.writeFileSync(COOKIES, text.endsWith('\n') ? text : `${text}\n`, { mode: 0o600 });
  return res.json({ ok: true });
});

router.delete('/cookies', (_req, res) => {
  fs.rmSync(COOKIES, { force: true });
  res.json({ ok: true });
});

router.post('/ytdlp/update', wrap(async (_req, res) => {
  try {
    const y = await updateYtdlp();
    res.json({ ok: true, version: y.version });
  } catch (err) {
    res.status(502).json({ error: `Update didn't work: ${err.message}` });
  }
}));

module.exports = router;
