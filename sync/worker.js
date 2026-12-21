// TrackKick sync server (Cloudflare Worker).
// Lets a runner connect Strava once; new runs then arrive by webhook and are kept
// in KV so the app can pull them. With the runner's permission it also posts workouts to Strava. It also holds TrackKick accounts (sign in by email link/code or with Strava)
// and each account's saved plan, and TrackKick Premium (Stripe). Secrets: STRAVA_CLIENT_SECRET, RESEND_API_KEY (sign-in emails),
// STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET (Premium; payments stay off until they are set),
// GARMIN_CLIENT_ID and GARMIN_CLIENT_SECRET (Garmin Connect sync; off until they are set).
// Vars: STRAVA_CLIENT_ID, APP_URL, VERIFY_TOKEN, MAIL_FROM.
const API = 'https://www.strava.com/api/v3';
const KEEP = 120; // runs kept per athlete

export default {
  async fetch(req, env, ctx) {
    // keys pasted into GitHub secrets can carry a stray space or newline; Garmin's consent page then fails with
    // "We could not give this application the permissions you requested", so use them trimmed
    env = Object.assign(Object.create(Object.getPrototypeOf(env)), env);
    for (const k of ['GARMIN_CLIENT_ID', 'GARMIN_CLIENT_SECRET', 'STRAVA_CLIENT_ID', 'STRAVA_CLIENT_SECRET']) if (typeof env[k] === 'string') env[k] = env[k].trim();
    const url = new URL(req.url);
    // The app lives on APP_URL; the old GitHub Pages address still works while runners move over.
    const ok = [new URL(env.APP_URL).origin, 'https://askelhorn.github.io'], ro = req.headers.get('Origin') || '';
    const origin = ok.includes(ro) ? ro : ok[0];
    const cors = { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET,POST,PUT', 'Vary': 'Origin' };
    const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json', ...cors } });
    try {
      if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
      const p = url.pathname;

      if (p === '/connect') {
        const pair = url.searchParams.get('pair') || '';
        if (!/^[a-z0-9-]{16,80}$/.test(pair)) return new Response('Open this from the TrackKick app.', { status: 400 });
        const q = new URLSearchParams({ client_id: env.STRAVA_CLIENT_ID, redirect_uri: url.origin + '/callback', response_type: 'code', approval_prompt: 'auto', scope: 'read,activity:read_all,activity:write', state: pair });
        return Response.redirect('https://www.strava.com/oauth/authorize?' + q, 302);
      }

      if (p === '/callback') {
        const code = url.searchParams.get('code'), pair = url.searchParams.get('state') || '';
        if (!code || !/^[a-z0-9-]{16,80}$/.test(pair)) return page(env, 'Strava was not connected', 'You can close this and try again from TrackKick.');
        const t = await token(env, { grant_type: 'authorization_code', code });
        if (!t.athlete) return page(env, 'Strava could not connect', 'Close this and try again from TrackKick in a minute.');
        const id = String(t.athlete.id);
        await env.KV.put('tok:' + id, JSON.stringify({ a: t.access_token, r: t.refresh_token, e: t.expires_at, ...(/activity:write/.test(url.searchParams.get('scope') || '') ? { w: Date.now() } : {}) }));
        const sess = crypto.randomUUID() + crypto.randomUUID().slice(0, 8);
        await env.KV.put('sess:' + sess, id);
        await env.KV.put('pair:' + pair, sess, { expirationTtl: 900 });
        ctx.waitUntil(backfill(env, id));
        return page(env, 'Strava connected', 'Go back to TrackKick. Your runs will fill in by themselves from now on.');
      }

      if (p === '/webhook' && req.method === 'GET') {
        if (url.searchParams.get('hub.verify_token') !== env.VERIFY_TOKEN) return new Response('no', { status: 403 });
        return new Response(JSON.stringify({ 'hub.challenge': url.searchParams.get('hub.challenge') }), { headers: { 'content-type': 'application/json' } });
      }

      if (p === '/webhook' && req.method === 'POST') {
        const ev = await req.json();
        ctx.waitUntil(handle(env, ev));
        return new Response('ok');
      }

      // Moving phones or addresses: the old app leaves its saved plan here for an hour under a short code; the new app collects it once.
      if (p === '/handoff' && req.method === 'POST') {
        const body = await req.text();
        if (!body || body.length > 300000) return json({ error: 'too big' }, 400);
        const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', b = crypto.getRandomValues(new Uint8Array(6));
        const code = [...b].map(x => A[x % A.length]).join('');
        await env.KV.put('ho:' + code, body, { expirationTtl: 3600 });
        return json({ code });
      }
      if (p === '/handoff') {
        const code = (url.searchParams.get('code') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        const v = code.length === 6 && await env.KV.get('ho:' + code);
        if (!v) return json({ error: 'not found' }, 404);
        await env.KV.delete('ho:' + code);
        return new Response(v, { headers: { 'content-type': 'application/json', ...cors } });
      }

      if (p.startsWith('/garmin/')) { const r = await garmin(req, env, ctx, url, p, json); if (r) return r; }
      if (p === '/stripe' && req.method === 'POST') return await stripeHook(req, env);
      if (p.startsWith('/pay/')) { const r = await pay(req, env, url, p, json); if (r) return r; }
      if (p.startsWith('/auth/') || p === '/plan') {
        const r = await accounts(req, env, url, p, json);
        if (r) return r;
      }

      if (p === '/claim') {
        const pair = url.searchParams.get('pair') || '';
        const s = /^[a-z0-9-]{16,80}$/.test(pair) && await env.KV.get('pair:' + pair);
        if (!s) return json({ pending: true });
        await env.KV.delete('pair:' + pair);
        return json({ session: s });
      }

      // Calls from the app carry the session in the Authorization header.
      const sess = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
      const id = sess && await env.KV.get('sess:' + sess);
      if (p === '/runs') {
        if (!id) return json({ error: 'not_connected' }, 401);
        let runs = JSON.parse(await env.KV.get('runs:' + id) || '[]');
        // bf5: redo the 3-week import once (bf2 newest-first, bf3 descriptions, bf4 effort and Relative Effort, bf5 peak heart rate).
        if (!id.startsWith('g:') && (!runs.length || !await env.KV.get('bf5:' + id))) { await backfill(env, id); runs = JSON.parse(await env.KV.get('runs:' + id) || '[]'); }
        // w: the runner let TrackKick post to Strava (asked for since Dec 2026; earlier connections are read-only until they reconnect)
        const w = !id.startsWith('g:') && !!(await getJ(env, 'tok:' + id) || {}).w;
        return json({ runs, w });
      }
      if (p.startsWith('/strava/') && req.method === 'POST') {
        if (!id || id.startsWith('g:')) return json({ error: 'not_connected' }, 401);
        return await stravaWrite(env, id, p, await req.json().catch(() => ({})), json);
      }
      if (p === '/disconnect' && req.method === 'POST') {
        if (!id) return json({ ok: true });
        if (id.startsWith('g:')) { await garminDrop(env, id.slice(2), true); await env.KV.delete('sess:' + sess); return json({ ok: true }); }
        const tk = await access(env, id);
        if (tk) await fetch('https://www.strava.com/oauth/deauthorize', { method: 'POST', headers: { Authorization: 'Bearer ' + tk } }).catch(() => {});
        await forget(env, id); await env.KV.delete('sess:' + sess);
        return json({ ok: true });
      }
      return json({ error: 'not_found' }, 404);
    } catch (e) {
      return json({ error: 'server', detail: String(e && e.message || e).slice(0, 200) }, 500);
    }
  }
};

async function token(env, body) {
  const r = await fetch('https://www.strava.com/oauth/token', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_id: env.STRAVA_CLIENT_ID, client_secret: env.STRAVA_CLIENT_SECRET, ...body }) });
  return r.json();
}

