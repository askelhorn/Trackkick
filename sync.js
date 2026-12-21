// Strava and Garmin auto-sync for the installable TrackKick app. Talks to the sync server in /sync.
// Both work the same way: connect once in a new tab, then new runs are pulled from the server whenever the app opens.
// Strava also works the other way: poster() posts logged workouts and fills in matching runs' descriptions.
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
    const pair = localStorage.getItem(KP), had = ses();
    // Already connected and a new pair waiting: the runner went back to Strava to allow posting. Give up on it after 15 minutes.
    if (had && pair && Date.now() - (+localStorage.getItem(KPT) || 0) > 9e5) { localStorage.removeItem(KP); localStorage.removeItem(KPT); return false; }
    if (!pair) return false;
    try {
      const r = await (await fetch(SYNC + '/claim?pair=' + pair)).json();
      if (r.session) { localStorage.setItem(K, r.session); localStorage.removeItem(KP); localStorage.removeItem(KPT); label(); say(had ? who + ' is updated.' : who + ' connected. New runs will fill in by themselves.'); if (who === 'Strava' && TK.onStrava) TK.onStrava(); return true; }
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
      const { runs = [], w } = await r.json();
      if (post) post.can(!!w);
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
      if (post) post.fill(runs);
    } catch (e) { if (loud) say(who + ' could not be reached just now. Try again in a minute.', 3000); }
  }

  b.onclick = async () => {
    if (ses()) { b.disabled = true; b.textContent = 'Syncing…'; await pull(true); b.disabled = false; label(); return; }
    connect();
  };
  function connect() {
    const pair = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now()).toLowerCase();
    localStorage.setItem(KP, pair); localStorage.setItem(KPT, String(Date.now()));
    window.open(SYNC + go + '?pair=' + pair, '_blank') || (location.href = SYNC + go + '?pair=' + pair);
    say('Approve TrackKick on ' + who + ', then come back here.');
  }
  const post = who === 'Strava' ? poster({ ses, connect, host }) : null;
  off.onclick = async () => {
    const s = ses(); localStorage.removeItem(K); label(); if (post) post.can(false);
    if (s) fetch(SYNC + '/disconnect', { method: 'POST', headers: { Authorization: 'Bearer ' + s } }).catch(() => {});
    say(who + ' disconnected. Runs already added stay in your log.');
  };

  const wake = async () => { if (await claim()) setTimeout(() => pull(false), 4000); else pull(false); };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') wake(); });
  window.addEventListener('focus', () => claim());
  label(); wake();
  }

  /* ---------- was this run the planned workout? ----------
     Doesn't have to be exact (a rep short, a few minutes over), but an easy run never gets a hard workout's description or the other way round. */
  // "3 sets of 2 × 120m, 6 min rest" -> [{m:120} x6]; "8 × 60 s" -> [{s:60} x8]. Rests, floats, strides and drills are left out.
  function repsOf(text) {
    let t = String(text || '').toLowerCase().replace(/(\d)\s*[–-]\s*(\d)/g, '$1-$2').replace(/\bas \d[^.]*/g, '');
    const out = [], num = v => { const a = v.split('-').map(Number); return a.length > 1 ? (a[0] + a[1]) / 2 : a[0]; };
    const one = (seg, n) => {
      if (/\b(rest|walk|jog|float|easy|between|build-up|strides?|relaxed|plank|sit-?ups?|push-?ups?|sled|band)\b/.test(seg.replace(/\bwalk back.*/, ''))) return;
      const m = seg.trim().match(/^(?:then|and|in|finish with|\s)*(?:(\d+)\s*[x×]\s*)?(?:flying\s+)?(\d+(?:\.\d+)?(?:-\d+)?)\s*(m|metres|km|k|min|s|sec)?\b/);
      if (!m) return;
      const v = num(m[2]), u = m[3] || 'm', r = u === 'min' ? { s: v * 60 } : u === 's' || u === 'sec' ? { s: v } : { m: u === 'km' || u === 'k' ? v * 1000 : v };
      if ((!m[3] && (v < 50 || v % 10)) || (r.m && r.m < 20)) return;
      for (let i = 0; i < n * (+m[1] || 1); i++) out.push(r);
    };
    // N × (300m, 30 s rest, 100m)
    t = t.replace(/(\d+)\s*[x×]\s*\(([^)]*)\)/g, (_, n, inner) => { inner.split(',').forEach(q => one(q, +n)); return ''; }).replace(/\([^)]*\)/g, '');
    for (const s of t.split(/\.(?!\d)/)) {
      const st = s.match(/(\d+)\s*sets? of\s+/), n = st ? +st[1] : 1;
      s.replace(/\d+\s*sets? of\s+/, '').split(/,|\bthen\b|\+/).forEach(q => one(q, n));
    }
    // Next to distance reps, a bare "60 s" is a rest
    return (out.some(r => r.m) ? out.filter(r => r.m) : out).slice(0, 60);
  }
  // Laps clearly quicker than the run's average: the reps, without warm-up, recoveries and cool-down.
  const quick = a => { const v = a.m ? a.s / a.m : 0; return (a.laps || []).filter(l => l.m >= 50 && l.s > 0 && v && l.s / l.m < v * 0.92); };
  const near = (l, r) => r.m ? Math.abs(l.m - r.m) <= Math.max(15, r.m * 0.12) : Math.abs(l.s - r.s) <= Math.max(5, r.s * 0.15);
  // Do these reps look like the planned ones? Two thirds of them or more, not many extra, and at least half of the different distances.
  function sameReps(got, want) {
    const hit = got.filter(l => want.some(r => near(l, r))), kinds = [...new Set(want.map(r => JSON.stringify(r)))].map(k => JSON.parse(k));
    const ok = hit.length >= Math.max(1, Math.ceil(want.length * 0.66)) && hit.length <= want.length * 1.5 + 1 && kinds.filter(r => hit.some(l => near(l, r))).length >= kinds.length / 2;
    return ok ? hit : null;
  }
  const RACE = /\b(pb|pr|race|raced|racing|meet|champs?|championships?|time ?trial|tt|park ?run|heats?|finals?)\b/i,
    HARD = /\b(tempo|threshold|intervals?|reps?|repeats?|hills?|fartlek|workout|session|track|speed|sprints?|special|endurance|progression|practice|[1-9]\d*\s*[x×]\s*\d+)/i,
    EASY = /\b(easy|recovery|jog|shake ?out|long run)\b/i, SIDE = /^\s*(wu|cd|warm[- ]?up|cool[- ]?down)\b/i;
  const words = t => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

  // -> null, or { score, splits: [laps that were the planned reps] }
  function match(run, x) {
    const name = String(run.name || ''), d = String(x.d || ''), title = words(x.t), lv = TK.lvOf(x);
    if (RACE.test(name) || SIDE.test(name) || /cross-training|bike|pool/i.test(x.t + ' ' + d.split('.')[0])) return null;
    const named = title.length > 4 && (' ' + words(name) + ' ').includes(' ' + title + ' ');
    const want = repsOf(d), q = quick(run), z = TK.hrEff({ hr: run.hr }), km = (run.m || 0) / 1000, min = (run.s || 0) / 60;
    // How long the plan is in all: "25-35 min easy", "8-10 km relaxed", or 15 + 20 + 10 min
    const sum = re => [...d.matchAll(re)].reduce((p, m) => p + (+m[1] + +(m[2] || m[1])) / 2, 0);
    const pMin = sum(/(\d+)(?:\s*[–-]\s*(\d+))?\s*min\b(?!\s*(?:full |jog |walk)?(?:rest|between|hips|walk))/g), pKm = sum(/(\d+(?:\.\d+)?)(?:\s*[–-]\s*(\d+(?:\.\d+)?))?\s*km\b/g);
    const size = pKm && km ? km / pKm : pMin && min ? min / pMin : 0;

    if (x.k === 'easy' && want.length < 3 && !want.some(r => r.m)) {
      // An easy or long run: nothing about it may look hard, and it has to be roughly as long as planned.
      if (HARD.test(name) && !named) return null;
      if ((run.rpe || 0) > 5 || z > 3 || q.filter(l => l.m > 150 && !/fartlek|quicker/i.test(x.t + d)).length > 1) return null;
      if (tooFast(run)) return null;
      return size >= 0.6 && size <= 1.6 ? { score: 1 + (EASY.test(name) ? 1 : 0) - Math.abs(1 - size), splits: [] } : null;
    }
    // A workout: an easy-sounding or easy-feeling run is not it, unless its laps are the reps.
    const said = repsOf(name).filter(r => r.m || r.s);
    if (said.length > 1 && !sameReps(said.map(r => ({ m: r.m || 0, s: r.s || 0 })), want)) return null;
    const hit = want.length > 1 || (want.length && want[0].m) ? sameReps(q, want) : null;
    if (hit) return { score: 3 + (named ? 1 : 0), splits: hit };
    if (EASY.test(name) || (lv >= 3 && run.rpe && run.rpe <= 3)) return null;
    // Laps that clearly show different reps beat a matching name.
    const other = q.filter(l => l.m >= 90 && l.m <= 2000).length >= 3;
    if (said.length > 1) return { score: 2.5, splits: [] };
    if (named && !other) return { score: 2, splits: [] };
    const kind = { tempo: /\b(tempo|threshold)\b/i, hill: /\bhills?\b/i }[x.ty];
    if (kind && kind.test(name) && !other && (!size || want.length > 1 || (size >= 0.6 && size <= 1.6))) return { score: 1.5, splits: [] };
    // A steady or tempo run with no reps: about the right length, and it felt or measured like work
    if (want.length < 2 && !want.some(r => r.m) && size >= 0.75 && size <= 1.35 && !q.filter(l => l.m > 150).length && ((run.rpe || 0) >= 5 || (!run.rpe && z >= 3))) return { score: 1, splits: [] };
    return null;
  }
  // Near race pace for this runner, going by their best times: an all-out 5K named "Evening Run" is not an easy run.
  function tooFast(run) {
    if (!run.m || !run.s) return false;
    const p = TK.S.p || {}; let best = Infinity;
    for (const e in TK.EVS) { const d = TK.EVS[e][0], t = TK.parseT(p['pb' + e]); if (d >= 400 && isFinite(t) && t > 0) best = Math.min(best, t * Math.pow(run.m / d, run.m > d ? 1.15 : 1.06)); }
    return isFinite(best) && run.s < best * 1.12;
  }
  const tidy = d => String(d || '').replace(/\s*\(Instead of your usual [\s\S]*?go back\.\)/, '').trim();
  function describe(run, x, splits) {
    const tg = (x.tg || []).filter(t => isFinite(t[1])).map(t => TK.tgL(t)).map(t => t[0] + ' in ' + fmt(t[1]));
    return [x.t, tidy(x.d), tg.length && 'Target: ' + tg.join(', '), splits.length && 'Splits: ' + splits.map(l => fmt(l.s)).join(', ')].filter(Boolean).join('\n');
  }
  window.TK.stMatch = { match, repsOf, describe };

  /* ---------- posting to Strava ---------- */
  function poster({ ses, connect, host }) {
    const KW = 'trackkick.strava.w', KNO = 'trackkick.strava.wno', KWANT = 'trackkick.strava.want', KF = 'trackkick.strava.filled';
    const esc = t => String(t == null ? '' : t).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
    const get = k => localStorage.getItem(k), set = (k, v) => v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v);
    const can = () => get(KW) === '1';
    const api = async (path, body) => { const r = await fetch(SYNC + path, { method: 'POST', headers: { Authorization: 'Bearer ' + ses(), 'content-type': 'application/json' }, body: JSON.stringify(body) }); return r.json(); };

    // Settings: turn posting on, and switch the automatic descriptions off or on
    const on = document.createElement('button'); on.type = 'button'; on.className = 'sv'; on.textContent = 'Allow posting to Strava'; on.hidden = true;
    const lab = document.createElement('label'); lab.className = 'stfill'; lab.hidden = true;
    lab.innerHTML = '<input type="checkbox"> Add my planned workout to matching Strava runs';
    if (host) host.append(on, lab);
    const cb = lab.querySelector('input'); cb.onchange = () => { TK.S.p.stfill = cb.checked ? 1 : 0; save(); };
    on.onclick = () => allow();

    // A one-time box above the week for runners who connected before TrackKick could post
    const box = document.createElement('div'); box.className = 'moved'; box.id = 'stnew'; box.hidden = true;
    box.innerHTML = '<p style="margin:0"><b>New: TrackKick can post to Strava.</b> Post a workout you logged, and get your planned workout added to a Strava run when it was that workout. Strava will ask you once to allow it.</p><div class="mvrow"><button type="button" class="pri" data-y>Allow on Strava</button><button type="button" data-n>Not now</button></div>';
    const wk = document.querySelector('.wkh'); if (wk) wk.before(box);
    box.querySelector('[data-y]').onclick = () => allow();
    box.querySelector('[data-n]').onclick = () => { set(KNO, '1'); show(); say('You can turn it on later in Settings.'); };
    function allow() { set(KWANT, '1'); connect(); }

    let known = false;
    function show() { const s = !!ses(); on.hidden = !s || can() || !known; lab.hidden = !s || !can(); cb.checked = TK.S.p.stfill !== 0; box.hidden = !s || !known || can() || !!get(KNO); }

    const st = document.createElement('style');
    st.textContent = '.stgo{background:#fc4c02;border-color:#fc4c02;color:#fff}.act .stgo{margin:4px}.stfill{display:flex;gap:8px;align-items:center;min-height:44px;cursor:pointer}.stfill input{width:20px;height:20px;min-height:0;margin:0;flex:none}' +
      '#stdlg{border:1px solid var(--line);border-radius:16px;background:var(--card);color:var(--ink);width:min(460px,calc(100vw - 24px));max-height:calc(100dvh - 24px);overflow:auto;padding:18px}#stdlg::backdrop{background:#000a}#stdlg h2{margin:0 0 10px}#stdlg form{display:grid;gap:10px}' +
      '#stdlg label{display:block;font-size:15px}#stdlg input:not([type=checkbox]),#stdlg select,#stdlg textarea{width:100%;font:inherit;font-size:16px;color:inherit;background:var(--bg);border:1.5px solid var(--line);border-radius:10px;padding:8px 10px;min-height:44px}#stdlg textarea{resize:vertical}#stdlg label.stfill{display:flex}#stdlg .g{display:grid;grid-template-columns:1fr 1fr;gap:10px}#stdlg .nav{margin:4px 0 0}#stdlg .err{margin:0;color:var(--red2);font-weight:600}';
    document.head.appendChild(st);

    // Only workouts typed or quick-logged here: runs from Strava, Garmin or a watch file are on Strava already or get there by themselves.
    TK.stBtn = (k, l) => {
      if (!ses() || !known || !l || k < keyOf(new Date(Date.now() - 14 * 864e5))) return '';
      const run = TK.hasRunLog(l) && !l.src && !l.sid && !l.stp ? `<button type="button" class="stgo" data-st="${k}">Post to Strava</button>` : '';
      const gym = l.gym ? /^\d+$/.test(l.gym.stp || '') ? `<a class="svl" href="https://www.strava.com/activities/${l.gym.stp}" target="_blank" rel="noopener">View gym on Strava</a>` : `<button type="button" class="stgo" data-st="${k}G">Post gym to Strava</button>` : '';
      return run + gym;
    };

    const dlg = document.createElement('dialog'); dlg.id = 'stdlg'; dlg.setAttribute('aria-label', 'Post to Strava'); document.body.appendChild(dlg);
    const TY = [['Run', 'Run'], ['Walk', 'Walk'], ['Ride', 'Bike ride'], ['Swim', 'Swim'], ['WeightTraining', 'Weights'], ['Workout', 'Other workout']];
    const mi = () => TK.S.p.du === 'mi';
    const secs = v => { v = String(v).trim(); const t = v.includes(':') ? TK.parseT(v) : parseFloat(v) * 60; return isFinite(t) ? Math.round(t) : NaN; };

    function open(key) {
      const isGym = /G$/.test(key), k = key.replace('G', ''), l = TK.S.logs[k], g = l && l.gym; if (!l || (isGym && !g)) return;
      const txt = (l.note || '') + ' ' + (l.desc || '');
      const type = isGym ? 'WeightTraining' : /\b(bike|cycling|elliptical)\b/i.test(txt) ? 'Ride' : /\b(pool|swim)/i.test(txt) ? 'Swim' : 'Run';
      const name = isGym ? 'Gym' : l.note || 'Run';
      const desc = isGym ? [...Object.entries(g.ex || {}).map(([n, w]) => n + ': ' + w), g.note].filter(Boolean).join('\n')
        : [tidy(l.desc), l.times && 'Reps: ' + String(l.times).split(/[ ,]+/).filter(Boolean).join(', ')].filter(Boolean).join('\n');
      const min = (isGym ? g.min : l.min) || '', at = new Date((isGym ? g.saved : l.saved) || Date.now());
      // Logged the same day: it most likely ended about when it was logged. Another day: the runner picks the time.
      let when = '17:00';
      if (keyOf(at) === k) { const b = new Date(at - (secs(min) || 3600) * 1000); when = keyOf(b) === k ? String(b.getHours()).padStart(2, '0') + ':' + String(b.getMinutes()).padStart(2, '0') : '00:00'; }
      const km = isGym ? '' : l.km ? (mi() ? String(+(l.km / 1.609344).toFixed(2)) : l.km) : '';
      dlg.innerHTML = `<h2>Post to Strava</h2><form><label>Name<input name="name" maxlength="100" required value="${esc(name)}"></label>
<div class="g"><label>Time in minutes<input name="min" inputmode="decimal" required placeholder="e.g. 45" value="${esc(min)}"></label><label>Started at<input name="at" type="time" required value="${when}"></label>
<label>Type<select name="type">${TY.map(([v, n]) => `<option value="${v}"${v === type ? ' selected' : ''}>${n}</option>`).join('')}</select></label><label>Distance (${mi() ? 'mi' : 'km'})<input name="km" inputmode="decimal" placeholder="optional" value="${esc(km)}"></label></div>
<label>Description<textarea name="desc" rows="4" maxlength="2000">${esc(desc)}</textarea></label>
<label class="stfill"><input type="checkbox" name="me"> Only I can see it on Strava</label>
<p class="err" role="alert" hidden></p><div class="nav"><button type="submit" class="stgo">Post</button><button type="button" data-x>Cancel</button></div></form>`;
      const f = dlg.querySelector('form'), err = f.querySelector('.err'), go = f.querySelector('[type=submit]');
      const bad = t => { err.textContent = t; err.hidden = false; };
      let force = false;
      f.querySelector('[data-x]').onclick = () => dlg.close();
      f.onsubmit = async e => {
        e.preventDefault(); err.hidden = true;
        const s = secs(f.min.value), d = parseFloat(f.km.value) || 0, m = Math.round(d * (mi() ? 1609.344 : 1000));
        if (!(s >= 60 && s <= 86400)) return bad('Type how long it took, in minutes.');
        if (new Date(k + 'T' + f.at.value) > new Date()) return bad('That start time is still to come. Pick when you started.');
        go.disabled = true; go.textContent = 'Posting…';
        let r; try { r = await api('/strava/post', { name: f.elements.name.value, type: f.type.value, start: k + 'T' + f.at.value, s, m, desc: f.desc.value, only_me: f.me.checked, force }); } catch (x) { r = { error: 'offline' }; }
        go.disabled = false; go.textContent = 'Post';
        if (r.exists) { force = true; go.textContent = 'Post anyway'; return bad('Strava already has "' + r.exists + '" that day, maybe from your watch. Posting makes a second one.'); }
        if (r.error === 'no_write' || r.error === 'not_connected') { dlg.close(); set(KW, null); show(); return ask(); }
        if (!r.id) return bad(r.error === 'slow_down' ? 'Strava is busy right now. Try again in 15 minutes.' : 'Strava did not take it just now. Nothing was posted. Try again in a minute.');
        const cur = TK.S.logs[k];
        if (cur) { if (isGym) { if (cur.gym) cur.gym.stp = r.id; } else { cur.stp = r.id; if (!cur.min) cur.min = String(Math.round(s / 60)); if (!cur.km && m) cur.km = (m / 1000).toFixed(2); } cur.saved = Date.now(); save({ log: k }); }
        dlg.close(); render(); say('Posted to Strava.');
      };
      dlg.showModal();
    }
    function ask() {
      dlg.innerHTML = '<h2>Allow posting to Strava</h2><p>TrackKick can read your Strava runs but can\'t post yet. Strava will ask you once. Leave the box about uploading activities ticked, then come back here.</p><div class="nav"><button type="button" class="stgo" data-y>Allow on Strava</button><button type="button" data-x>Cancel</button></div>';
      dlg.querySelector('[data-y]').onclick = () => { dlg.close(); allow(); }; dlg.querySelector('[data-x]').onclick = () => dlg.close();
      dlg.showModal();
    }
    document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-st]'); if (!b) return; can() ? open(b.dataset.st) : ask(); });

    // Runs from the last week that were the planned workout get it as their description. The server only fills empty ones.
    let filling = false;
    async function fill(runs) {
      if (!can() || filling || TK.S.p.stfill === 0) return;
      filling = true;
      try {
        const cut = keyOf(new Date(Date.now() - 7 * 864e5)), done = new Set(JSON.parse(get(KF) || '[]')), by = {};
        for (const a of runs) if (a.date >= cut && /^\d+$/.test(String(a.id))) (by[a.date] = by[a.date] || []).push(a);
        let n = 0;
        for (const k in by) {
          for (const x of TK.planned(k)) {
            // One run per planned workout: the best match that day
            const best = by[k].map(a => ({ a, r: match(a, x) })).filter(q => q.r).sort((p, q) => q.r.score - p.r.score)[0];
            if (!best || done.has(String(best.a.id)) || (best.a.desc || '').trim()) continue;
            const r = await api('/strava/describe', { id: String(best.a.id), text: describe(best.a, x, best.r.splits) });
            if (r.error === 'no_write') { set(KW, null); show(); return; }
            if (r.ok || r.skipped) { done.add(String(best.a.id)); if (r.ok) n++; }
          }
        }
        set(KF, JSON.stringify([...done].slice(-200)));
        if (n) say('Added your planned workout to ' + (n === 1 ? 'a run' : n + ' runs') + ' on Strava.');
      } catch (e) {} finally { filling = false; }
    }
    return {
      fill,
      can(w) {
        const was = known + '|' + can(); known = !!ses(); set(KW, w ? '1' : null);
        if (get(KWANT) && ses() && !localStorage.getItem('trackkick.strava.pair')) { set(KWANT, null); say(w ? 'Done. TrackKick can post to Strava now.' : 'Strava is connected, but posting was not allowed. Try again and leave the upload box ticked.'); }
        show(); if (was !== known + '|' + can()) render();
      }
    };
  }
})();
