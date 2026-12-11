// Works out whether a song and a music video are the same thing, even when the names are
// written a little differently ("The Beatles" / "Beatles", "Don't Stop Me Now (Remastered 2011)" /
// "Don't Stop Me Now", "Simon & Garfunkel" / "Simon and Garfunkel").

// Bits in brackets that only describe the version or the upload, not the song.
const NOISE_IN_BRACKETS =
  /\s*[([{][^)\]}]*(remaster|official|video|audio|lyric|hd|hq|4k|1080p|720p|single|edit|version|mono|stereo|explicit|clean|bonus|deluxe|live|mix)[^)\]}]*[)\]}]/gi;

function stripAccents(s) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '');
}

// "Artist feat. Someone" -> "Artist"; "Artist ft. Someone", "Artist featuring Someone" too.
function mainArtist(artist) {
  return String(artist || '')
    .split(/\s+(?:feat\.?|ft\.?|featuring|with|vs\.?|x)\s+/i)[0]
    .split(/\s*[;/]\s*/)[0]
    .trim();
}

function normaliseArtist(artist) {
  let s = stripAccents(mainArtist(artist)).toLowerCase();
  s = s.replace(/&/g, ' and ').replace(/\+/g, ' and ');
  s = s.replace(/^the\s+/, '').replace(/,\s*the$/, '');
  return s.replace(/[^a-z0-9]+/g, '');
}

function normaliseTitle(title) {
  let s = stripAccents(String(title || ''));
  s = s.replace(NOISE_IN_BRACKETS, '');
  // Drop a "feat." part from the title as well: "Song (feat. X)", "Song ft X".
  s = s.replace(/\s*[([]?\s*(?:feat\.?|ft\.?|featuring)\s+[^)\]]*[)\]]?/gi, '');
  // " - Remastered 2011", " - Single Version" and the like after a dash.
  s = s.replace(/\s+-\s+.*(remaster|version|edit|mix|mono|stereo|live).*$/i, '');
  s = s.toLowerCase().replace(/&/g, ' and ');
  return s.replace(/[^a-z0-9]+/g, '');
}

function matchKey(artist, title) {
  return `${normaliseArtist(artist)}|${normaliseTitle(title)}`;
}

// "Artist - Title.mp4" in an "Artist" folder -> { artist, title }. The folder name is the artist,
// and a repeated "Artist - " at the start of the file name is dropped (as Music Video Cataloguer
// does). Files straight in the top folder are read as "Artist - Title".
function parseVideoName(folderArtist, filename) {
  const base = filename.replace(/\.[^.]+$/, '');
  if (folderArtist) {
    const prefix = `${folderArtist} - `;
    if (base.toLowerCase().startsWith(prefix.toLowerCase())) {
      return { artist: folderArtist, title: base.slice(prefix.length).trim() };
    }
    const dash = base.indexOf(' - ');
    if (dash > 0 && normaliseArtist(base.slice(0, dash)) === normaliseArtist(folderArtist)) {
      return { artist: folderArtist, title: base.slice(dash + 3).trim() };
    }
    return { artist: folderArtist, title: base.trim() };
  }
  const dash = base.indexOf(' - ');
  if (dash > 0) return { artist: base.slice(0, dash).trim(), title: base.slice(dash + 3).trim() };
  return { artist: '', title: base.trim() };
}

module.exports = { matchKey, normaliseArtist, normaliseTitle, mainArtist, parseVideoName };
