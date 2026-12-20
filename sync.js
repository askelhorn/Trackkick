// Strava and Garmin auto-sync for the installable TrackKick app. Talks to the sync server in /sync.
// Both work the same way: connect once in a new tab, then new runs are pulled from the server whenever the app opens.
(() => {
  const { mergeLog, render, say, save, keyOf, fmt, $ } = window.TK;
  const SYNC = 'https://trackkick-sync.avery-skeleton.workers.dev';
  if (!SYNC) { $('strava').hidden = true; return; }
  link({ who: 'Strava', K: 'trackkick.strava', KD: 'trackkick.strava.done5', b: $('strava'), go: '/connect', idle: 'Connect with Strava',
    // Strava shows its own error page when TrackKick's athlete spots are full, so the app never hears about it.
    nope: "Strava didn't connect. If Strava said \"Limit of connected athletes exceeded\", TrackKick's Strava spots are full for now while Strava reviews the app. You can still tap Sign in at the top to use email, and add runs with Import runs (watch files) or by hand. Try Connect with Strava again later." });
  // Garmin: the button only shows once the sync server has its Garmin keys. The file import stays as a smaller "Import file" button.
  fetch(SYNC + '/garmin/status').then(r => r.json()).then(r => {
    if (!r.on || !$('garmin')) return;
    const imp = document.querySelector('label[for=imp]'); if (imp) { imp.textContent = 'Import file'; imp.classList.remove('gar'); }
    link({ who: 'Garmin', K: 'trackkick.garmin', KD: 'trackkick.garmin.done', b: $('garmin'), go: '/garmin/connect', idle: 'Connect Garmin', after: imp,
      nope: "Garmin didn't connect. Tap Connect Garmin to try again, or use Import file with a run exported from Garmin Connect." });
  }).catch(() => {});

  // Strava and Garmin both record the same run: average what each one measured (distance, time, heart rate, effort).
  const SRC = ['Strava', 'Garmin'];
  const pick = o => ({ km: +o.km || 0, min: +o.min || 0, hr: +o.hr || 0, pk: +o.pk || 0, rpe: +o.rpe || 0, se: +o.se || 0, sid: o.sid || '' });
  const mean = (P, f) => { const v = P.map(q => q[f]).filter(n => n > 0); return v.length ? v.reduce((p, q) => p + q, 0) / v.length : 0; };
  function blend(l) {
    const P = Object.values(l.per), km = mean(P, 'km'), min = mean(P, 'min'), hr = mean(P, 'hr'), pk = mean(P, 'pk'), rpe = mean(P, 'rpe'), se = mean(P, 'se');
    if (km) l.km = km.toFixed(2); if (min) l.min = String(Math.round(min)); if (hr) l.hr = String(Math.round(hr)); if (pk) l.pk = Math.round(pk);
    if (rpe) l.rpe = Math.round(rpe * 2) / 2; if (se) { l.se = Math.round(se); l.erec = Math.max(6, Math.min(96, Math.round(se / 2))); }
    l.src = Object.keys(l.per).join(' + '); if (l.per.Strava && l.per.Strava.sid) l.sid = l.per.Strava.sid;
  }

  function link({ who, K, KD, b, go, idle, nope, after }) {
  const KP = K + '.pair', KPT = K + '.pairt';
  b.hidden = false;
  const off = document.createElement('button');
  off.className = 'sv'; off.type = 'button'; off.textContent = 'Disconnect ' + who;
  // Disconnect lives with the other settings; Sync stays in the week header.
  const host = $('bk') && $('bk').parentElement; if (host) host.appendChild(off); else (after || b).after(off);
  const ses = () => localStorage.getItem(K);
  const label = () => { b.textContent = ses() ? who + ' ✓' : idle; b.title = ses() ? who + ' is connected. Tap to sync now.' : ''; b.classList.toggle('on', !!ses()); off.hidden = !ses(); };
  const done = () => { try { return new Set(JSON.parse(localStorage.getItem(KD) || '[]')); } catch (e) { return new Set(); } };

  async function claim() {
    const pair = localStorage.getItem(KP);
    if (!pair || ses()) return false;
    try {
      const r = await (await fetch(SYNC + '/claim?pair=' + pair)).json();
      if (r.session) { localStorage.setItem(K, r.session); localStorage.removeItem(KP); localStorage.removeItem(KPT); label(); say(who + ' connected. New runs will fill in by themselves.'); if (who === 'Strava' && TK.onStrava) TK.onStrava(); return true; }
    } catch (e) {}
    full();
    return false;
  }

  // If the runner comes back a while after tapping Connect and nothing came through, say what probably happened.
  function full() {
    const t = +localStorage.getItem(KPT) || 0;
    if (!t || ses() || Date.now() - t < 15000) return;
    localStorage.removeItem(KPT);
    say(nope);
  }

  async function pull(loud) {
    const s = ses(); if (!s) return;
    try {
      const r = await fetch(SYNC + '/runs', { headers: { Authorization: 'Bearer ' + s } });
      if (r.status === 401) { localStorage.removeItem(K); label(); if (loud) say(who + ' was disconnected. Tap ' + idle + ' to link it again.'); return; }
      const { runs = [] } = await r.json();
      const seen = done(), cut = keyOf(new Date(Date.now() - 60 * 864e5)), by = {};
      runs.sort((p, q) => String(p.at || p.date).localeCompare(String(q.at || q.date)));
      // Any day with a new run is rebuilt from all of that day's runs.
      const fresh = new Set(runs.filter(a => a.date && a.date >= cut && !seen.has(a.id)).map(a => a.date));
      // Once: days of several runs saved before each run kept its own comment are rebuilt, so each comment sits under its run.
      runs.forEach(a => { const l = a.date && TK.S.logs[a.date]; if (l && !l.dsm && / \+ /.test(l.note || '')) fresh.add(a.date); });
      const pbr = [];
      for (const a of runs) {
        if (!fresh.has(a.date)) continue;
        const x = by[a.date] || (by[a.date] = { m: 0, s: 0, hrw: 0, hrs: 0, n: [], ds: [], dm: {}, laps: [], ids: [], rpe: 0, se: 0, pk: 0, lx: [] });
        x.ids.push(a.id); x.m += a.m || 0; x.s += a.s || 0;
        // Best times: the whole run, plus Strava's best efforts inside it (fastest 1 km, mile, 5K...)
        pbr.push({ date: a.date, m: a.m, s: a.s, whole: 1, src: who }, ...(a.be || []).map(b => ({ date: a.date, m: b.m, s: b.s, whole: 0, src: who })));
        if (a.hr && a.s) { x.hrw += a.hr * a.s; x.hrs += a.s; }
        if (a.name) { x.n.push(a.name); const c = (a.desc || '').trim(); if (c) x.dm[a.name] = x.dm[a.name] ? x.dm[a.name] + '\n' + c : c; }
        if (a.desc && a.desc.trim()) x.ds.push(a.desc.trim());
        x.rpe = Math.max(x.rpe, a.rpe || 0); x.se += a.se || 0;
        // Peak heart rate, and the top heart rate of each lap: spikes show hard reps even when rests pull the average down.
        x.pk = Math.max(x.pk, a.mx || 0, ...(a.laps || []).map(l => l.mx || 0)); (a.laps || []).forEach(l => { if (l.mx) x.lx.push(l.mx); });
        // Reps: laps clearly quicker than the run's average pace (skips warm-up, cool-down and recoveries).
        const avg = a.m ? a.s / a.m : 0, L = a.laps || [];
        let reps = L.filter(l => l.m >= 50 && l.m <= 2000 && avg && l.s / l.m < avg * 0.92);
        // Drop short bits (recovery jogs, lap-button blips) much shorter than the real reps.
        const top = Math.max(0, ...reps.map(l => l.m)); reps = reps.filter(l => l.m >= top * 0.6);
        if (reps.length >= 2 && reps.length < L.length) x.laps.push(...reps.map(l => fmt(l.s)));
      }
      if (pbr.length && TK.autoPB) TK.autoPB(pbr);
      const ks = Object.keys(by);
      for (const k of ks) {
        const x = by[k];
        const a = { km: x.m ? (x.m / 1000).toFixed(2) : '', min: x.s ? (x.s / 60).toFixed(0) : '', hr: x.hrs ? String(Math.round(x.hrw / x.hrs)) : '', note: x.n.join(' + '), src: who };
        // No watch recovery time comes through. Strava's Relative Effort gives a rough estimate: about 1 h of recovery per 2 points, 6 to 96 h.
        const ex = { rpe: x.rpe || 0, se: x.se || 0, pk: x.pk || 0, lx: x.lx.join(','), erec: x.se ? Math.max(6, Math.min(96, Math.round(x.se / 2))) : 0, sid: x.ids.join(',') };
        const old = TK.S.logs[k];
        // Keep each app's own reading of the day, so Strava and Garmin can be averaged when both are connected.
        const per = { ...((old && old.per) || {}) };
        if (old && !old.per && old.src && old.src !== who && SRC.includes(old.src)) per[old.src] = pick(old);
        per[who] = pick({ ...a, ...ex });
        // A day that only ever came from this service is refreshed whole; a day the runner edited keeps their entries.
        if (old && old.src === who && !old.mixed) { TK.S.logs[k] = { ...old, ...a, ...ex, desc: x.ds.join('\n'), dsm: x.dm, times: x.laps.length ? x.laps.join(', ') : old.times }; save({ log: k }); }
        else {
          mergeLog(k, a);
          const l = TK.S.logs[k];
          if (old) l.mixed = 1;
          for (const q in ex) if (!l[q]) l[q] = ex[q];
          if (x.ds.length && !l.desc) l.desc = x.ds.join('\n');
          l.dsm = { ...(l.dsm || {}), ...x.dm };
          if (x.laps.length && !l.times) l.times = x.laps.join(', ');
          save({ log: k });
        }
        const l = TK.S.logs[k];
        // A run typed in by hand before any app came in stays as typed.
        if (old && !old.per && !SRC.includes(old.src) && !/ \+ /.test(old.src || '')) l.own = 1;
        l.per = per;
        if (Object.keys(per).length > 1 && !l.own) { blend(l); save({ log: k }); }
        x.ids.forEach(i => seen.add(i));
      }
      localStorage.setItem(KD, JSON.stringify([...seen].slice(-400)));
      if (ks.length) {
        render(); say('Added ' + ks.length + (ks.length === 1 ? ' day' : ' days') + ' of runs from ' + who + '.', 3000);
        // Keep the usual week (Runs you already do) built from synced runs. Days the runner set or changed themselves are left alone.
        if (TK.fillHabits) TK.fillHabits(1); if (TK.autoMax) TK.autoMax();
      }
      else if (loud) say('Already up to date with ' + who + '.', 3000);
    } catch (e) { if (loud) say(who + ' could not be reached just now. Try again in a minute.', 3000); }
  }

  b.onclick = async () => {
    if (ses()) { b.disabled = true; b.textContent = 'Syncing…'; await pull(true); b.disabled = false; label(); return; }
    const pair = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now()).toLowerCase();
    localStorage.setItem(KP, pair); localStorage.setItem(KPT, String(Date.now()));
    window.open(SYNC + go + '?pair=' + pair, '_blank') || (location.href = SYNC + go + '?pair=' + pair);
    say('Approve TrackKick on ' + who + ', then come back here.');
  };
  off.onclick = async () => {
    const s = ses(); localStorage.removeItem(K); label();
    if (s) fetch(SYNC + '/disconnect', { method: 'POST', headers: { Authorization: 'Bearer ' + s } }).catch(() => {});
    say(who + ' disconnected. Runs already added stay in your log.');
  };

  const wake = async () => { if (await claim()) setTimeout(() => pull(false), 4000); else pull(false); };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') wake(); });
  window.addEventListener('focus', () => claim());
  label(); wake();
  }
})();