async function access(env, id) {
  const t = JSON.parse(await env.KV.get('tok:' + id) || 'null');
  if (!t) return null;
  if (t.e > Date.now() / 1000 + 120) return t.a;
  const n = await token(env, { grant_type: 'refresh_token', refresh_token: t.r });
  if (!n.access_token) return null;
  await env.KV.put('tok:' + id, JSON.stringify({ ...t, a: n.access_token, r: n.refresh_token, e: n.expires_at }));
  return n.access_token;
}

async function sget(env, id, path) {
  const tk = await access(env, id);
  if (!tk) return null;
  const r = await fetch(API + path, { headers: { Authorization: 'Bearer ' + tk } });
  return r.ok ? r.json() : null;
}

/* ---------- posting to Strava ----------
   /strava/post      a workout logged in TrackKick becomes a new Strava activity (the runner taps Post)
   /strava/describe  the planned workout goes into the description of a run already on Strava. The app decides whether the run
                     was that workout; the server never overwrites words that are there, and fills each run once at most. */
const MADE = 'Logged with TrackKick';
// The block TrackKick writes into a description. It is taken out again on import, so a plan never comes back as the runner's own comment.
const FILLED = /Planned workout: [\s\S]*?Planned with TrackKick/;
const TYPES = ['Run', 'Walk', 'Ride', 'Swim', 'WeightTraining', 'Workout'];
// Posts from TrackKick are in its log already, so they aren't imported back.
const ours = a => !!a.manual && String(a.description || '').includes(MADE);

