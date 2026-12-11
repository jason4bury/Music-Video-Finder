// "Find matches": searches online for a batch of missing songs, one after another, and keeps the
// best result for each, so you can look down the list, tick the good ones and download them.
const { db, getSetting } = require('./db');
const { search } = require('./ytdlp');

const state = { running: false, done: 0, total: 0, found: 0, current: '', stopRequested: false };

// Below this a "best" result is too doubtful to suggest.
const MIN_SCORE = 20;

async function findAll(songs) {
  if (state.running) return false;
  Object.assign(state, { running: true, done: 0, total: songs.length, found: 0, current: '', stopRequested: false });
  const save = db.prepare(`
    INSERT OR REPLACE INTO best_matches (match_key, video_id, url, title, channel, duration, thumbnail, score, labels, height)
    VALUES (@key, @videoId, @url, @title, @channel, @duration, @thumbnail, @score, @labels, @height)`);
  (async () => {
    try {
      for (const s of songs) {
        if (state.stopRequested) break;
        state.current = `${s.artist} - ${s.title}`;
        try {
          const { results } = await search({ artist: s.artist, title: s.title, include: getSetting('include', []), count: 10 });
          const top = results[0];
          if (top && top.score >= MIN_SCORE) {
            save.run({ key: s.key, ...top, height: top.height || null, labels: JSON.stringify(top.labels) });
            state.found++;
          }
        } catch (err) {
          console.error(`Find matches: ${state.current}: ${err.message}`);
        }
        state.done++;
        // A short gap between searches, to be polite to YouTube.
        await new Promise((r) => setTimeout(r, 1500));
      }
    } finally {
      state.running = false;
      state.current = '';
    }
  })();
  return true;
}

function stopFinding() {
  state.stopRequested = true;
}

module.exports = { findAll, stopFinding, finderState: () => ({ ...state }) };
