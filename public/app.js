/* Music Video Finder: the web page. Plain JavaScript, no build step. */
(function () {
  'use strict';

  var KINDS = [
    ['lyric', 'Lyric videos'],
    ['live', 'Live versions'],
    ['cover', 'Covers and karaoke'],
    ['audio', 'Audio only'],
    ['remix', 'Remixes'],
    ['reaction', 'Reactions and reviews'],
  ];
  var PAGE = 200;

  var $ = function (id) { return document.getElementById(id); };
  var state = {
    tab: 'songs',
    show: 'missing',
    decade: '',
    artist: '',
    offset: 0,
    songs: [],
    ticked: new Map(), // key -> song
    settings: { maxHeight: 1080, include: [] },
    look: null, // the song open in the Look dialog
    lookResults: [],
    lastFinder: false,
  };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function toast(msg) {
    var t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () { t.hidden = true; }, 3500);
  }

  function api(method, url, body) {
    var opts = { method: method, headers: {} };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    return fetch(url, opts).then(function (r) {
      if (r.status === 401) {
        location.href = '/login';
        throw new Error('Signed out');
      }
      return r.json().catch(function () { return {}; }).then(function (data) {
        if (!r.ok) throw new Error(data.error || 'Something went wrong (' + r.status + ')');
        return data;
      });
    });
  }

  function fmtDur(sec) {
    if (!sec) return '';
    sec = Math.round(sec);
    return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
  }
  function fmtViews(n) {
    if (!n) return '';
    if (n >= 1e9) return (n / 1e9).toFixed(1) + 'bn views';
    if (n >= 1e6) return (n / 1e6).toFixed(1) + 'm views';
    if (n >= 1e3) return Math.round(n / 1e3) + 'k views';
    return n + ' views';
  }
  function qualityName(h) {
    if (!h) return '';
    if (h >= 2160) return '4K';
    if (h >= 1440) return '1440p';
    if (h >= 1080) return '1080p';
    return h + 'p';
  }
  function labelHtml(l) {
    var good = ['Official video', 'VEVO', "Artist's channel", 'Picked by you'].indexOf(l) >= 0;
    return '<span class="label ' + (good ? 'good' : 'bad') + '">' + esc(l) + '</span>';
  }

  /* ---------- Tabs ---------- */
  function showTab(name) {
    state.tab = name;
    document.querySelectorAll('.tab').forEach(function (b) { b.classList.toggle('active', b.dataset.tab === name); });
    document.querySelectorAll('.panel').forEach(function (p) { p.classList.toggle('active', p.id === 'tab-' + name); });
    if (name === 'artists') loadArtists();
    if (name === 'downloads') { loadDownloads(); $('dlBar').hidden = true; } else loadStatus();
    if (name === 'newvids') loadNew();
    if (name === 'search') $('freeQ').focus();
  }
  $('dlBar').addEventListener('click', function () { showTab('downloads'); });
  document.querySelectorAll('.tab').forEach(function (b) {
    b.addEventListener('click', function () { showTab(b.dataset.tab); });
  });

  // Every search box has a Clear button.
  document.querySelectorAll('.clear').forEach(function (b) {
    b.addEventListener('click', function () {
      var input = $(b.dataset.clear);
      input.value = '';
      input.dispatchEvent(new Event('input'));
      input.focus();
    });
  });

  /* ---------- Status ---------- */
  function loadStatus() {
    return api('GET', '/api/status').then(function (s) {
      var scan = s.scan;
      $('scanInfo').innerHTML = !scan.running && scan.warning ? '<span class="warn">' + esc(scan.warning) + '</span>' : '';
      // Progress of reading the folders, with a bar.
      $('readBar').hidden = !scan.running;
      $('topRescanBtn').disabled = $('rescanBtn').disabled = !!scan.running;
      if (scan.running) {
        var pct = scan.total ? Math.floor((scan.done / scan.total) * 100) : 0;
        var what = /video/i.test(scan.stage) ? 'music videos' : 'songs';
        $('readStage').textContent = (scan.stage || 'Reading your folders') + '…';
        $('readCount').textContent = scan.total
          ? scan.done.toLocaleString() + ' of ' + scan.total.toLocaleString() + ' ' + what + ' (' + pct + '%). The lists fill in when it finishes.'
          : (scan.found ? scan.found.toLocaleString() + ' found so far' : 'Looking through the folders') + '…';
        $('readFill').style.width = pct + '%';
      }
      var f = s.finder;
      $('finderInfo').innerHTML = f.running
        ? 'Finding matches: <b>' + f.done + ' of ' + f.total + '</b> (' + f.found + ' found) ' + esc(f.current)
        : '';
      $('findBtn').hidden = f.running;
      $('stopFindBtn').hidden = !f.running;
      var active = (s.downloads.queued || 0) + (s.downloads.downloading || 0) + (s.downloads.finishing || 0);
      // Downloading now: shown under the top bar on every tab but Downloads.
      var cur = s.current;
      $('dlBar').hidden = !cur || state.tab === 'downloads';
      if (cur) {
        var queued = (s.downloads.queued || 0);
        $('dlNow').textContent = (cur.status === 'finishing' ? 'Finishing ' : 'Downloading ') + cur.artist + ' - ' + cur.title + '…';
        $('dlMore').textContent = Math.floor(cur.progress || 0) + '%' +
          (cur.speed && cur.status === 'downloading' ? ' · ' + cur.speed : '') +
          (cur.eta && cur.eta !== 'NA' && cur.status === 'downloading' ? ' · ' + cur.eta + ' left' : '') +
          (queued ? ' · ' + queued + ' more waiting' : '');
        $('dlFill').style.width = (cur.progress || 0) + '%';
      }
      $('dlBadge').hidden = !active;
      $('dlBadge').textContent = active;
      $('newBadge').hidden = !s.newVideos;
      $('newBadge').textContent = s.newVideos;
      var nc = s.newCheck;
      $('newCheck').hidden = nc.running;
      $('newStop').hidden = !nc.running;
      $('newInfo').textContent = nc.running
        ? 'Checking ' + nc.done + ' of ' + nc.total + ' artists (' + nc.found + ' new) ' + nc.current
        : nc.last ? 'Last checked ' + new Date(nc.last).toLocaleString() : 'Not checked yet';
      if (state.lastNew && !nc.running && state.tab === 'newvids') loadNew();
      state.lastNew = nc.running;
      $('ytVer').textContent = s.ytdlp || 'not working';
      $('cookieInfo').innerHTML = s.cookies ? '<b>cookies.txt is in use.</b>' : 'No cookies.txt yet.';
      $('cookieRemove').hidden = !s.cookies;
      // Refresh the list when a scan or a Find matches run has just finished.
      if ((state.lastScan && !scan.running) || (state.lastFinder && !f.running)) {
        loadSongs(true);
        loadFacets();
      } else if (f.running && state.tab === 'songs' && f.done % 5 === 0) {
        loadSongs(true, true);
      }
      state.lastScan = scan.running;
      state.lastFinder = f.running;
      if (state.tab === 'downloads' && active) loadDownloads();
      return s;
    }).catch(function () {});
  }

  /* ---------- Songs ---------- */
  function songQuery() {
    var p = new URLSearchParams();
    p.set('show', state.show);
    if ($('songQ').value.trim()) p.set('q', $('songQ').value.trim());
    if (state.decade) p.set('decade', state.decade);
    if ($('yearSel').value) p.set('year', $('yearSel').value);
    if ($('genreSel').value) p.set('genre', $('genreSel').value);
    if (state.artist) p.set('artist', state.artist);
    return p;
  }

  function loadSongs(reset, keepPlace) {
    if (reset && !keepPlace) state.offset = 0;
    var p = songQuery();
    p.set('offset', keepPlace ? 0 : state.offset);
    p.set('limit', keepPlace ? Math.max(PAGE, state.songs.length) : PAGE);
    return api('GET', '/api/songs?' + p).then(function (data) {
      state.songs = reset || keepPlace ? data.songs : state.songs.concat(data.songs);
      var t = data.totals;
      $('totals').innerHTML = '<b>' + t.songs.toLocaleString() + '</b> songs · <b>' + t.have.toLocaleString() + '</b> have a video · <b>' +
        t.missing.toLocaleString() + '</b> missing' + (t.found ? ' (' + t.found + ' with a match found)' : '') +
        (t.notwanted ? ' · ' + t.notwanted + ' not wanted' : '') +
        (t.lowq ? ' · ' + t.lowq + ' below 720p' + (t.better ? ' (' + t.better + (t.better === 1 ? ' better copy' : ' better copies') + ' found)' : '') : '');
      $('songCount').textContent = data.total ? 'Showing ' + state.songs.length.toLocaleString() + ' of ' + data.total.toLocaleString() : '';
      $('moreSongs').hidden = state.songs.length >= data.total;
      renderSongs();
    }).catch(function (e) { toast(e.message); });
  }

  function songStatusHtml(s) {
    if (s.download) {
      var d = s.download;
      if (d.status === 'failed') return '<span class="pill failed">Download failed</span>';
      if (d.status === 'paused') return '<span class="pill dl">Paused</span>';
      if (d.status === 'queued') return '<span class="pill dl">Queued</span>';
      return '<span class="pill dl">' + Math.round(d.progress) + '%</span>';
    }
    if (s.status === 'have') {
      var q = s.video && s.video.height ? ' ' + qualityName(s.video.height) : '';
      if (isBetter(s)) return '<span class="pill better" title="A sharper copy was found">Have' + q + ', better found</span>';
      return '<span class="pill ' + (s.lowQuality ? 'lowq' : 'have') + '">Have' + q + '</span>';
    }
    if (s.status === 'notwanted') return '<span class="pill notwanted">Not wanted</span>';
    return '<span class="pill missing">Missing</span>';
  }

  // A video you have that is below 720p, with a sharper one found online.
  function isBetter(s) {
    return s.status === 'have' && s.lowQuality && s.best && s.best.height >= 720 && s.best.height > ((s.video && s.video.height) || 0);
  }
  function tickable(s) {
    return !s.download && ((s.status === 'missing' && s.best) || isBetter(s));
  }
  function downloadItem(s, r) {
    var it = { artist: s.artist, title: s.title, year: s.year, genre: s.genre, videoId: r.videoId, sourceTitle: r.title };
    if (s.status === 'have' && s.video) it.replacePath = s.video.path;
    return it;
  }

  function renderSongs() {
    var rows = state.songs.map(function (s, i) {
      var tick = tickable(s)
        ? '<input type="checkbox" class="tick" data-i="' + i + '"' + (state.ticked.has(s.key) ? ' checked' : '') + ' title="Tick to download this match">'
        : '';
      var best = '';
      if (s.best) {
        best = '<div class="best"><img loading="lazy" src="' + esc(s.best.thumbnail) + '" alt=""><div><div class="t" title="' + esc(s.best.title) + '">' + esc(s.best.title) +
          '</div><div class="labels">' + (s.best.height ? '<span class="label q">' + qualityName(s.best.height) + '</span>' : '') + (s.best.channel ? '<span class="label">' + esc(s.best.channel) + '</span>' : '') + s.best.labels.map(labelHtml).join('') + '</div></div></div>';
      } else if (s.status === 'missing' || s.lowQuality) {
        best = '<span class="hint">Click to look for one</span>';
      }
      return '<tr data-i="' + i + '"><td>' + tick + '</td><td>' + esc(s.artist) + '</td><td>' + esc(s.title) +
        (s.copies > 1 ? ' <span class="label" title="On more than one album">×' + s.copies + '</span>' : '') + '</td><td>' + (s.year || '') + '</td><td>' + esc(s.genre || '') +
        '</td><td>' + songStatusHtml(s) + '</td><td>' + best + '</td></tr>';
    });
    $('songRows').innerHTML = rows.join('') || '<tr><td colspan="7" class="empty">' + emptyText() + '</td></tr>';
    updateTickButtons();
  }

  function emptyText() {
    if (state.lastScan) return 'Still reading your folders: the list fills in when it finishes.';
    if (state.show === 'missing') return 'Nothing missing here. Try another decade, or Show: All songs.';
    if (state.show === 'found') return 'No matches found yet. Show Missing and press Find matches for these.';
    if (state.show === 'lowq') return 'Every video you have here is 720p or better.';
    if (state.show === 'better') return 'No better copies found yet. Show "Have, but below 720p" and press Find matches for these.';
    return 'No songs match.';
  }

  function updateTickButtons() {
    $('downloadTicked').disabled = state.ticked.size === 0;
    $('notWantedTicked').disabled = state.ticked.size === 0;
    $('downloadTicked').textContent = state.ticked.size ? 'Download ticked (' + state.ticked.size + ')' : 'Download ticked';
    var can = state.songs.filter(tickable);
    $('tickAll').checked = can.length > 0 && can.every(function (s) { return state.ticked.has(s.key); });
  }

  $('songRows').addEventListener('click', function (e) {
    var tr = e.target.closest('tr[data-i]');
    if (!tr) return;
    var s = state.songs[+tr.dataset.i];
    if (e.target.classList.contains('tick')) {
      if (e.target.checked) state.ticked.set(s.key, s);
      else state.ticked.delete(s.key);
      updateTickButtons();
      return;
    }
    openLook(s);
  });

  $('tickAll').addEventListener('change', function () {
    var on = $('tickAll').checked;
    state.songs.forEach(function (s) {
      if (!tickable(s)) return;
      if (on) state.ticked.set(s.key, s);
      else state.ticked.delete(s.key);
    });
    renderSongs();
  });

  $('downloadTicked').addEventListener('click', function () {
    var items = Array.from(state.ticked.values()).map(function (s) { return downloadItem(s, s.best); });
    api('POST', '/api/downloads', { items: items }).then(function (r) {
      toast(r.added + ' video' + (r.added === 1 ? '' : 's') + ' added to Downloads');
      state.ticked.clear();
      loadSongs(true, true);
      loadStatus();
    }).catch(function (e) { toast(e.message); });
  });

  $('notWantedTicked').addEventListener('click', function () {
    var items = Array.from(state.ticked.values()).map(function (s) { return { artist: s.artist, title: s.title }; });
    api('POST', '/api/not-wanted', { items: items }).then(function () {
      toast(items.length + ' marked Not wanted');
      state.ticked.clear();
      loadSongs(true, true);
    });
  });

  var typing;
  $('songQ').addEventListener('input', function () {
    clearTimeout(typing);
    typing = setTimeout(function () { loadSongs(true); }, 250);
  });
  $('showSel').addEventListener('change', function () {
    state.show = $('showSel').value;
    state.ticked.clear();
    loadSongs(true);
  });
  $('yearSel').addEventListener('change', function () { loadSongs(true); });
  $('genreSel').addEventListener('change', function () { loadSongs(true); });
  $('moreSongs').addEventListener('click', function () {
    state.offset += PAGE;
    loadSongs(false);
  });

  function setArtist(name) {
    state.artist = name || '';
    var chip = $('artistChip');
    chip.hidden = !state.artist;
    chip.innerHTML = state.artist ? 'Artist: ' + esc(state.artist) + ' <button title="Show every artist">×</button>' : '';
    loadSongs(true);
  }
  $('artistChip').addEventListener('click', function (e) {
    if (e.target.tagName === 'BUTTON') setArtist('');
  });

  function loadFacets() {
    return api('GET', '/api/facets').then(function (f) {
      var html = ['<button data-d="" class="' + (state.decade === '' ? 'on' : '') + '">All years</button>'];
      f.decades.forEach(function (d) {
        var name = d.decade === -1 ? 'No year' : d.decade + 's';
        html.push('<button data-d="' + d.decade + '" class="' + (String(d.decade) === state.decade ? 'on' : '') + '" title="' + d.songs +
          ' songs, ' + d.missing + ' missing a video">' + name + '<small>' + d.missing + '</small></button>');
      });
      $('decades').innerHTML = html.join('');
      var years = [];
      f.decades.forEach(function (d) {
        if (d.decade > 0) for (var y = d.decade; y < d.decade + 10; y++) years.push(y);
      });
      var yv = $('yearSel').value;
      $('yearSel').innerHTML = '<option value="">Any</option>' + years.map(function (y) { return '<option>' + y + '</option>'; }).join('');
      $('yearSel').value = yv;
      var gv = $('genreSel').value;
      $('genreSel').innerHTML = '<option value="">Any</option>' + f.genres.map(function (g) {
        return '<option value="' + esc(g.name) + '">' + esc(g.name) + ' (' + g.songs + ')</option>';
      }).join('');
      $('genreSel').value = gv;
    });
  }
  $('decades').addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    state.decade = b.dataset.d;
    $('yearSel').value = '';
    document.querySelectorAll('#decades button').forEach(function (x) { x.classList.toggle('on', x === b); });
    loadSongs(true);
  });

  $('findBtn').addEventListener('click', function () {
    var p = Object.fromEntries(songQuery());
    api('POST', '/api/find', p).then(function (r) {
      if (!r.songs) return toast(state.show === 'lowq' || state.show === 'better' ? 'Every video shown has already been looked for.' : 'Every missing song shown already has a match. Show "Match found" to see them.');
      toast('Finding matches for ' + r.songs + ' song' + (r.songs === 1 ? '' : 's') + '…');
      return loadStatus();
    }).catch(function (e) { toast(e.message); });
  });
  $('stopFindBtn').addEventListener('click', function () {
    api('POST', '/api/find/stop').then(function () { toast('Stopping after this song'); });
  });

  /* ---------- One song: choices ---------- */
  function kindTicks(container, chosen, onChange) {
    container.innerHTML = '<span class="hint">Also show:</span>' + KINDS.map(function (k) {
      return '<label><input type="checkbox" value="' + k[0] + '"' + (chosen.indexOf(k[0]) >= 0 ? ' checked' : '') + '> ' + k[1] + '</label>';
    }).join('');
    if (onChange) container.onchange = onChange;
  }
  function tickedKinds(container) {
    return Array.from(container.querySelectorAll('input:checked')).map(function (i) { return i.value; });
  }

  function openLook(s) {
    state.look = s;
    $('lookTitle').textContent = s.artist + ' - ' + s.title + (s.year ? ' (' + s.year + ')' : '');
    $('lookQ').value = '';
    $('lookQ').placeholder = 'Search words (blank = ' + s.artist + ' ' + s.title + ' official video)';
    $('lookNotWanted').textContent = s.status === 'notwanted' ? 'Wanted again' : 'Not wanted';
    $('lookPreview').hidden = true;
    $('lookPreview').innerHTML = '';
    kindTicks($('lookKinds'), state.settings.include, lookSearch);
    $('lookDlg').showModal();
    lookSearch();
  }

  function lookSearch() {
    var s = state.look;
    var p = new URLSearchParams({ artist: s.artist, title: s.title, include: tickedKinds($('lookKinds')).join(',') });
    if ($('lookQ').value.trim()) p.set('text', $('lookQ').value.trim());
    $('lookResults').innerHTML = '<div class="empty">Searching…</div>';
    api('GET', '/api/search?' + p).then(function (r) {
      state.lookResults = r.results;
      renderResults($('lookResults'), r.results, r.hidden, true);
    }).catch(function (e) {
      $('lookResults').innerHTML = '<div class="empty">' + esc(e.message) + '</div>';
    });
  }
  $('lookSearch').addEventListener('click', lookSearch);
  $('lookQ').addEventListener('keydown', function (e) { if (e.key === 'Enter') lookSearch(); });

  $('lookNotWanted').addEventListener('click', function () {
    var s = state.look;
    var undo = s.status === 'notwanted';
    api(undo ? 'DELETE' : 'POST', '/api/not-wanted', { artist: s.artist, title: s.title }).then(function () {
      toast(undo ? 'Wanted again' : 'Marked Not wanted');
      $('lookDlg').close();
      loadSongs(true, true);
    });
  });

  function renderResults(box, results, hidden, forSong) {
    if (!results.length) {
      box.innerHTML = '<div class="empty">Nothing found' + (hidden ? ' (' + hidden + ' hidden: tick "Also show" above to see them)' : '') + '.</div>';
      return;
    }
    box.innerHTML = results.map(function (r, i) {
      return '<div class="result' + (forSong && i === 0 && r.score > 20 ? ' top' : '') + '" data-i="' + i + '">' +
        '<div class="thumb" data-act="preview"><img loading="lazy" src="' + esc(r.thumbnail) + '" alt=""><span class="dur">' + fmtDur(r.duration) + '</span><span class="play">▶</span></div>' +
        '<div class="body"><div class="title">' + esc(r.title) + '</div>' +
        '<div class="meta">' + esc(r.channel) + (r.views ? ' · ' + fmtViews(r.views) : '') + '</div>' +
        '<div class="labels">' + (forSong && i === 0 && r.score > 20 ? '<span class="label good">Best match</span>' : '') + r.labels.map(labelHtml).join('') +
        '<span class="label q" data-q="' + esc(r.videoId) + '">' + (r.height ? qualityName(r.height) : '…') + '</span></div>' +
        '<div class="btns"><button class="primary" data-act="download">Download</button>' +
        (forSong ? '<button data-act="best" title="Keep this as the match for this song, to download later">Use as match</button>' : '') +
        '<a class="btn" href="' + esc(r.url) + '" target="_blank" rel="noopener">YouTube</a></div></div></div>';
    }).join('') + (hidden ? '<div class="empty">' + hidden + ' more hidden (lyric, live, cover and so on). Tick "Also show" to see them.</div>' : '');
    checkQualities(box, results);
  }

  // Picture quality takes a few seconds per video, so it is looked up two at a time.
  function checkQualities(box, results) {
    var todo = results.filter(function (r) { return !r.height; }).slice(0, 8);
    function next() {
      if (!todo.length || !box.isConnected) return;
      var r = todo.shift();
      api('GET', '/api/quality/' + encodeURIComponent(r.videoId)).then(function (q) {
        r.height = q.height;
      }).catch(function () {}).then(function () {
        var el = box.querySelector('[data-q="' + r.videoId + '"]');
        if (el) el.textContent = r.height ? qualityName(r.height) : '?';
        next();
      });
    }
    next();
    next();
  }

  $('lookResults').addEventListener('click', function (e) {
    var act = e.target.closest('[data-act]');
    var card = e.target.closest('.result');
    if (!act || !card) return;
    var r = state.lookResults[+card.dataset.i];
    var s = state.look;
    if (act.dataset.act === 'preview') return preview($('lookPreview'), r.videoId);
    if (act.dataset.act === 'download') {
      if (s.status === 'have' && s.video && !confirm('You already have this video' + (s.video.height ? ' (' + qualityName(s.video.height) + ')' : '') +
        '.\n\nDownload this one instead? Your old copy is moved to the _Replaced folder, not deleted.')) return undefined;
      return api('POST', '/api/downloads', { items: [downloadItem(s, r)] })
        .then(function (x) {
          toast(x.added ? 'Added to Downloads' : 'Already in Downloads');
          $('lookDlg').close();
          loadSongs(true, true);
          loadStatus();
        }).catch(function (err) { toast(err.message); });
    }
    if (act.dataset.act === 'best') {
      return api('POST', '/api/best', { artist: s.artist, title: s.title, result: r }).then(function () {
        toast('Kept as the match');
        $('lookDlg').close();
        loadSongs(true, true);
      }).catch(function (err) { toast(err.message); });
    }
    return undefined;
  });
  $('lookDlg').addEventListener('close', function () { $('lookPreview').innerHTML = ''; });

  function preview(box, videoId) {
    box.hidden = false;
    box.innerHTML = '<iframe src="https://www.youtube-nocookie.com/embed/' + encodeURIComponent(videoId) +
      '?autoplay=1&rel=0" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>';
    box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  /* ---------- Artists ---------- */
  function loadArtists() {
    var p = new URLSearchParams({ q: $('artistQ').value.trim(), sort: $('artistSort').value });
    api('GET', '/api/artists?' + p).then(function (r) {
      state.artists = r.artists;
      $('artistRows').innerHTML = r.artists.map(function (a, i) {
        var pct = a.have + a.missing ? Math.round((a.have / (a.have + a.missing)) * 100) : 100;
        return '<tr data-i="' + i + '"><td>' + esc(a.artist) + '</td><td class="num">' + a.songs + '</td><td class="num">' + a.have +
          '</td><td class="num">' + a.missing + '</td><td><div class="bar" title="' + pct + '% have a video"><div style="width:' + pct + '%"></div></div></td></tr>';
      }).join('') || '<tr><td colspan="5" class="empty">No artists yet. Your songs are read when the app starts, or press Rescan.</td></tr>';
    });
  }
  var artistTyping;
  $('artistQ').addEventListener('input', function () {
    clearTimeout(artistTyping);
    artistTyping = setTimeout(loadArtists, 200);
  });
  $('artistSort').addEventListener('change', loadArtists);
  $('artistRows').addEventListener('click', function (e) {
    var tr = e.target.closest('tr[data-i]');
    if (!tr) return;
    var a = state.artists[+tr.dataset.i];
    state.decade = '';
    $('yearSel').value = '';
    $('genreSel').value = '';
    $('songQ').value = '';
    state.show = a.missing ? 'missing' : 'all';
    $('showSel').value = state.show;
    loadFacets();
    showTab('songs');
    setArtist(a.artist);
  });

  /* ---------- Search tab ---------- */
  var freeResults = [];
  $('freeForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var text = $('freeQ').value.trim();
    if (!text) return;
    $('freeResults').innerHTML = '<div class="empty">Searching…</div>';
    api('GET', '/api/search?' + new URLSearchParams({ text: text, include: 'lyric,live,cover,audio,remix,reaction' })).then(function (r) {
      freeResults = r.results;
      renderResults($('freeResults'), r.results, 0, false);
    }).catch(function (err) {
      $('freeResults').innerHTML = '<div class="empty">' + esc(err.message) + '</div>';
    });
  });
  var freePreview = document.createElement('div');
  freePreview.className = 'preview';
  freePreview.hidden = true;
  $('freeResults').before(freePreview);

  var naming = null;
  $('freeResults').addEventListener('click', function (e) {
    var act = e.target.closest('[data-act]');
    var card = e.target.closest('.result');
    if (!act || !card) return;
    var r = freeResults[+card.dataset.i];
    if (act.dataset.act === 'preview') return preview(freePreview, r.videoId);
    if (act.dataset.act === 'download') {
      // Guess "Artist - Title" from the video's own title, without the (Official Video) bits.
      var clean = r.title.replace(/\s*[([][^)\]]*(official|video|audio|lyric|hd|4k|remaster)[^)\]]*[)\]]/gi, '').trim();
      var dash = clean.indexOf(' - ');
      naming = r;
      $('nameArtist').value = dash > 0 ? clean.slice(0, dash).trim() : r.channel.replace(/VEVO$|\s*- Topic$/i, '').trim();
      $('nameTitle').value = dash > 0 ? clean.slice(dash + 3).trim() : clean;
      $('nameYear').value = '';
      showNamePath();
      $('nameDlg').showModal();
    }
    return undefined;
  });
  function showNamePath() {
    var a = $('nameArtist').value.trim() || 'Artist';
    var t = $('nameTitle').value.trim() || 'Title';
    $('namePath').textContent = 'Saved as ' + a + '\\' + a + ' - ' + t + '.mp4 in your music video folder.';
  }
  $('nameArtist').addEventListener('input', showNamePath);
  $('nameTitle').addEventListener('input', showNamePath);
  $('nameCancel').addEventListener('click', function () { $('nameDlg').close(); });
  $('nameForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var year = parseInt($('nameYear').value, 10);
    api('POST', '/api/downloads', { items: [{ artist: $('nameArtist').value.trim(), title: $('nameTitle').value.trim(), year: year > 1900 ? year : null, videoId: naming.videoId, sourceTitle: naming.title }] })
      .then(function (x) {
        toast(x.added ? 'Added to Downloads' : 'Already in Downloads');
        $('nameDlg').close();
        loadStatus();
      }).catch(function (err) { toast(err.message); });
  });

  /* ---------- New videos ---------- */
  var newList = [];
  function loadNew() {
    api('GET', '/api/new-videos').then(function (r) {
      var showHidden = $('showHidden').checked;
      newList = r.videos.filter(function (v) { return showHidden || !v.hidden; });
      $('newResults').innerHTML = newList.map(function (v, i) {
        return '<div class="result' + (v.hidden ? ' hiddenone' : '') + '" data-i="' + i + '">' +
          '<div class="thumb" data-act="preview"><img loading="lazy" src="' + esc(v.thumbnail) + '" alt=""><span class="dur">' + fmtDur(v.duration) + '</span><span class="play">▶</span></div>' +
          '<div class="body"><div class="title">' + esc(v.artist) + ' - ' + esc(v.title) + '</div>' +
          '<div class="meta">' + esc(v.source_title) + '</div>' +
          '<div class="meta">' + esc(v.channel) + ' · found ' + new Date(v.found_at.replace(' ', 'T') + 'Z').toLocaleDateString() + '</div>' +
          '<div class="btns"><button class="primary" data-act="download">Download</button>' +
          '<button data-act="hide">' + (v.hidden ? 'Show again' : 'Hide') + '</button>' +
          '<a class="btn" href="https://www.youtube.com/watch?v=' + encodeURIComponent(v.video_id) + '" target="_blank" rel="noopener">YouTube</a></div></div></div>';
      }).join('') || '<div class="empty">' + (r.state.last ? 'No new videos from your artists.' : 'Press Check now to look for new videos from your artists.') + '</div>';
    });
  }
  var newPreview = document.createElement('div');
  newPreview.className = 'preview';
  newPreview.hidden = true;
  $('newResults').before(newPreview);
  $('showHidden').addEventListener('change', loadNew);
  $('newCheck').addEventListener('click', function () {
    api('POST', '/api/new-videos/check').then(function () {
      toast('Checking for new videos…');
      state.lastNew = true;
      loadStatus();
    }).catch(function (e) { toast(e.message); });
  });
  $('newStop').addEventListener('click', function () {
    api('POST', '/api/new-videos/stop').then(function () { toast('Stopping after this artist'); });
  });
  $('newResults').addEventListener('click', function (e) {
    var act = e.target.closest('[data-act]');
    var card = e.target.closest('.result');
    if (!act || !card) return;
    var v = newList[+card.dataset.i];
    if (act.dataset.act === 'preview') return preview(newPreview, v.video_id);
    if (act.dataset.act === 'hide') {
      return api('POST', '/api/new-videos/' + encodeURIComponent(v.video_id) + '/hide', { hidden: !v.hidden }).then(function () {
        loadNew();
        loadStatus();
      });
    }
    if (act.dataset.act === 'download') {
      naming = { videoId: v.video_id, title: v.source_title };
      $('nameArtist').value = v.artist;
      $('nameTitle').value = v.title;
      $('nameYear').value = new Date().getFullYear();
      showNamePath();
      $('nameDlg').showModal();
    }
    return undefined;
  });

  /* ---------- Downloads ---------- */
  var STATUS_NAMES = { queued: 'Waiting', downloading: 'Downloading', finishing: 'Finishing off', paused: 'Paused', failed: 'Failed', done: 'Done', cancelled: 'Cancelled' };
  function loadDownloads() {
    api('GET', '/api/downloads').then(function (r) {
      var counts = {};
      r.downloads.forEach(function (d) { counts[d.status] = (counts[d.status] || 0) + 1; });
      $('dlSummary').textContent = r.downloads.length
        ? Object.keys(counts).map(function (k) { return counts[k] + ' ' + STATUS_NAMES[k].toLowerCase(); }).join(' · ')
        : '';
      $('dlRows').innerHTML = r.downloads.map(function (d) {
        var sub;
        if (d.status === 'failed') sub = '<div class="sub err">' + esc(d.error) + '</div>';
        else if (d.status === 'done') sub = '<div class="sub">' + esc(d.filepath) + (d.height ? ' · ' + qualityName(d.height) : '') + '</div>';
        else sub = '<div class="sub">' + STATUS_NAMES[d.status] + (d.status === 'downloading' ? ' ' + d.progress + '%' + (d.speed ? ' · ' + esc(d.speed) : '') + (d.eta && d.eta !== 'NA' ? ' · ' + esc(d.eta) + ' left' : '') : '') + ' · ' + esc(d.source_title || d.url) + '</div>';
        var btns = [];
        if (d.status === 'downloading' || d.status === 'queued') btns.push('<button data-a="pause">Pause</button>');
        if (d.status === 'paused') btns.push('<button data-a="resume" class="primary">Carry on</button>');
        if (d.status === 'failed') btns.push('<button data-a="retry" class="primary">Try again</button>');
        if (['queued', 'downloading', 'paused', 'failed'].indexOf(d.status) >= 0) btns.push('<button data-a="cancel">Cancel</button>');
        var showBar = ['downloading', 'finishing', 'paused'].indexOf(d.status) >= 0;
        return '<div class="dl" data-id="' + d.id + '"><div class="name">' + esc(d.artist) + ' - ' + esc(d.title) + '</div><div class="btns">' + btns.join('') + '</div>' + sub +
          (showBar ? '<div class="bar"><div style="width:' + d.progress + '%"></div></div>' : '') + '</div>';
      }).join('') || '<div class="empty">Nothing downloading. Tick matches on the Songs tab, or use Search.</div>';
    });
  }
  $('dlRows').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-a]');
    if (!b) return;
    var id = b.closest('.dl').dataset.id;
    api('POST', '/api/downloads/' + id + '/' + b.dataset.a).then(function () {
      setTimeout(loadDownloads, 400);
      loadStatus();
    });
  });
  $('clearDone').addEventListener('click', function () {
    api('POST', '/api/downloads-clear').then(loadDownloads);
  });

  /* ---------- Top bar ---------- */
  function rescan() {
    api('POST', '/api/scan').then(function () {
      toast('Reading your folders again…');
      state.lastScan = true;
      loadStatus();
    });
  }
  $('rescanBtn').addEventListener('click', rescan);
  $('topRescanBtn').addEventListener('click', rescan);

  $('settingsBtn').addEventListener('click', function () {
    $('setHeight').value = String(state.settings.maxHeight);
    kindTicks($('setKinds'), state.settings.include);
    $('setWeekly').checked = state.settings.weeklyCheck !== false;
    $('settingsDlg').showModal();
  });
  $('setSave').addEventListener('click', function () {
    api('PUT', '/api/settings', { maxHeight: +$('setHeight').value, include: tickedKinds($('setKinds')), weeklyCheck: $('setWeekly').checked }).then(function (s) {
      state.settings = s;
      $('settingsDlg').close();
      toast('Settings saved');
    }).catch(function (e) { toast(e.message); });
  });
  $('cookieUpload').addEventListener('click', function () { $('cookieFile').click(); });
  $('cookieFile').addEventListener('change', function () {
    var f = $('cookieFile').files[0];
    $('cookieFile').value = '';
    if (!f) return;
    if (f.size > 2 * 1024 * 1024) return toast('That file is too big to be a cookies.txt');
    f.text().then(function (text) {
      return fetch('/api/cookies', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: text });
    }).then(function (r) {
      return r.json().then(function (d) {
        if (!r.ok) throw new Error(d.error || 'Upload failed');
        toast('cookies.txt uploaded and in use');
        loadStatus();
      });
    }).catch(function (e) { toast(e.message); });
  });
  $('cookieRemove').addEventListener('click', function () {
    if (!confirm('Remove the cookies.txt? Videos that need you signed in will stop working.')) return;
    api('DELETE', '/api/cookies').then(function () {
      toast('cookies.txt removed');
      loadStatus();
    });
  });

  $('ytUpdate').addEventListener('click', function () {
    var b = $('ytUpdate');
    b.disabled = true;
    b.textContent = 'Updating…';
    api('POST', '/api/ytdlp/update').then(function (r) {
      $('ytVer').textContent = r.version;
      toast('yt-dlp is now ' + r.version);
    }).catch(function (e) { toast(e.message); }).then(function () {
      b.disabled = false;
      b.textContent = 'Update yt-dlp';
    });
  });

  $('lookSel').value = document.documentElement.getAttribute('data-look');
  $('lookSel').addEventListener('change', function () {
    var v = $('lookSel').value;
    document.documentElement.setAttribute('data-look', v);
    try { localStorage.setItem('mvf.look', v); } catch (e) { /* storage blocked: just this visit */ }
  });

  $('helpBtn').addEventListener('click', function () { $('helpDlg').showModal(); });
  $('aboutBtn').addEventListener('click', function () { $('aboutDlg').showModal(); });
  $('logoutBtn').addEventListener('click', function () {
    api('POST', '/api/logout').then(function () { location.href = '/login'; });
  });

  /* ---------- Start ---------- */
  api('GET', '/api/about').then(function (a) {
    var title = a.name + ' v' + a.version;
    $('appTitle').innerHTML = esc(a.name) + ' <span class="ver">v' + esc(a.version) + '</span>';
    document.title = title;
    $('aboutName').textContent = a.name;
    $('aboutVer').textContent = 'Version ' + a.version;
    $('aboutCopy').textContent = a.copyright;
    $('aboutLink').href = a.homepage;
  });
  api('GET', '/api/settings').then(function (s) { state.settings = s; });
  loadFacets();
  loadSongs(true);
  loadStatus();
  setInterval(loadStatus, 3000);
})();