async function ssend(env, id, method, path, form) {
  const tk = await access(env, id);
  if (!tk) return { status: 401 };
  const r = await fetch(API + path, { method, headers: { Authorization: 'Bearer ' + tk, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString() });
  // Strava says the permission is gone: ask for it again next time.
  if (r.status === 401 || r.status === 403) { const t = await getJ(env, 'tok:' + id); if (t && t.w) { delete t.w; await putJ(env, 'tok:' + id, t); } }
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

async function stravaWrite(env, id, p, b, json) {
  const t = await getJ(env, 'tok:' + id) || {};
  if (!t.w) return json({ error: 'no_write' }, 403);
  const fail = r => r.status === 401 || r.status === 403 ? json({ error: 'no_write' }, 403) : json({ error: r.status === 429 ? 'slow_down' : 'strava', status: r.status }, r.status === 429 ? 429 : 502);

  if (p === '/strava/post') {
    const name = String(b.name || '').trim().slice(0, 100), start = String(b.start || ''), s = Math.round(+b.s), m = Math.round(+b.m || 0);
    if (!name || !TYPES.includes(b.type) || !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(start) || !(s >= 60 && s <= 86400) || !(m >= 0 && m <= 300000)) return json({ error: 'bad_workout' }, 400);
    // A watch may have put this workout on Strava already: say so before making a second one.
    if (!b.force) {
      const list = await sget(env, id, '/athlete/activities?per_page=50');
      const fam = x => /run/i.test(x) ? 'Run' : /ride/i.test(x) ? 'Ride' : x;
      const same = Array.isArray(list) && list.find(a => String(a.start_date_local || '').slice(0, 10) === start.slice(0, 10) && fam(a.sport_type || a.type || '') === b.type);
      if (same) return json({ exists: String(same.name || 'activity').slice(0, 100) });
    }
    if (!await limit(env, 'sp:' + id, 20)) return json({ error: 'slow_down' }, 429);
    const desc = String(b.desc || '').trim().slice(0, 2000);
    const r = await ssend(env, id, 'POST', '/activities', { name, sport_type: b.type, start_date_local: start + ':00Z', elapsed_time: String(s), description: (desc ? desc + '\n\n' : '') + MADE, ...(m ? { distance: String(m) } : {}), ...(b.only_me ? { visibility: 'only_me' } : {}) });
    return r.status === 201 || r.status === 200 ? json({ id: String(r.body.id_str || r.body.id || '') }) : fail(r);
  }

  if (p === '/strava/describe') {
    const aid = String(b.id || ''), text = String(b.text || '').trim().slice(0, 1500);
    if (!/^\d{1,20}$/.test(aid) || !text) return json({ error: 'bad_run' }, 400);
    const seen = await getJ(env, 'dsc:' + id) || [];
    if (seen.includes(aid)) return json({ skipped: 'done' });
    const a = await sget(env, id, '/activities/' + aid);
    if (!a) return json({ error: 'strava' }, 502);
    // Only runs from when posting was turned on (or the day before), and only an empty description.
    if (Date.parse(a.start_date) < t.w - 864e5) return json({ skipped: 'old' });
    if (!isRun(a) || String(a.description || '').trim()) return json({ skipped: 'has_words' });
    const r = await ssend(env, id, 'PUT', '/activities/' + aid, { description: 'Planned workout: ' + text + '\nPlanned with TrackKick' });
    if (r.status !== 200) return fail(r);
    await putJ(env, 'dsc:' + id, [...seen, aid].slice(-200));
    return json({ ok: true });
  }
  return json({ error: 'not_found' }, 404);
}

// Keep only what TrackKick uses: date, distance, time, heart rate and laps.
function slim(a) {
  return {
    id: a.id, date: String(a.start_date_local || '').slice(0, 10), at: String(a.start_date_local || ''), name: a.name || '', type: a.sport_type || a.type || '',
    desc: String(a.description || '').replace(FILLED, '').trim().slice(0, 500),
    rpe: a.perceived_exertion || 0, se: a.suffer_score || 0,
    m: Math.round(a.distance || 0), s: a.moving_time || a.elapsed_time || 0, hr: a.average_heartrate ? Math.round(a.average_heartrate) : 0,
    mx: a.max_heartrate ? Math.round(a.max_heartrate) : 0,
    // Strava's best efforts (fastest 400 m, 1 km, mile, 5K... inside the run) for best times
    be: (a.best_efforts || []).map(b => ({ m: Math.round(b.distance || 0), s: b.elapsed_time || b.moving_time || 0 })).filter(b => b.m && b.s),
    laps: (a.laps || []).map(l => ({ m: Math.round(l.distance || 0), s: l.elapsed_time || l.moving_time || 0, mx: l.max_heartrate ? Math.round(l.max_heartrate) : 0 }))
  };
}
const isRun = a => /run/i.test(a.sport_type || a.type || '');

async function store(env, id, act) {
  const runs = JSON.parse(await env.KV.get('runs:' + id) || '[]').filter(r => r.id !== act.id);
  runs.push(act); runs.sort((a, b) => b.date.localeCompare(a.date));
  await env.KV.put('runs:' + id, JSON.stringify(runs.slice(0, KEEP)));
}

async function handle(env, ev) {
  const id = String(ev.owner_id);
  if (ev.object_type === 'athlete' && ev.updates && String(ev.updates.authorized) === 'false') return forget(env, id);
  if (ev.object_type !== 'activity') return;
  if (ev.aspect_type === 'delete') {
    const runs = JSON.parse(await env.KV.get('runs:' + id) || '[]').filter(r => r.id !== ev.object_id);
    return env.KV.put('runs:' + id, JSON.stringify(runs));
  }
  const a = await sget(env, id, '/activities/' + ev.object_id);
  if (a && isRun(a) && !ours(a)) await store(env, id, slim(a));
}

// On first connect, pull the last 3 weeks so the current plan fills in.
async function backfill(env, id) {
  const after = Math.floor(Date.now() / 1000) - 21 * 86400;
  const list = await sget(env, id, '/athlete/activities?per_page=60');
  if (!Array.isArray(list)) return;
  // Keep the newest runs from the last 3 weeks (Strava lists newest first).
  const newest = list.filter(a => isRun(a) && Date.parse(a.start_date) / 1000 >= after).sort((a, b) => String(b.start_date).localeCompare(String(a.start_date))).slice(0, 30);
  const have = JSON.parse(await env.KV.get('runs:' + id) || '[]');
  const byId = new Map(have.map(r => [r.id, r]));
  for (const s of newest) {
    if (byId.has(s.id) && byId.get(s.id).mx !== undefined) continue;
    const a = await sget(env, id, '/activities/' + s.id);
    if (a && ours(a)) continue;
    byId.set(s.id, slim(a || s));
  }
  const runs = [...byId.values()].sort((a, b) => b.date.localeCompare(a.date)).slice(0, KEEP);
  await env.KV.put('runs:' + id, JSON.stringify(runs));
  await env.KV.put('bf5:' + id, '1');
}

async function forget(env, id) {
  await env.KV.delete('tok:' + id); await env.KV.delete('runs:' + id); await env.KV.delete('bf5:' + id); await env.KV.delete('dsc:' + id);
}

/* ---------- accounts ----------
   u:<uid> {email, sa, ss, c}   em:<email> uid   sa:<athlete> uid   as:<session> uid
   ml:<pair> {email, code, t, n} (15 min)   mlt:<link token> pair (15 min)   ap:<pair> session (15 min)
   plan:<uid> {rev, at, S} */
const PAIR = /^[a-z0-9-]{16,80}$/;
const rid = () => crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
const getJ = async (env, k) => JSON.parse(await env.KV.get(k) || 'null');
const putJ = (env, k, v, o) => env.KV.put(k, JSON.stringify(v), o);

async function newSession(env, uid) { const s = rid(); await env.KV.put('as:' + s, uid); return s; }
async function userFor(env, kind, key, extra) {
  let uid = await env.KV.get(kind + ':' + key);
  if (!uid) { uid = crypto.randomUUID(); await env.KV.put(kind + ':' + key, uid); }
  const u = await getJ(env, 'u:' + uid) || { c: Date.now() };
  Object.assign(u, extra); await putJ(env, 'u:' + uid, u);
  return uid;
}
async function limit(env, k, max) {
  const n = +(await env.KV.get('rl:' + k) || 0);
  if (n >= max) return false;
  await env.KV.put('rl:' + k, String(n + 1), { expirationTtl: 3600 });
  return true;
}

async function sendMail(env, to, subject, html, text) {
  const from = env.MAIL_FROM || 'TrackKick <signin@trackkick.ca>';
  if (env.RESEND_API_KEY) {
    const r = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: 'Bearer ' + env.RESEND_API_KEY, 'content-type': 'application/json' }, body: JSON.stringify({ from, to: [to], subject, html, text }) });
    if (!r.ok) throw new Error('mail ' + r.status + ' ' + (await r.text()).slice(0, 120));
    return;
  }
  if (env.EMAIL && env.EMAIL.send) { await env.EMAIL.send({ from, to, subject, html, text }); return; }
  throw new Error('no_mail');
}

