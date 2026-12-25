// TrackKick accounts: sign in with an emailed link or code, or with Strava. Once signed in, the plan saves
// online (on the sync server) and is the same on every device the runner signs in on. Signed out, nothing changes:
// the plan stays on this device only.
(() => {
  const TK = window.TK, { say, $ } = TK;
  const SV = 'https://trackkick-sync.avery-skeleton.workers.dev';
  const KA = 'trackkick.acct', KR = 'trackkick.acct.rev', KD = 'trackkick.acct.dirty', KF = 'trackkick.acct.first',
    KE = 'trackkick.acct.who', KP = 'trackkick.acct.pair', KM = 'trackkick.acct.mail',
    KS = 'trackkick.strava', KSP = 'trackkick.strava.pair', KSD = 'trackkick.strava.done5', LS = 'trackweek.v1';
  const ls = {
    get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} },
    del: (...ks) => ks.forEach(k => { try { localStorage.removeItem(k); } catch (e) {} })
  };
  const acct = () => ls.get(KA);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  async function api(path, body, method) {
    const h = { 'content-type': 'application/json' };
    if (acct()) h.Authorization = 'Bearer ' + acct();
    const r = await fetch(SV + path, { method: method || (body ? 'POST' : 'GET'), headers: h, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    j._s = r.status; return j;
  }

  /* ---------- keeping the plan in step with the account ---------- */
  const hasPlan = S => !!(S && S.p && (S.p.onb || Object.keys(S.logs || {}).length));
  // Settings come from `mine`; day-by-day records (runs, swaps, missed, sick days) are joined, and for a run logged
  // on both, the one saved last wins.
  function merge(base, mine, first) {
    const out = { ...base, ...mine, p: { ...(base.p || {}), ...(mine.p || {}) } };
    for (const k of ['logs', 'swaps', 'miss', 'sick']) {
      if (!base[k] && !mine[k]) continue;
      const a = base[k] || {}, b = mine[k] || {}, m = { ...a };
      for (const d in b) { if (k === 'logs' && a[d] && (a[d].saved || 0) > (b[d].saved || 0)) continue; m[d] = b[d]; }
      out[k] = m;
    }
    // Meet results and best times: joined entry by entry (the one saved last wins), and a deletion on either device sticks.
    const later = (a, b) => (b && (b.at || 0) >= ((a && a.at) || 0)) ? b : a;
    const tomb = (a, b) => { const m = { ...(a || {}) }; for (const k in b || {}) m[k] = Math.max(m[k] || 0, b[k]); return m; };
    const join = (A, B, key, del) => { const m = new Map(); for (const x of A || []) m.set(key(x), x); for (const x of B || []) m.set(key(x), later(m.get(key(x)), x));
      return [...m.values()].filter(x => !(del[key(x)] >= (x.at || 0))); };
    if (base.meets || mine.meets || base.mdel || mine.mdel) {
      out.mdel = tomb(base.mdel, mine.mdel);
      const seen = new Set();
      out.meets = join(base.meets, mine.meets, x => x.id, out.mdel).filter(x => { if (!x.auto) return true; const k = x.date + '|' + x.ev + '|' + x.t; if (seen.has(k)) return false; seen.add(k); return true; });
    }
    const bp = base.p || {}, mp = mine.p || {};
    if (bp.fpb || mp.fpb || bp.fdel || mp.fdel) { out.p.fdel = tomb(bp.fdel, mp.fdel); out.p.fpb = join(bp.fpb, mp.fpb, x => String(x.d), out.p.fdel); }
    // Settings: the newest change to each one wins (S.p.pt). Without dates, a personal best never goes backwards
    // because the other device hadn't seen it yet.
    const secs = t => { const a = String(t || '').split(':').map(Number); return a.length && a.every(isFinite) && String(t).trim() ? a.reduce((s, v) => s * 60 + v, 0) : NaN; };
    const at = p => p.pt || {}, bt = at(bp), mt = at(mp);
    for (const k of new Set([...Object.keys({ ...bp, ...mp }), ...Object.keys({ ...bt, ...mt })])) {
      if (k === 'pt' || k === 'fpb' || k === 'fdel') continue;
      const x = bt[k] || 0, y = mt[k] || 0;
      // Changed on both: the newest change wins, so a time the runner corrected (even to a slower one) or cleared stays that way.
      if (!first && x !== y) { const w = x > y ? bp : mp; if (k in w) out.p[k] = w[k]; else delete out.p[k]; continue; }
      if (/^pb/.test(k) && k !== 'pbSeen') { const c = secs(bp[k]), d = secs(mp[k]); if (isFinite(c) && (!isFinite(d) || c < d)) out.p[k] = bp[k]; }
    }
    if (bp.pt || mp.pt) out.p.pt = first ? { ...bt, ...mt } : tomb(bt, mt);
    // Saved schedules: joined one by one, deletions stick. What's in use now (usual runs, running days) moves as one set:
    // the last save or swap wins, except on a first sign-in, where the account's set wins. Past switches are all kept.
    if (base.schAt || mine.schAt) {
      out.schDel = tomb(base.schDel, mine.schDel);
      out.sch = join(base.sch, mine.sch, x => x.id, out.schDel);
      const H = new Map(); for (const x of [...(base.schH || []), ...(mine.schH || [])]) H.set(x.to, x);
      out.schH = [...H.values()].sort((a, b) => a.to < b.to ? -1 : 1);
      const w = !first && (base.schAt || 0) > (mine.schAt || 0) ? base : mine;
      out.fixed = w.fixed || out.fixed; out.schCur = w.schCur || null; out.schAt = w.schAt || 1;
      if (w.p && w.p.days) out.p.days = w.p.days;
    }
    // calculator times: the set saved last wins
    if (base.calc || mine.calc) out.calc = ((base.calc && base.calc.at) || 0) > ((mine.calc && mine.calc.at) || 0) ? base.calc : mine.calc;
    if (base.pbSeen || mine.pbSeen) out.pbSeen = [...new Set([...(base.pbSeen || []), ...(mine.pbSeen || [])])].slice(-400);
    return out;
  }
  const snap = () => JSON.parse(JSON.stringify(TK.S));

  let busy = false, again = false, tm = null, edits = 0;
  async function push() {
    if (!acct()) return;
    if (busy) { again = true; return; }
    busy = true;
    try {
      for (let i = 0; i < 3; i++) {
        const n = edits, r = await api('/plan', { base: +ls.get(KR) || 0, S: snap() }, 'PUT');
        // Still unsaved if something was changed while this was on its way.
        if (r._s === 200) { ls.set(KR, String(r.rev)); if (n === edits) ls.del(KD); else again = true; break; }
        // Changed on another device meanwhile: join both, keeping this device's settings, and try again.
        if (r._s === 409) { if (r.S) TK.setS(merge(r.S, TK.S)); ls.set(KR, String(r.rev || 0)); continue; }
        if (r._s === 401) { lost(); break; }
        break;
      }
    } catch (e) { clearTimeout(tm); tm = setTimeout(push, 20000); } // no connection: try again soon
    busy = false; status();
    if (again) { again = false; push(); }
  }

  // Returns true when this device's plan was replaced by the one in the account.
  async function pull() {
    if (!acct()) return false;
    try {
      const r = await api('/plan');
      if (r._s === 401) { lost(); return false; }
      if (r._s !== 200) return false;
      const first = !!ls.get(KF);
      ls.del(KF);
      if (!r.rev) { if (hasPlan(TK.S)) { ls.set(KD, '1'); await push(); } return false; }
      if (first) {
        // First sign-in on this device: the account's settings win; runs logged here are added to it.
        const here = hasPlan(TK.S);
        ls.set(KR, String(r.rev));
        TK.setS(here ? merge(snap(), r.S, true) : r.S);
        if (here) { ls.set(KD, '1'); await push(); }
        return true;
      }
      if (r.rev > (+ls.get(KR) || 0)) {
        const dirty = !!ls.get(KD);
        ls.set(KR, String(r.rev));
        TK.setS(dirty ? merge(r.S, TK.S) : r.S);
        if (dirty) await push();
        return true;
      }
      if (ls.get(KD)) await push();
    } catch (e) {}
    return false;
  }

  TK.onSave = () => {
    if (!acct()) return;
    edits++; ls.set(KD, '1'); status();
    clearTimeout(tm); tm = setTimeout(push, 1200);
  };

  /* ---------- signing in and out ---------- */
  async function signedIn(session) {
    ls.set(KA, session); ls.set(KF, '1'); ls.del(KR, KP, KM);
    let me = {};
    try { me = await api('/auth/me'); } catch (e) {}
    ls.set(KE, me.email || (me.strava ? 'Strava' : ''));
    // Bring the account's Strava connection to this device, or add this device's Strava to the account.
    const gotStrava = !!(me.ss && !ls.get(KS));
    if (gotStrava) ls.set(KS, me.ss);
    else if (ls.get(KS) && !me.strava) { try { await api('/auth/strava', { strava: ls.get(KS) }); ls.set(KE, me.email || 'Strava'); } catch (e) {} }
    const replaced = await pull();
    if (replaced || gotStrava) { sessionStorage.setItem('tk.signed', '1'); location.replace(location.pathname); return; }
    hide(); status();
    say('Signed in. Your plan now saves to your TrackKick account.');
  }

  // Sign in with Strava, or add Strava to the signed-in account, using this device's Strava connection.
  async function viaStrava() {
    const ss = ls.get(KS);
    if (!ss) return false;
    try {
      const r = await api('/auth/strava', { strava: ss });
      if (!r.account) return false;
      if (acct()) { if (!ls.get(KE)) ls.set(KE, 'Strava'); status(); return true; }
      await signedIn(r.account); return true;
    } catch (e) { return false; }
  }
  TK.onStrava = () => viaStrava();

  function lost() { ls.del(KA, KR, KD, KF, KE); status(); say('You were signed out. Sign in again to keep saving your plan online.'); }

  async function signOut() {
    if (ls.get(KD)) await push();
    try { await api('/auth/out', {}); } catch (e) {}
    // The plan stays in the account; this device goes back to a fresh start.
    ls.del(KA, KR, KD, KF, KE, KP, KM, KS, KSP, KSD, LS);
    sessionStorage.setItem('tk.out', '1');
    location.replace(location.pathname);
  }

  /* ---------- the sign-in box ---------- */
  const css = document.createElement('style');
  css.textContent = `#acct{position:fixed;inset:0;z-index:60;background:#000a;display:flex;align-items:center;justify-content:center;padding:12px}
#acct .sh-in{max-width:460px;width:100%;box-sizing:border-box}#acct h2{margin:0 0 8px}#acct .acs{display:flex;flex-direction:column;gap:10px}
#acct .acor{text-align:center;color:var(--mute);margin:2px 0}#acct .acmsg{margin:0;min-height:1.2em;color:var(--gold)}#acct .acmsg:empty{display:none}
#acct .stv{background:#fc4c02;border-color:#fc4c02;color:#fff}#acct .accode{font:700 28px 'Barlow Condensed',sans-serif;letter-spacing:.3em;text-align:center}
.top{position:relative}.topbar .acbtn{position:static;min-height:36px;padding:0 12px;font-size:14px}.acbtn{position:absolute;z-index:5;top:max(10px,calc(env(safe-area-inset-top) + 6px));right:max(12px,env(safe-area-inset-right));min-height:36px;padding:0 12px;font-size:14px}`;
  document.head.appendChild(css);
  const box = document.createElement('div');
  box.id = 'acct'; box.hidden = true;
  box.innerHTML = '<div class="sh-in" role="dialog" aria-modal="true" aria-label="Your TrackKick account"><div id="acctc"></div></div>';
  document.body.appendChild(box);
  const msg = t => { const m = $('acmsg'); if (m) m.textContent = t || ''; };

  function view() {
    const c = $('acctc');
    if (acct()) {
      const who = ls.get(KE);
      c.innerHTML = `<div class="acs"><h2>Your account</h2>
<p style="margin:0">Signed in ${who === 'Strava' ? 'with <b>Strava</b>' : who ? 'as <b>' + esc(who) + '</b>' : ''}. Your plan saves online by itself, so it's the same on every phone or computer you sign in on.</p>
<p class="hint" style="margin:0" id="acst"></p>
${who === 'Strava' ? `<label for="acem">Add your email, to sign in on devices without Strava</label>
<input id="acem" type="email" inputmode="email" autocomplete="email" autocapitalize="off" placeholder="you@example.com" value="${esc(ls.get(KM) || '')}">
<button type="button" class="pri" data-ac="send">${ls.get(KP) ? 'Send the link again' : 'Email me a link to add it'}</button>
<p class="acmsg" id="acmsg" role="status">${ls.get(KP) ? 'Tap the link in the email we sent to ' + esc(ls.get(KM)) + ' to add it.' : ''}</p>` : ''}
<button type="button" class="sv" data-ac="out">Sign out of this device</button>
<p class="hint" style="margin:0">Signing out clears the plan from this device only. It stays safe in your account.</p>
<button type="button" data-ac="close">Close</button></div>`;
      status(); if (ls.get(KP)) poll(); return;
    }
    const mail = ls.get(KM);
    if (mail && ls.get(KP)) {
      c.innerHTML = `<div class="acs"><h2>Check your email</h2>
<p style="margin:0">We sent a sign-in link to <b>${esc(mail)}</b>. Tap it on this device or any other, and TrackKick signs in here by itself.</p>
<label for="accode">Or type the 6-digit code from the email</label>
<input id="accode" class="accode" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="······">
<button type="button" class="pri" data-ac="code">Sign in</button>
<p class="acmsg" id="acmsg" role="status"></p>
<p class="hint" style="margin:0">Nothing there? Give it a minute and check your junk or spam folder.</p>
<button type="button" class="sv" data-ac="back">Use a different email</button>
<button type="button" data-ac="close">Close</button></div>`;
      poll(); return;
    }
    c.innerHTML = `<div class="acs"><h2>Sign in to TrackKick</h2>
<p class="hint" style="margin:0">Save your plan online and open it on any phone or computer. No password needed.</p>
<label for="acem">Email</label>
<input id="acem" type="email" inputmode="email" autocomplete="email" autocapitalize="off" placeholder="you@example.com" value="${esc(mail || '')}">
<button type="button" class="pri" data-ac="send">Email me a sign-in link</button>
<p class="acor">or</p>
<button type="button" class="stv" data-ac="strava">Sign in with Strava</button>
<p class="acmsg" id="acmsg" role="status"></p>
<button type="button" class="sv" data-ac="close">Not now</button></div>`;
  }
  function show() { view(); box.hidden = false; document.body.style.overflow = 'hidden'; }
  function hide() { box.hidden = true; if ($('sheet') && $('sheet').hidden) document.body.style.overflow = ''; }

  let pt = null;
  function poll() {
    clearTimeout(pt);
    const pair = ls.get(KP);
    if (!pair) return;
    pt = setTimeout(async () => {
      if (document.visibilityState === 'visible') {
        try {
          const r = await api('/auth/claim?pair=' + pair);
          // Signed in already: the email was added to this account.
          if (r.account && acct()) { ls.set(KE, ls.get(KM) || ls.get(KE)); ls.del(KP, KM); status(); view(); say('Email added. You can now sign in with it on any device.'); return; }
          if (r.account) { await signedIn(r.account); return; }
        } catch (e) {}
      }
      if (!box.hidden) poll();
    }, 3000);
  }

  const newPair = () => (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now() + String(Math.random()).slice(2)).toLowerCase();
  box.addEventListener('click', async e => {
    if (e.target === box) return hide();
    const b = e.target.closest('[data-ac]'); if (!b) return;
    const a = b.dataset.ac;
    if (a === 'close') return hide();
    if (a === 'back') { ls.del(KP); return view(); }
    if (a === 'out') { b.disabled = true; b.textContent = 'Signing out…'; return signOut(); }
    if (a === 'strava') {
      if (await viaStrava()) return;
      const pair = newPair();
      ls.set(KSP, pair);
      window.open(SV + '/connect?pair=' + pair, '_blank') || (location.href = SV + '/connect?pair=' + pair);
      msg('Approve TrackKick on Strava, then come back here.');
      return;
    }
    if (a === 'send') {
      const email = ($('acem').value || '').trim();
      if (!/^\S+@\S+\.\S+$/.test(email)) return msg("That email doesn't look right.");
      b.disabled = true; b.textContent = 'Sending…'; msg('');
      const pair = newPair();
      try {
        const r = await api('/auth/email', { email, pair });
        if (r.ok) { ls.set(KP, pair); ls.set(KM, email); return view(); }
        if (r._s === 401) { lost(); return view(); }
        msg(r.error === 'bad_email' ? "That email doesn't look right."
          : r.error === 'slow_down' ? 'Too many tries. Wait a few minutes, then try again.'
          : r.error === 'mail_not_set_up' ? "Email sign-in isn't switched on yet. Use Sign in with Strava for now."
          : 'The email could not be sent just now. Try again in a minute.');
      } catch (x) { msg('TrackKick could not be reached. Check your internet and try again.'); }
      b.disabled = false; b.textContent = 'Email me a sign-in link';
      return;
    }
    if (a === 'code') {
      const code = ($('accode').value || '').replace(/\D/g, '');
      if (code.length !== 6) return msg('Type all 6 numbers from the email.');
      b.disabled = true; msg('');
      try {
        const r = await api('/auth/code', { pair: ls.get(KP), code });
        if (r.account) return signedIn(r.account);
        msg(r.error === 'wrong_code' ? "That code isn't right. Check you're using the newest email."
          : r.error === 'expired' ? 'That code has expired. Tap Use a different email to get a new one.'
          : 'Not signed in yet. Try again in a moment.');
      } catch (x) { msg('TrackKick could not be reached. Check your internet and try again.'); }
      b.disabled = false;
    }
  });
  box.addEventListener('keydown', e => {
    if (e.key === 'Escape') return hide();
    if (e.key !== 'Enter') return;
    const q = box.querySelector(e.target.id === 'accode' ? '[data-ac=code]' : e.target.id === 'acem' ? '[data-ac=send]' : null);
    if (q) { e.preventDefault(); q.click(); }
  });
  document.addEventListener('click', e => { if (e.target.closest('[data-signin]')) { e.stopPropagation(); show(); } }, true);

  // A button at the top of the app shows who is signed in, or offers to sign in.
  const hb = document.createElement('button');
  hb.type = 'button'; hb.className = 'sv acbtn'; hb.setAttribute('data-signin', '');
  // Top-right corner of the page.
  const top = $('topbar') || document.querySelector('header.top') || document.body; top.appendChild(hb);

  function status() {
    const who = ls.get(KE), on = !!acct(), dirty = !!ls.get(KD);
    hb.textContent = on ? 'Signed in ✓' : 'Sign in';
    hb.title = on && who ? 'Signed in as ' + who : 'Save your plan online and use it on any device';
    const sv = $('save');
    if (sv) sv.textContent = on ? (dirty ? 'Saving to your account…' : 'Saved to your account.') : 'Saved on this phone.';
    const st = $('acst');
    if (st) st.textContent = dirty ? 'Saving your latest changes…' : 'Everything is saved.';
  }

  /* ---------- start ---------- */
  (async () => {
    // Opened from the emailed link's "use TrackKick in this browser" button.
    const m = location.hash.match(/^#acct=([a-z0-9]{20,80})$/);
    if (m) { history.replaceState(null, '', location.pathname); await signedIn(m[1]); return; }
    if (sessionStorage.getItem('tk.signed')) { sessionStorage.removeItem('tk.signed'); setTimeout(() => say('Signed in. Your plan is here and saves to your account.'), 300); }
    if (sessionStorage.getItem('tk.out')) { sessionStorage.removeItem('tk.out'); setTimeout(() => say('Signed out. Your plan is safe in your account: sign in to get it back.'), 300); }
    status();
    if (acct()) { await pull(); status(); }
    // Already connected to Strava but not signed in (everyone who used TrackKick before accounts): that's a Strava sign-in.
    else if (ls.get(KS)) await viaStrava();
    if (ls.get(KP)) poll();
  })();
  const flush = () => { if (acct() && ls.get(KD)) { clearTimeout(tm); push(); } };
  window.addEventListener('online', flush);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return flush(); // leaving the app: save now
    if (acct()) pull().then(status);
    if (ls.get(KP)) poll();
  });
})();
