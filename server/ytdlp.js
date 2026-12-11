const { spawn, execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const { DATA_DIR, db } = require('./db');
const { normaliseArtist, normaliseTitle, mainArtist } = require('./match');

// yt-dlp comes in the Docker image. "Update yt-dlp" puts a newer copy in the data folder, which
// is then used instead, so an update survives a container restart without a new image.
const IMAGE_YTDLP = process.env.YTDLP_PATH || 'yt-dlp';
const DATA_BIN = path.join(DATA_DIR, 'bin');
const DATA_YTDLP = path.join(DATA_BIN, 'yt-dlp');
const COOKIES = path.join(DATA_DIR, 'cookies.txt');

let chosen = null; // { path, version }

function run(bin, args, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const msg = String(stderr || err.message).trim().split('\n').filter((l) => /ERROR|error/.test(l)).pop();
        reject(new Error(msg || err.message));
      } else resolve(stdout);
    });
  });
}

async function versionOf(bin) {
  try {
    return (await run(bin, ['--version'], 15000)).trim();
  } catch {
    return null;
  }
}

// Picks the newer of the image's yt-dlp and the updated copy in the data folder.
async function pickYtdlp() {
  const imageVer = await versionOf(IMAGE_YTDLP);
  const dataVer = fs.existsSync(DATA_YTDLP) ? await versionOf(DATA_YTDLP) : null;
  if (dataVer && (!imageVer || dataVer > imageVer)) chosen = { path: DATA_YTDLP, version: dataVer };
  else chosen = { path: IMAGE_YTDLP, version: imageVer };
  return chosen;
}

async function ytdlp() {
  if (!chosen) await pickYtdlp();
  return chosen;
}

// Settings every yt-dlp run shares.
function commonArgs() {
  const args = ['--no-warnings', '--no-playlist', '--ignore-config'];
  if (fs.existsSync(COOKIES)) args.push('--cookies', COOKIES);
  return args;
}

// Downloads the newest yt-dlp into the data folder. YouTube changes often, and an old yt-dlp is
// the usual reason searches or downloads stop working.
async function updateYtdlp() {
  fs.mkdirSync(DATA_BIN, { recursive: true });
  const arch = process.arch === 'arm64' ? 'yt-dlp_linux_aarch64' : 'yt-dlp_linux';
  const url = `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${arch}`;
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`download failed (${res.status})`);
  const tmp = `${DATA_YTDLP}.new`;
  fs.writeFileSync(tmp, Buffer.from(await res.arrayBuffer()));
  fs.chmodSync(tmp, 0o755);
  const ver = await versionOf(tmp);
  if (!ver) {
    fs.rmSync(tmp, { force: true });
    throw new Error("the new yt-dlp wouldn't run");
  }
  fs.renameSync(tmp, DATA_YTDLP);
  chosen = null;
  return pickYtdlp();
}

// Words in a video's title that mean it isn't the proper music video. Each has its own tick box.
const KINDS = {
  lyric: /\blyrics?\b|\blyric video\b/i,
  live: /\blive\b|\bconcert\b|\bsession\b|\bunplugged\b|\btour\b|\bperformance\b/i,
  cover: /\bcover\b|\btribute\b|\bkaraoke\b|\binstrumental\b|\bpiano version\b|\bacoustic cover\b/i,
  audio: /\bofficial audio\b|\baudio only\b|\(audio\)|\bvisuali[sz]er\b|\bfull album\b/i,
  remix: /\bremix\b|\bextended\b|\bsped up\b|\bslowed\b|\bnightcore\b|\b8d\b/i,
  reaction: /\breact(ion|s|ing)?\b|\breview\b|\bbehind the scenes\b|\bmaking of\b|\btutorial\b|\blesson\b|\bfirst time hearing\b|\bnever heard\b|\bvocal coach\b/i,
};