async function finishEmail(env, pair) {
  const m = await getJ(env, 'ml:' + pair);
  if (!m) return null;
  await env.KV.delete('ml:' + pair); await env.KV.delete('mlt:' + m.t);
  let uid;
  if (m.uid) {
    uid = m.uid; await env.KV.put('em:' + m.email, uid);
    const u = await getJ(env, 'u:' + uid) || { c: Date.now() }; u.email = m.email; await putJ(env, 'u:' + uid, u);
  } else uid = await userFor(env, 'em', m.email, { email: m.email });
  await env.KV.put('ap:' + pair, await newSession(env, uid), { expirationTtl: 900 });
  return uid;
}

async function accounts(req, env, url, p, json) {
  const ip = req.headers.get('CF-Connecting-IP') || 'x';
  const form = /form/.test(req.headers.get('content-type') || '');
  const body = req.method === 'POST' || req.method === 'PUT' ? await (form ? req.formData().then(f => Object.fromEntries(f)) : req.json()).catch(() => ({})) : {};
  const tok = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const uid = tok && await env.KV.get('as:' + tok);

  if (p === '/auth/email' && req.method === 'POST') {
    const email = String(body.email || '').trim().toLowerCase(), pair = String(body.pair || '');
    if (!/^[^\s@<>"]{1,64}@[^\s@<>"]+\.[a-z]{2,}$/.test(email) || email.length > 120) return json({ error: 'bad_email' }, 400);
    if (!PAIR.test(pair)) return json({ error: 'bad_pair' }, 400);
    if (!await limit(env, 'e:' + email, 5) || !await limit(env, 'i:' + ip, 20)) return json({ error: 'slow_down' }, 429);
    const code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000)), t = rid();
    // Signed in already (say, with Strava): the email is added to that account instead of making a new one.
    await putJ(env, 'ml:' + pair, { email, code, t, n: 0, uid: uid || '' }, { expirationTtl: 900 });
    await env.KV.put('mlt:' + t, pair, { expirationTtl: 900 });
    const link = url.origin + '/auth/link?t=' + t;
    const html = `<div style="font-family:system-ui,sans-serif;font-size:16px;color:#222;max-width:480px">
<h2 style="margin:0 0 12px">Sign in to TrackKick</h2>
<p>Tap the button to sign in. The TrackKick app you asked from carries on by itself.</p>
<p><a href="${link}" style="display:inline-block;background:#b93a26;color:#fff;padding:12px 22px;border-radius:999px;text-decoration:none;font-weight:600">Sign in to TrackKick</a></p>
<p>Or type this code in the app:</p><p style="font-size:30px;font-weight:700;letter-spacing:6px;margin:4px 0 16px">${code}</p>
<p style="color:#777;font-size:13px">The link and code work once, for 15 minutes. If you didn't ask to sign in, you can ignore this email.</p></div>`;
    const text = `Sign in to TrackKick\n\nOpen this link: ${link}\n\nOr type this code in the app: ${code}\n\nThe link and code work once, for 15 minutes. If you didn't ask to sign in, ignore this email.`;
    try { await sendMail(env, email, 'Your TrackKick sign-in code: ' + code, html, text); }
    catch (e) { return json({ error: String(e.message) === 'no_mail' ? 'mail_not_set_up' : 'mail_failed', detail: String(e.message).slice(0, 160) }, 503); }
    return json({ ok: true });
  }

  // The emailed link opens a page with a button, so mail scanners that open links don't use it up.
  if (p === '/auth/link') {
    const t = String(url.searchParams.get('t') || body.t || '').replace(/[^a-z0-9]/g, '');
    const pair = t && await env.KV.get('mlt:' + t);
    if (!pair) return page(env, 'This link has expired', 'Sign-in links work once, for 15 minutes. Ask for a new one in TrackKick.');
    if (req.method !== 'POST') return page(env, 'Sign in to TrackKick', 'Tap the button to finish signing in.', `<form method="post" action="/auth/link"><input type="hidden" name="t" value="${t}"><button style="font:600 18px system-ui;color:#fff;background:#b93a26;border:0;padding:14px 26px;border-radius:999px">Sign in</button></form>`);
    const id = await finishEmail(env, pair);
    if (!id) return page(env, 'This link has expired', 'Ask for a new one in TrackKick.');
    const s = await newSession(env, id);
    return page(env, "You're signed in", 'Go back to the TrackKick app: it signs in by itself. To use TrackKick in this browser instead, tap below.', '', env.APP_URL + '#acct=' + s);
  }

  if (p === '/auth/code' && req.method === 'POST') {
    const pair = String(body.pair || ''), code = String(body.code || '').replace(/\D/g, '');
    const m = PAIR.test(pair) && await getJ(env, 'ml:' + pair);
    if (!m) return json({ error: 'expired' }, 400);
    if (m.code !== code) {
      m.n++;
      if (m.n >= 5) { await env.KV.delete('ml:' + pair); await env.KV.delete('mlt:' + m.t); return json({ error: 'expired' }, 400); }
      await putJ(env, 'ml:' + pair, m, { expirationTtl: 900 });
      return json({ error: 'wrong_code' }, 400);
    }
    await finishEmail(env, pair);
  }

  if (p === '/auth/claim' || p === '/auth/code') {
    const pair = String(url.searchParams.get('pair') || body.pair || '');
    const s = PAIR.test(pair) && await env.KV.get('ap:' + pair);
    if (!s) return json({ pending: true });
    await env.KV.delete('ap:' + pair);
    return json({ account: s });
  }

  // Sign in with Strava: the app already holds a Strava connection; turn it into an account (or link it to the signed-in one).
  if (p === '/auth/strava' && req.method === 'POST') {
    const ss = String(body.strava || ''), aid = ss && await env.KV.get('sess:' + ss);
    if (!aid) return json({ error: 'not_connected' }, 401);
    if (uid) {
      await env.KV.put('sa:' + aid, uid);
      const u = await getJ(env, 'u:' + uid) || {}; Object.assign(u, { sa: aid, ss }); await putJ(env, 'u:' + uid, u);
      return json({ account: tok });
    }
    const id = await userFor(env, 'sa', aid, { sa: aid, ss });
    return json({ account: await newSession(env, id) });
  }

  if (!uid) return json({ error: 'signed_out' }, 401);
  const u = await getJ(env, 'u:' + uid) || {};

  if (p === '/auth/me') return json({ email: u.email || '', strava: !!u.sa, ss: u.ss || '' });
  if (p === '/auth/out' && req.method === 'POST') { await env.KV.delete('as:' + tok); return json({ ok: true }); }

  if (p === '/plan' && req.method === 'GET') return json(await getJ(env, 'plan:' + uid) || { rev: 0 });
  if (p === '/plan' && req.method === 'PUT') {
    if (!body.S || !body.S.p) return json({ error: 'bad_plan' }, 400);
    if (JSON.stringify(body.S).length > 1000000) return json({ error: 'too_big' }, 413);
    const cur = await getJ(env, 'plan:' + uid) || { rev: 0 };
    if ((+body.base || 0) !== cur.rev) return json({ conflict: true, ...cur }, 409);
    const rev = cur.rev + 1;
    await putJ(env, 'plan:' + uid, { rev, at: Date.now(), S: body.S });
    return json({ rev });
  }
  return null;
}

