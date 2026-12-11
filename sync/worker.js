// TrackKick sync server (Cloudflare Worker).
// Lets a runner connect Strava once; new runs then arrive by webhook and are kept
// in KV so the app can pull them. Secrets: STRAVA_CLIENT_SECRET. Vars: STRAVA_CLIENT_ID, APP_URL, VERIFY_TOKEN.
const API = 'https://www.strava.com/api/v3';
const KEEP = 120; // runs kept per athlete

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    // The app lives on APP_URL; the old GitHub Pages address still works while runners move over.
    const ok = [new URL(env.APP_URL).origin, 'https://askelhorn.github.io'], ro = req.headers.get('Origin') || '';
    const origin = ok.includes(ro) ? ro : ok[0];
    const cors = { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET,POST', 'Vary': 'Origin' };
    const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json', ...cors } });
    try {
      if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
      const p = url.pathname;

      if (p === '/connect') {
        const pair = url.searchParams.get('pair') || '';
        if (!/^[a-z0-9-]{16,80}$/.test(pair)) return new Response('Open this from the TrackKick app.', { status: 400 });
        const q = new URLSearchParams({ client_id: env.STRAVA_CLIENT_ID, redirect_uri: url.origin + '/callback', response_type: 'code', approval_prompt: 'auto', scope: 'read,activity:read_all', state: pair });
        return Response.redirect('https://www.strava.com/oauth/authorize?' + q, 302);
      }

      if (p === '/callback') {
        const code = url.searchParams.get('code'), pair = url.searchParams.get('state') || '';
        if (!code || !/^[a-z0-9-]{16,80}$/.test(pair)) return page(env, 'Strava was not connected', 'You can close this and try again from TrackKick.');
        const t = await token(env, { grant_type: 'authorization_code', code });
        if (!t.athlete) return page(env, 'Strava could not connect', 'Close this and try again from TrackKick in a minute.');
        const id = String(t.athlete.id);
        await env.KV.put('tok:' + id, JSON.stringify({ a: t.access_token, r: t.refresh_token, e: t.expires_at }));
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
        if (!runs.length || !await env.KV.get('bf5:' + id)) { await backfill(env, id); runs = JSON.parse(await env.KV.get('runs:' + id) || '[]'); }
        return json({ runs });
      }
      if (p === '/disconnect' && req.method === 'POST') {
        if (!id) return json({ ok: true });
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
  await env.KV.put('tok:' + id, JSON.stringify({ a: n.access_token, r: n.refresh_token, e: n.expires_at }));
  return n.access_token;
}

async function sget(env, id, path) {
  const tk = await access(env, id);
  if (!tk) return null;
  const r = await fetch(API + path, { headers: { Authorization: 'Bearer ' + tk } });
  return r.ok ? r.json() : null;
}

// Keep only what TrackKick uses: date, distance, time, heart rate and laps.
function slim(a) {
  return {
    id: a.id, date: String(a.start_date_local || '').slice(0, 10), at: String(a.start_date_local || ''), name: a.name || '', type: a.sport_type || a.type || '',
    desc: String(a.description || '').slice(0, 500),
    rpe: a.perceived_exertion || 0, se: a.suffer_score || 0,
    m: Math.round(a.distance || 0), s: a.moving_time || a.elapsed_time || 0, hr: a.average_heartrate ? Math.round(a.average_heartrate) : 0,
    mx: a.max_heartrate ? Math.round(a.max_heartrate) : 0,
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
  if (a && isRun(a)) await store(env, id, slim(a));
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
    byId.set(s.id, slim(a || s));
  }
  const runs = [...byId.values()].sort((a, b) => b.date.localeCompare(a.date)).slice(0, KEEP);
  await env.KV.put('runs:' + id, JSON.stringify(runs));
  await env.KV.put('bf5:' + id, '1');
}

async function forget(env, id) {
  await env.KV.delete('tok:' + id); await env.KV.delete('runs:' + id); await env.KV.delete('bf5:' + id);
}

function page(env, h, p) {
  const esc = x => x.replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
  return new Response(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>TrackKick</title>
<body style="margin:0;font:18px system-ui;background:#0f0d0c;color:#f4ede8;display:grid;place-items:center;min-height:100vh;text-align:center">
<div style="padding:24px"><h1 style="color:#ffd60a">${esc(h)}</h1><p>${esc(p)}</p>
<p><a href="${esc(env.APP_URL)}" style="color:#fff;background:#b93a26;padding:12px 20px;border-radius:999px;text-decoration:none;display:inline-block">Open TrackKick</a></p></div>`,
    { headers: { 'content-type': 'text/html;charset=utf-8' } });
}