// Scores one search result for a song. Higher is better; labels say why.
function scoreResult(entry, artist, title) {
  const t = String(entry.title || '');
  const ch = String(entry.channel || entry.uploader || '');
  const labels = [];
  let score = 0;
  const nArtist = normaliseArtist(artist);
  const nTitle = normaliseTitle(title);
  const flat = (x) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '');
  const nT = flat(t);
  const nCh = flat(ch).replace(/^the/, '');

  if (nTitle && nT.includes(nTitle)) score += 30;
  else score -= 40;
  if (nArtist && (nT.includes(nArtist) || nCh.includes(nArtist))) score += 20;
  else score -= 20;

  if (/\bofficial\b[^|]{0,30}\bvideo\b/i.test(t)) {
    score += 30;
    labels.push('Official video');
  } else if (/\(official\)|\[official\]/i.test(t)) score += 15;
  if (/vevo$/i.test(ch)) {
    score += 25;
    labels.push('VEVO');
  } else if (nArtist && nCh.replace(/official|music|tv|vevo/g, '') === nArtist) {
    score += 20;
    labels.push("Artist's channel");
  }
  if (/ - topic$/i.test(ch)) {
    score -= 40;
    labels.push('Audio only');
  }
  // Fan-made "improved" copies (stretched up to 4K, frames made up, coloured in) come after the real thing.
  if (/up-?scaled?|upscale|\bai\b|\b(50|60) ?fps\b|colou?ri[sz]ed|restored by|enhanced/i.test(t)) {
    score -= 30;
    labels.push('Fan-made copy');
  } else if (/remaster(ed)?|\b4k\b|\bhd\b|1080p/i.test(t)) score += 5;

  for (const [kind, re] of Object.entries(KINDS)) {
    // Only count a kind word that isn't part of the song's own title ("Live Forever", "Cover Me").
    if (re.test(t) && !re.test(title)) {
      score -= 35;
      labels.push(kind[0].toUpperCase() + kind.slice(1));
      entry.kinds = (entry.kinds || []).concat(kind);
    }
  }

  // Extra words (Alternate Version, Kenlou Mix, with Commentary...) make it less likely to be the
  // plain video for the song.
  let extra = nT.replace(nTitle, '').replace(nArtist, '');
  for (const w of ['officialmusicvideo', 'officialvideo', 'official', 'musicvideo', 'video', 'remastered', 'remaster', 'hd', '4k', 'the', 'and']) extra = extra.replace(w, '');
  extra = extra.replace(/\d{4}/g, '');
  if (extra.length > 4) score -= Math.min(20, extra.length);

  const d = Number(entry.duration) || 0;
  if (d && (d < 90 || d > 900)) {
    score -= 25;
    labels.push(d < 90 ? 'Very short' : 'Very long');
  }
  const views = Number(entry.view_count) || 0;
  if (views > 10000000) score += 10;
  else if (views > 1000000) score += 5;
  return { score, labels };
}

function thumbOf(entry) {
  if (entry.id) return `https://i.ytimg.com/vi/${entry.id}/mqdefault.jpg`;
  const th = Array.isArray(entry.thumbnails) ? entry.thumbnails : [];
  return th.length ? th[th.length - 1].url : null;
}

// Searches YouTube. With artist and title it ranks the results as music videos for that song;
// with only free text it returns them in YouTube's order. include = kinds to keep (lyric, live...).
async function search({ artist = '', title = '', text = '', include = [], count = 15, qualityCheck = 4 }) {
  const { path: bin } = await ytdlp();
  const query = text || `${mainArtist(artist)} ${title} official video`;
  const out = await run(bin, [...commonArgs(), '--flat-playlist', '-J', `ytsearch${count}:${query}`], 90000);
  const json = JSON.parse(out);
  const entries = (json.entries || []).filter((e) => e && e.id && (!e._type || e._type === 'url'));
  const ranked = entries.map((e) => {
    const r = artist && title ? scoreResult(e, artist, title) : { score: 0, labels: [] };
    return {
      videoId: e.id,
      url: `https://www.youtube.com/watch?v=${e.id}`,
      title: e.title || '',
      channel: e.channel || e.uploader || '',
      duration: e.duration || null,
      views: e.view_count || null,
      thumbnail: thumbOf(e),
      score: r.score,
      labels: r.labels,
      kinds: e.kinds || [],
      height: cachedHeight(e.id),
    };
  });
  const kept = ranked.filter((r) => r.kinds.every((k) => include.includes(k)));
  const hidden = ranked.length - kept.length;
  if (artist && title) {
    kept.sort((a, b) => b.score - a.score);
    // Picture quality counts too: look it up for the front runners and rank them again, so a
    // sharp official upload beats a fuzzy one.
    await Promise.all(kept.slice(0, qualityCheck).map(async (r) => {
      try {
        r.height = await bestHeight(r.videoId);
      } catch {
        // quality unknown: ranked on the rest
      }
    }));
    for (const r of kept) {
      if (!r.height) continue;
      if (r.height >= 1080) r.score += 25;
      else if (r.height >= 720) r.score += 10;
      else if (r.height < 480) r.score -= 25;
    }
    kept.sort((a, b) => b.score - a.score);
  }
  return { results: kept, hidden, query };
}

function cachedHeight(videoId) {
  const row = db.prepare('SELECT height FROM quality_cache WHERE video_id = ?').get(videoId);
  return row ? row.height : null;
}

// Best picture height a video is available in (2160, 1080, 720...). Takes a few seconds, so the
// page asks for it one result at a time and it is remembered.
async function bestHeight(videoId) {
  const cached = cachedHeight(videoId);
  if (cached) return cached;
  const { path: bin } = await ytdlp();
  const out = await run(bin, [...commonArgs(), '-J', '--skip-download', `https://www.youtube.com/watch?v=${videoId}`], 90000);
  const json = JSON.parse(out);
  const heights = (json.formats || []).map((f) => Number(f.height) || 0).filter((h) => h > 0);
  const best = heights.length ? Math.max(...heights) : 0;
  db.prepare('INSERT OR REPLACE INTO quality_cache (video_id, height) VALUES (?, ?)').run(videoId, best);
  return best;
}

module.exports = { ytdlp, pickYtdlp, updateYtdlp, search, bestHeight, commonArgs, scoreResult, spawn, COOKIES };