function page(env, h, p, extra = '', link = env.APP_URL) {
  const esc = x => x.replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
  return new Response(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>TrackKick</title>
<body style="margin:0;font:18px system-ui;background:#0f0d0c;color:#f4ede8;display:grid;place-items:center;min-height:100vh;text-align:center">
<div style="padding:24px"><h1 style="color:#ffd60a">${esc(h)}</h1><p>${esc(p)}</p>
${extra}<p><a href="${esc(link)}" style="color:#fff;background:#b93a26;padding:12px 20px;border-radius:999px;text-decoration:none;display:inline-block">${extra ? 'Open TrackKick' : link === env.APP_URL ? 'Open TrackKick' : 'Use TrackKick in this browser'}</a></p></div>`,
    { headers: { 'content-type': 'text/html;charset=utf-8' } });
}

/* ---------- TrackKick Premium (Stripe) ----------
   CA$2.99 a month or CA$25 a year, 7 days free the first time. Stripe Checkout takes the payment and Stripe's own
   page manages the subscription; Stripe's webhook tells us when it starts, renews, changes or ends (prem:<uid>). */
const PLANS = { month: { amount: 299, interval: 'month' }, year: { amount: 2500, interval: 'year' } };
const TRIAL_DAYS = 7;
async function stripe(env, path, form, method) {
  const r = await fetch('https://api.stripe.com/v1/' + path, {
    method: method || (form ? 'POST' : 'GET'),
    headers: { Authorization: 'Bearer ' + env.STRIPE_SECRET_KEY, 'content-type': 'application/x-www-form-urlencoded' },
    body: form ? new URLSearchParams(form).toString() : undefined
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j.error && j.error.message) || 'stripe ' + r.status);
  return j;
}
const isPrem = s => !!s && ['active', 'trialing', 'past_due'].includes(s.status) && (!s.end || s.end * 1000 > Date.now() - 3 * 864e5);

async function pay(req, env, url, p, json) {
  const on = !!env.STRIPE_SECRET_KEY;
  const tok = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const uid = tok && await env.KV.get('as:' + tok);
  if (p === '/pay/status') {
    if (!on || !uid) return json({ on, signedIn: !!uid, premium: false, plans: { month: 2.99, year: 25, trial: TRIAL_DAYS } });
    const st = await getJ(env, 'prem:' + uid), u = await getJ(env, 'u:' + uid) || {};
    return json({ on, signedIn: true, premium: isPrem(st), status: st ? st.status : '', end: st ? st.end : 0, plan: st ? st.plan : '', cancel: !!(st && st.cancel), trialUsed: !!u.trialUsed, plans: { month: 2.99, year: 25, trial: TRIAL_DAYS } });
  }
  if (!on) return json({ error: 'payments_off' }, 503);
  if (!uid) return json({ error: 'signed_out' }, 401);
  const u = await getJ(env, 'u:' + uid) || {};
  if (p === '/pay/checkout' && req.method === 'POST') {
    const body = await req.json().catch(() => ({})), plan = PLANS[body.plan] ? body.plan : 'month', P = PLANS[plan];
    if (isPrem(await getJ(env, 'prem:' + uid))) return json({ error: 'already' }, 409);
    const app = env.APP_URL.replace(/\/$/, '');
    const f = {
      mode: 'subscription', client_reference_id: uid, 'metadata[uid]': uid, 'subscription_data[metadata][uid]': uid,
      'line_items[0][quantity]': '1', 'line_items[0][price_data][currency]': 'cad', 'line_items[0][price_data][unit_amount]': String(P.amount),
      'line_items[0][price_data][recurring][interval]': P.interval, 'line_items[0][price_data][product_data][name]': 'TrackKick Premium',
      success_url: app + '/#paid=1', cancel_url: app + '/#paid=0', allow_promotion_codes: 'true'
    };
    if (!u.trialUsed) f['subscription_data[trial_period_days]'] = String(TRIAL_DAYS);
    if (u.cus) f.customer = u.cus; else if (u.email) f.customer_email = u.email;
    const s = await stripe(env, 'checkout/sessions', f);
    return json({ url: s.url });
  }
  if (p === '/pay/portal' && req.method === 'POST') {
    if (!u.cus) return json({ error: 'no_customer' }, 404);
    const s = await stripe(env, 'billing_portal/sessions', { customer: u.cus, return_url: env.APP_URL });
    return json({ url: s.url });
  }
  return null;
}

// Stripe signs each webhook: HMAC-SHA256 of "<timestamp>.<body>" with the endpoint's secret.
async function stripeHook(req, env) {
  if (!env.STRIPE_WEBHOOK_SECRET) return new Response('off', { status: 503 });
  const raw = await req.text(), sig = req.headers.get('Stripe-Signature') || '';
  const parts = Object.fromEntries(sig.split(',').map(x => x.split('=')).filter(x => x.length === 2 && x[0] === 't'));
  const v1 = sig.split(',').filter(x => x.startsWith('v1=')).map(x => x.slice(3));
  const t = +parts.t || 0;
  if (!t || Math.abs(Date.now() / 1000 - t) > 600) return new Response('old', { status: 400 });
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.STRIPE_WEBHOOK_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(t + '.' + raw)))].map(b => b.toString(16).padStart(2, '0')).join('');
  if (!v1.includes(mac)) return new Response('bad signature', { status: 400 });
  const ev = JSON.parse(raw), o = ev.data && ev.data.object || {};
  if (ev.type === 'checkout.session.completed' && o.mode === 'subscription') {
    const uid = o.client_reference_id || (o.metadata && o.metadata.uid);
    if (uid && o.customer) {
      await env.KV.put('cus:' + o.customer, uid);
      const u = await getJ(env, 'u:' + uid) || {}; u.cus = o.customer; u.trialUsed = true; await putJ(env, 'u:' + uid, u);
      if (o.subscription) await saveSub(env, uid, await stripe(env, 'subscriptions/' + o.subscription));
    }
  }
  if (/^customer\.subscription\./.test(ev.type)) {
    const uid = (o.metadata && o.metadata.uid) || await env.KV.get('cus:' + o.customer);
    if (uid) await saveSub(env, uid, o);
  }
  return new Response('ok');
}
async function saveSub(env, uid, sub) {
  const it = sub.items && sub.items.data && sub.items.data[0] || {};
  const end = it.current_period_end || sub.current_period_end || sub.trial_end || 0;
  const iv = (it.price && it.price.recurring && it.price.recurring.interval) || (it.plan && it.plan.interval) || '';
  await putJ(env, 'prem:' + uid, { status: sub.status, end, plan: iv, cancel: !!sub.cancel_at_period_end, sub: sub.id, at: Date.now() });
}

/* ---------- Garmin Connect ----------
   The runner signs in to Garmin once (OAuth 2 with PKCE). Garmin then pushes each new activity to /garmin/push;
   runs are kept like Strava runs, under runs:g:<Garmin user id>, and the app pulls them from /runs with its Garmin session.
   Garmin's push has no signature, so pushes are only kept for Garmin users who connected here. */
const G_AUTH = 'https://connect.garmin.com/oauth2Confirm', G_TOKEN = 'https://diauth.garmin.com/di-oauth2-service/oauth/token', G_API = 'https://apis.garmin.com';
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function gToken(env, form) {
  const r = await fetch(G_TOKEN, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: env.GARMIN_CLIENT_ID, client_secret: env.GARMIN_CLIENT_SECRET, ...form }).toString() });
  return r.json().catch(() => ({}));
}
async function gAccess(env, gid) {
  const t = await getJ(env, 'gtok:' + gid); if (!t) return null;
  if (t.e > Date.now() / 1000 + 120) return t.a;
  const n = await gToken(env, { grant_type: 'refresh_token', refresh_token: t.r });
  if (!n.access_token) return null;
  await putJ(env, 'gtok:' + gid, { a: n.access_token, r: n.refresh_token || t.r, e: Math.floor(Date.now() / 1000) + (n.expires_in || 3600) });
  return n.access_token;
}
async function garminDrop(env, gid, tellGarmin) {
  if (tellGarmin) { const tk = await gAccess(env, gid); if (tk) await fetch(G_API + '/wellness-api/rest/user/registration', { method: 'DELETE', headers: { Authorization: 'Bearer ' + tk } }).catch(() => {}); }
  await env.KV.delete('gtok:' + gid); await env.KV.delete('runs:g:' + gid);
}
const gRun = t => /RUN/i.test(String(t || ''));
// "2026-12-13" in the runner's own time zone
const gDate = (st, off) => new Date((st + (off || 0)) * 1000).toISOString().slice(0, 10);
async function gStore(env, gid, upd) {
  const runs = JSON.parse(await env.KV.get('runs:g:' + gid) || '[]'), i = runs.findIndex(r => r.id === upd.id);
  // The summary and the details arrive separately: a missing or zero value never wipes one already kept.
  if (i >= 0) { const o = runs[i]; for (const k in upd) if (upd[k] && !(Array.isArray(upd[k]) && !upd[k].length) && !(k === 'name' && upd[k] === 'Garmin run' && o.name)) o[k] = upd[k]; } else runs.push(upd);
  runs.sort((a, b) => String(b.at || b.date).localeCompare(String(a.at || a.date)));
  await env.KV.put('runs:g:' + gid, JSON.stringify(runs.slice(0, KEEP)));
}
function gSummary(a) {
  const st = a.startTimeInSeconds || 0, off = a.startTimeOffsetInSeconds || 0;
  return {
    id: 'g' + String(a.activityId || a.summaryId || st).replace(/-detail$/, ''), date: gDate(st, off), at: new Date((st + off) * 1000).toISOString().slice(0, 19),
    name: a.activityName || 'Garmin run', type: a.activityType || '', desc: '', rpe: 0, se: 0,
    m: Math.round(a.distanceInMeters || 0), s: Math.round(a.durationInSeconds || 0),
    hr: Math.round(a.averageHeartRateInBeatsPerMinute || 0), mx: Math.round(a.maxHeartRateInBeatsPerMinute || 0), src: 'Garmin'
  };
}
// Laps from activity details: Garmin gives each lap's start time and second-by-second samples (distance, heart rate).
function gLaps(d) {
  const S = (d.samples || []).filter(x => x.startTimeInSeconds), L = (d.laps || []).map(l => l.startTimeInSeconds).filter(Boolean).sort((a, b) => a - b);
  if (L.length < 2 || !S.length) return [];
  const end = S[S.length - 1].startTimeInSeconds, at = t => { let v = null; for (const x of S) { if (x.startTimeInSeconds > t) break; if (x.totalDistanceInMeters != null) v = x.totalDistanceInMeters; } return v || 0; };
  return L.map((t0, i) => { const t1 = L[i + 1] || end; let mx = 0; for (const x of S) if (x.startTimeInSeconds >= t0 && x.startTimeInSeconds < t1 && x.heartRate) mx = Math.max(mx, x.heartRate); return { m: Math.round(at(t1) - at(t0)), s: t1 - t0, mx }; }).filter(l => l.s > 0);
}

async function garmin(req, env, ctx, url, p, json) {
  const on = !!(env.GARMIN_CLIENT_ID && env.GARMIN_CLIENT_SECRET);
  if (p === '/garmin/status') return json({ on, idOk: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(env.GARMIN_CLIENT_ID || '') });
  if (p === '/garmin/push' && req.method === 'POST') {
    const body = await req.json().catch(() => ({}));
    ctx.waitUntil((async () => {
      for (const a of body.activities || []) {
        if (!gRun(a.activityType) || !await env.KV.get('gtok:' + a.userId)) continue;
        await gStore(env, a.userId, gSummary(a));
      }
      for (const d of body.activityDetails || []) {
        const a = d.summary || {}; if (!gRun(a.activityType) || !await env.KV.get('gtok:' + d.userId)) continue;
        await gStore(env, d.userId, { ...gSummary({ ...a, activityId: d.activityId || a.activityId, summaryId: d.summaryId }), laps: gLaps(d) });
      }
      for (const x of body.deregistrations || []) if (x.userId) await garminDrop(env, x.userId, false);
    })());
    return new Response('ok');
  }
  if (!on) return page(env, 'Garmin isn\'t switched on yet', 'TrackKick\'s Garmin connection is still being set up. Try again later.');
  if (p === '/garmin/connect') {
    const pair = url.searchParams.get('pair') || '';
    if (!/^[a-z0-9-]{16,80}$/.test(pair)) return new Response('Open this from the TrackKick app.', { status: 400 });
    const v = b64u(crypto.getRandomValues(new Uint8Array(48))), st = b64u(crypto.getRandomValues(new Uint8Array(24)));
    await putJ(env, 'gst:' + st, { v, pair }, { expirationTtl: 900 });
    const ch = b64u(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v)));
    const q = new URLSearchParams({ client_id: env.GARMIN_CLIENT_ID, response_type: 'code', redirect_uri: url.origin + '/garmin/callback', state: st, code_challenge: ch, code_challenge_method: 'S256' });
    return Response.redirect(G_AUTH + '?' + q, 302);
  }
  if (p === '/garmin/callback') {
    const code = url.searchParams.get('code'), st = url.searchParams.get('state') || '', g = st && await getJ(env, 'gst:' + st);
    if (!code || !g) return page(env, 'Garmin was not connected', 'You can close this and try again from TrackKick.');
    await env.KV.delete('gst:' + st);
    const t = await gToken(env, { grant_type: 'authorization_code', code, code_verifier: g.v, redirect_uri: url.origin + '/garmin/callback' });
    if (!t.access_token) return page(env, 'Garmin could not connect', 'Close this and try again from TrackKick in a minute.');
    const u = await fetch(G_API + '/wellness-api/rest/user/id', { headers: { Authorization: 'Bearer ' + t.access_token } }).then(r => r.json()).catch(() => ({}));
    if (!u.userId) return page(env, 'Garmin could not connect', 'Close this and try again from TrackKick in a minute.');
    await putJ(env, 'gtok:' + u.userId, { a: t.access_token, r: t.refresh_token, e: Math.floor(Date.now() / 1000) + (t.expires_in || 3600) });
    const sess = crypto.randomUUID() + crypto.randomUUID().slice(0, 8);
    await env.KV.put('sess:' + sess, 'g:' + u.userId);
    await env.KV.put('pair:' + g.pair, sess, { expirationTtl: 900 });
    return page(env, 'Garmin connected', 'Go back to TrackKick. Runs from your Garmin will fill in by themselves after each sync with Garmin Connect.');
  }
  return null;
}
