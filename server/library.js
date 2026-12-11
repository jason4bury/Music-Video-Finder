// Joins the song list to the video list: one entry per song (the same song on several albums is
// counted once), marked Have, Missing or Not wanted.
const { db } = require('./db');

// Below this picture height a video you have counts as low quality, worth a better copy.
const LOW_HEIGHT = 720;

function videoIndex() {
  const exact = new Map(); // match key -> [videos]
  const byTitle = new Map(); // title part of the key -> [videos with their artist part]
  for (const v of db.prepare('SELECT match_key, filepath, height FROM videos').all()) {
    const entry = { path: v.filepath, height: v.height };
    if (!exact.has(v.match_key)) exact.set(v.match_key, []);
    exact.get(v.match_key).push(entry);
    const [a, t] = v.match_key.split('|');
    if (!t) continue;
    if (!byTitle.has(t)) byTitle.set(t, []);
    byTitle.get(t).push({ ...entry, artist: a });
  }
  return { exact, byTitle };
}

// The video you have for a song (the sharpest, if there are several), or null. Same title, and
// one artist name contains the other ("Prince" / "Prince and the Revolution"), counts too.
function findVideo(index, key) {
  let found = index.exact.get(key) || [];
  if (!found.length) {
    const [a, t] = key.split('|');
    if (t && a) found = (index.byTitle.get(t) || []).filter((v) => v.artist && (v.artist.includes(a) || a.includes(v.artist)));
  }
  if (!found.length) return null;
  return found.reduce((best, v) => ((v.height || 0) > (best.height || 0) ? v : best));
}

function songList() {
  const index = videoIndex();
  const notWanted = new Set(db.prepare('SELECT match_key FROM not_wanted').all().map((r) => r.match_key));
  const best = new Map(db.prepare('SELECT * FROM best_matches').all().map((r) => [r.match_key, r]));
  const active = new Map(
    db.prepare("SELECT artist, title, status, progress FROM downloads WHERE status IN ('queued','downloading','finishing','paused','failed') ORDER BY id")
      .all().map((r) => [`${r.artist}\u0000${r.title}`.toLowerCase(), r])
  );
  const songs = new Map();
  for (const s of db.prepare('SELECT * FROM songs ORDER BY artist COLLATE NOCASE, title COLLATE NOCASE').all()) {
    const prev = songs.get(s.match_key);
    if (prev) {
      prev.copies++;
      if (s.year && (!prev.year || s.year < prev.year)) prev.year = s.year;
      if (!prev.genre && s.genre) prev.genre = s.genre;
      continue;
    }
    const video = findVideo(index, s.match_key);
    const status = notWanted.has(s.match_key) ? 'notwanted' : video ? 'have' : 'missing';
    const b = best.get(s.match_key);
    const dl = active.get(`${s.artist}\u0000${s.title}`.toLowerCase());
    songs.set(s.match_key, {
      id: s.id,
      key: s.match_key,
      artist: s.artist,
      title: s.title,
      album: s.album,
      year: s.year,
      genre: s.genre,
      copies: 1,
      status,
      video: video ? { path: video.path, height: video.height || null } : null,
      lowQuality: Boolean(video && video.height && video.height < LOW_HEIGHT),
      best: b
        ? { videoId: b.video_id, url: b.url, title: b.title, channel: b.channel, duration: b.duration, thumbnail: b.thumbnail, score: b.score, height: b.height, labels: JSON.parse(b.labels || '[]') }
        : null,
      download: dl ? { status: dl.status, progress: dl.progress } : null,
    });
  }
  return [...songs.values()];
}

// A video you have that is below 720p, with a sharper one found online.
function isBetter(s) {
  return Boolean(s.status === 'have' && s.lowQuality && s.best && s.best.height && s.best.height >= LOW_HEIGHT && s.best.height > (s.video.height || 0));
}

function decadeOf(year) {
  return year ? Math.floor(year / 10) * 10 : null;
}

function filterSongs(list, q) {
  const text = String(q.q || '').trim().toLowerCase();
  const artist = String(q.artist || '').trim().toLowerCase();
  const decade = q.decade ? parseInt(q.decade, 10) : null;
  const year = q.year ? parseInt(q.year, 10) : null;
  const genre = String(q.genre || '').trim().toLowerCase();
  const show = q.show || 'missing';
  return list.filter((s) => {
    if (show === 'missing' && s.status !== 'missing') return false;
    if (show === 'have' && s.status !== 'have') return false;
    if (show === 'notwanted' && s.status !== 'notwanted') return false;
    if (show === 'found' && !(s.status === 'missing' && s.best)) return false;
    if (show === 'lowq' && !(s.status === 'have' && s.lowQuality)) return false;
    if (show === 'better' && !isBetter(s)) return false;
    if (artist && s.artist.toLowerCase() !== artist) return false;
    if (decade === -1 ? s.year : decade && decadeOf(s.year) !== decade) return false;
    if (year && s.year !== year) return false;
    if (genre && String(s.genre || '').toLowerCase() !== genre) return false;
    if (text && !`${s.artist} ${s.title} ${s.album || ''}`.toLowerCase().includes(text)) return false;
    return true;
  });
}

function facets(list) {
  const decades = new Map();
  const genres = new Map();
  for (const s of list) {
    const d = decadeOf(s.year) ?? -1;
    const e = decades.get(d) || { decade: d, songs: 0, missing: 0 };
    e.songs++;
    if (s.status === 'missing') e.missing++;
    decades.set(d, e);
    if (s.genre) genres.set(s.genre, (genres.get(s.genre) || 0) + 1);
  }
  return {
    decades: [...decades.values()].sort((a, b) => a.decade - b.decade),
    genres: [...genres.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([name, songs]) => ({ name, songs })),
  };
}

function artistSummary(list) {
  const map = new Map();
  for (const s of list) {
    const k = s.artist.toLowerCase();
    const e = map.get(k) || { artist: s.artist, songs: 0, have: 0, missing: 0, notWanted: 0 };
    e.songs++;
    if (s.status === 'have') e.have++;
    else if (s.status === 'missing') e.missing++;
    else e.notWanted++;
    map.set(k, e);
  }
  return [...map.values()].sort((a, b) => a.artist.localeCompare(b.artist, undefined, { sensitivity: 'base' }));
}

module.exports = { songList, filterSongs, facets, artistSummary, isBetter, findVideo, videoIndex, LOW_HEIGHT };
