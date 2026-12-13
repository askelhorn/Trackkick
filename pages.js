// Side pages: swipe left or right from the plan (or tap the bar at the bottom).
// Left: a premium page that is coming soon. Right: the premium event calculator.
(() => {
  const { $, say } = window.TK;
  const { tmPick, parseT } = window.TK;
  const fmtT = t => {
    if (!isFinite(t)) return '–';
    if (t < 60) return t.toFixed(2);
    if (t < 3600) { const m = Math.floor(t / 60); return m + ':' + (t - m * 60).toFixed(1).padStart(4, '0'); }
    const h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, s = Math.round(t % 60);
    return h + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  };

  /* ---------- the calculator ----------
     A reference runner whose times are all "equally good", built from common coaching conversions:
     60 m about 0.63 of 100 m; 300 m = 200 m + 13.1 s; 400 m about 2 x 200 m + 4.5 s;
     800 m = 1.8 x 400 m + 20.9 s (men) / 1.98 x 400 m + 14 s (women), about (400 m + 5 s) x 2;
     1500 m from 800 m and longer races by Riegel's formula, T2 = T1 x (D2/D1)^1.07.
     A runner's times are compared with the reference at each event they enter. With one event the ratio
     carries over; with two or more it is blended between them (in log distance), so a sprinter-type or an
     endurance-type runner is picked up from their own results. */
  const EV = [
    ['60', 60, 7.45], ['100', 100, 11.8], ['200', 200, 24.0], ['300', 300, 37.1], ['400', 400, 52.5],
    ['600', 600, 84.0], ['800', 800, 115.5], ['1000', 1000, 150], ['1500', 1500, 245], ['mile', 1609, 264],
    ['3000', 3000, 513], ['5000', 5000, 887]];
  const lbl = e => e === 'mile' ? 'Mile' : e === '1000' || e === '3000' || e === '5000' ? (+e / 1000) + ' km' : e + ' m';
  const spec = e => ['60', '100', '200', '300', '400'].includes(e) ? '2' : ['600', '800', '1000', '1500', 'mile'].includes(e) ? '1' : '0';
  const REACH = 3.4; // predict at most this many times the distance beyond the runner's shortest or longest race

  function predict(known, d) {
    const pts = known.map(k => ({ x: Math.log(k.d), y: Math.log(k.t / k.r) })).sort((a, b) => a.x - b.x);
    const x = Math.log(d), lo = pts[0], hi = pts[pts.length - 1];
    if (d < Math.exp(lo.x) / REACH || d > Math.exp(hi.x) * REACH) return null;
    let y;
    if (x <= lo.x || x >= hi.x) {
      // outside the runner's races: carry the nearest ratio, leaning (half strength) the way their own results trend
      const n = x <= lo.x ? lo : hi, m = pts.length > 1 ? (x <= lo.x ? pts[1] : pts[pts.length - 2]) : null;
      const slope = m && m.x !== n.x ? (n.y - m.y) / (n.x - m.x) : 0;
      y = n.y + slope * 0.5 * (x - n.x);
    } else {
      let i = 0; while (pts[i + 1].x < x) i++;
      const a = pts[i], b = pts[i + 1]; y = a.y + (b.y - a.y) * (x - a.x) / (b.x - a.x);
    }
    return { t: Math.exp(y) * EV.find(e => e[1] === d)[2], between: x > lo.x && x < hi.x };
  }

  /* ---------- pages ---------- */
  const css = document.createElement('style');
  css.textContent = `
.sp{position:fixed;inset:0;z-index:59;background:var(--bg);overflow-y:auto;transition:transform .28s ease;padding:20px 18px 90px;box-sizing:border-box}
.sp.l{transform:translateX(-100%)}.sp.r{transform:translateX(100%)}.sp.on{transform:none}
.sp h2{font:700 30px/1.1 'Barlow Condensed',sans-serif;margin:6px 0 4px}.sp .prem{display:inline-block;font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#1b1200;background:var(--gold);border-radius:999px;padding:3px 10px}
.sp .lead{color:var(--mute);margin:6px 0 14px;line-height:1.45}
.spw{max-width:600px;margin:0 auto}
.cal{text-align:center;max-width:360px}.cal .ctip{border:0;background:none;padding:0;margin:4px 0 18px;color:var(--mute);font-size:14px;border-radius:0}
.cr{display:flex;flex-direction:column;align-items:center;gap:4px;margin:0 0 16px}.cr label{font-weight:700;font-size:15px;margin:0}
.cr .tmp{flex:0 0 auto;width:auto;gap:2px;justify-content:center}.cr .tmp select{flex:0 0 auto;width:58px;min-height:34px;height:34px;padding:2px 4px;font-size:15px}.cr .tmp{position:relative}.cr .tmp .tmx{position:absolute;left:100%;top:50%;right:auto;transform:translateY(-50%);margin-left:8px;min-height:0}
.cr .res{min-height:0}.cr .est{font:600 15px/1.2 system-ui,sans-serif;color:var(--ink)}.cr .est.na{color:var(--mute);font-size:13px}.cr .est.bad{color:var(--red2);font-size:13px}
.calc{display:flex;flex-direction:column;gap:6px}.crow{display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px;padding:8px 12px;border:1px solid var(--line);border-radius:12px;background:var(--card)}.crow.mine{border-color:color-mix(in srgb,var(--gold) 55%,transparent)}
.crow label{font-weight:700;font-size:16px;width:56px;flex:0 0 auto;margin:0}.crow .tmp{flex:0 0 auto;width:auto;gap:2px}.crow .tmp select{flex:0 0 auto;width:58px;min-height:34px;height:34px;padding:2px 4px;font-size:15px}.crow .tmp .tmx{position:static;flex:0 0 auto;margin-left:6px;min-height:0;top:auto}
.crow .res{margin-left:auto;text-align:right}.crow .est{font:700 22px/1 'Barlow Condensed',sans-serif;color:var(--ink)}.crow .est small{font:500 12px system-ui,sans-serif;color:var(--mute);margin-left:5px}.crow .est.na{font:500 13px/1.3 system-ui,sans-serif;color:var(--mute);display:block;max-width:200px}.crow .est.bad{color:var(--red2)}.crow .yt{font-size:12px;font-weight:700;color:var(--gold);text-transform:uppercase;letter-spacing:.05em}
.mh{margin:16px 0 6px;font-size:16px}.sbs{display:flex;flex-wrap:wrap;gap:6px}.sbs span{padding:6px 10px;border-radius:999px;border:1px solid var(--line);background:var(--card);font-size:14px}.sbs b{color:var(--gold);margin-right:4px}
.mform{display:flex;flex-direction:column;gap:6px;margin:10px 0 14px;padding:12px;border:1px solid var(--line);border-radius:12px;background:var(--card)}.mform label{font-weight:600;font-size:14px;margin-top:4px}.mform input,.mform textarea,.mform select{box-sizing:border-box;width:100%}.mform textarea{font:inherit;color:var(--ink);background:#0f0d0c;border:1px solid var(--line);border-radius:12px;padding:10px 12px;resize:vertical}.mgrid{display:grid;grid-template-columns:1fr 1fr;gap:10px}.mform .tmp{max-width:300px}
.mlist{display:flex;flex-direction:column;gap:8px;margin-top:12px}.mres{padding:10px 12px;border:1px solid var(--line);border-radius:12px;background:var(--card)}.mres p{margin:4px 0;line-height:1.4}.mtop{display:flex;justify-content:space-between;align-items:baseline;gap:8px}
.mev{font-size:16px}.mtime{font:700 24px/1 'Barlow Condensed',sans-serif;margin-left:6px}.bdg{display:inline-block;margin-left:8px;padding:2px 8px;border-radius:999px;font-size:12px;font-weight:700;background:#2c2522;color:var(--ink);vertical-align:3px}.bdg.pb{background:var(--gold);color:#1b1200}
.mmeta{color:var(--mute);font-size:13px}.mlab{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;margin-right:4px}.mlab.ok{color:var(--easy)}.mlab.no{color:var(--red2)}.mfoc{font-size:13px;color:#8fd3e6}
.ctip{margin:4px 0 12px;padding:10px 12px;border-left:3px solid #5bc0de;color:var(--ink);background:rgba(91,192,222,.08);border-radius:0 10px 10px 0;line-height:1.45}
.spbar{position:fixed;left:50%;bottom:calc(10px + env(safe-area-inset-bottom));transform:translateX(-50%);z-index:59;display:flex;gap:4px;padding:4px;border-radius:999px;background:rgba(24,20,18,.92);border:1px solid var(--line);backdrop-filter:blur(6px)}
.spbar button{min-height:0;padding:7px 12px;border:0;border-radius:999px;background:none;color:var(--mute);font-size:13px;font-weight:600;white-space:nowrap}.spbar button.on{background:var(--red);color:#fff}
body{padding-bottom:64px}`;
  document.head.appendChild(css);

  const left = document.createElement('section');
  left.className = 'sp l'; left.setAttribute('aria-label', 'Meet results');

  const right = document.createElement('section');
  right.className = 'sp r'; right.setAttribute('aria-label', 'Event calculator');
  document.body.append(left, right);

  const bar = document.createElement('nav');
  bar.className = 'spbar'; bar.setAttribute('aria-label', 'Pages');
  bar.innerHTML = '<button type="button" data-sp="-1">Meet results</button><button type="button" data-sp="0" class="on">Plan</button><button type="button" data-sp="1">Event calculator</button>';
  document.body.appendChild(bar);

  let cur = 0, mine = null; // mine: times typed on this page (event -> text); starts from the runner's best times
  function bests() { const p = window.TK.S.p || {}, o = {}; EV.forEach(([e]) => { if (p['pb' + e] && isFinite(parseT(p['pb' + e]))) o[e] = String(p['pb' + e]); }); return o; }

  function drawCalc() {
    if (!mine) mine = bests();
    const all = EV.filter(([e]) => mine[e] && isFinite(parseT(mine[e])) && parseT(mine[e]) > 0).map(([e, d, r]) => ({ e, d, r, t: parseT(mine[e]) }));
    // A time faster than a world record (over about 10.6 m/s) or slower than 4x the reference is left out: it would throw every estimate off.
    const odd = k => k.d / k.t > 10.6 || k.t / k.r > 4;
    const known = all.filter(k => !odd(k)), bad = all.filter(odd);
    const n = known.length;
    const rows = EV.map(([e, d]) => {
      const has = known.find(k => k.e === e), wrong = bad.find(k => k.e === e);
      let out = '';
      if (wrong) out = `<span class="est bad">Check this time</span>`;
      else if (!has) {
        if (n) { const p = predict(known, d); out = p ? `<span class="est">≈ ${fmtT(p.t)}</span>` : '<span class="est na">Impossible to determine</span>'; }
      }
      return { e, has, out };
    });
    right.innerHTML = `<div class="spw cal"><span class="prem">Premium</span><h2>Event calculator</h2>
<p class="ctip">The more events you put in, the more accurate the results will be.</p>
${rows.map(r => `<div class="cr"><label for="cx${r.e}_s">${lbl(r.e)}</label>${tmPick(`data-cx="${r.e}"`, mine[r.e] || '', spec(r.e), 'cx' + r.e, r.e)}<div class="res">${r.out}</div></div>`).join('')}</div>`;
  }
  right.addEventListener('change', e => {
    const h = e.target.closest('input[data-cx]'); if (!h) return;
    mine[h.dataset.cx] = h.value; if (!h.value) delete mine[h.dataset.cx];
    const y = right.scrollTop; drawCalc(); right.scrollTop = y;
  });

  /* ---------- meet results ----------
     Every race the runner enters (S.meets): event, time, optional splits, and what went well or badly.
     A time faster than the saved best becomes the new best (PB badge); the fastest of the year gets SB.
     The latest race's problem (pacing, start, finish) steers one hard session until the next meet (TK.meetFocus, used by plan()). */
  const esc = x => String(x == null ? '' : x).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const TK = window.TK;
  const meets = () => (Array.isArray(TK.S.meets) ? TK.S.meets : (TK.S.meets = []));
  const today = () => TK.keyOf(new Date());
  const addDays = (k, n) => { const [y, m, d] = k.split('-').map(Number); return TK.keyOf(new Date(y, m - 1, d + n)); };
  const nice = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); };
  const dist = e => (TK.EVS[e] || [0])[0];

  // Splits like "24, 34", "24.1 / 33.9" or "1:02, 1:12"
  const splitsOf = txt => String(txt || '').split(/[,;\/|]+|\s+(?:then|and)\s+|\s{2,}/i).map(x => parseT(x.trim().replace(/s$/, ''))).filter(x => isFinite(x) && x > 0);

  // What the race says to work on. Splits first (two halves), then the runner's own words about what went badly.
  const RX = {
    start: /slow start|bad start|poor start|reaction|(?:the |my |out of the )?blocks|stumbl|got out slow|slow out|false start|start was/i,
    pace: /faded|fade|died|tied up|tying up|went out (?:too )?(?:fast|hard|quick)|too fast|out too quick|pacing|pace was off|blew up|hit the wall|slowed (?:down|a lot)|couldn.?t hold|ran out of gas|struggled at the end/i,
    slowout: /too slow (?:at the )?start|out too slow|went out (?:too )?slow|held back|too much left|had more left|could have gone faster|too conservative/i,
    finish: /no kick|weak finish|bad finish|got passed|passed at the end|last 100|final 100|finish was|no finish/i,
    bend: /bend|curve/i
  };
  // Splits are per lap: 200 m indoors, 400 m outdoors (a 400 or shorter outdoors is split per 200, since it is one lap)
  const segOf = (d, io) => io === 'in' || d <= 400 ? 200 : 400;
  function spHint(ev, io) {
    const d = dist(ev), seg = segOf(d, io), n = Math.ceil(d / seg);
    if (d <= 200) return 'optional';
    const ref = (EV.find(x => x[1] === d) || [0, 0, 0])[2] * 1.1, ex = Array.from({ length: Math.min(n, 4) }, (_, i) => Math.round(ref / d * Math.min(seg, d - i * seg) * (1 + i * .04)));
    return `Each ${seg} m${io === 'in' ? ' lap' : ''}, e.g. ${ex.join(', ')}${n > 4 ? ', …' : ''}`;
  }
  function issueOf(m) {
    const d = dist(m.ev), sp = splitsOf(m.splits), seg = segOf(d, m.io), n = d / seg;
    // compare the second half of the race with the first, when the splits cover whole laps
    if (d >= 400 && Number.isInteger(n) && n % 2 === 0 && sp.length === n) {
      const h = n / 2, a = sp.slice(0, h).reduce((x, y) => x + y, 0), b = sp.slice(h).reduce((x, y) => x + y, 0), diff = b - a;
      const show = sp.length > 2 ? `${fmtT(a)} then ${fmtT(b)} for each half` : `${fmtT(a)} then ${fmtT(b)}`;
      if (diff > (d === 400 ? 4 : d === 800 ? 5 : 8)) return { k: 'pace', why: `faded (${show})` };
      if (diff < (d === 400 ? 0.5 : d === 800 ? -1 : -3)) return { k: 'slowout', why: `had a lot left at the end (${show})` };
    }
    const t = String(m.bad || '');
    for (const k of ['start', 'pace', 'slowout', 'finish', 'bend']) if (RX[k].test(t)) return { k, why: '' };
    return null;
  }
  const FOCUS_INFO = {
    pace: { ty: 'race', re: /pace|race-model|broken|controlled/i, plan: 'a race-pace session to practise even pacing', tip: 'Run the first half a little slower than feels natural and stay relaxed. An even race finishes faster.' },
    slowout: { ty: 'race', re: /pace|race-model|broken/i, plan: 'a race-pace session so getting out at goal pace feels normal', tip: 'You had more left: get out a bit quicker and trust your fitness.' },
    start: { ty: 'speed', re: /block|start|accel/i, plan: 'more starts and acceleration work', tip: 'Drive low and push for the first 10 to 20 m before you rise.' },
    finish: { ty: 'se', re: /150|120|250|300|350|500|600|lactic|speed end/i, plan: 'speed endurance to hold your speed to the line', tip: 'Keep your arms driving and your form tall in the last 100 m.' },
    bend: { ty: 'race', re: /bend/i, plan: 'bend running', tip: 'Lean into the bend from your ankles and keep your inside arm close.' }
  };
  TK.meetFocus = wsKey => {
    const end = addDays(wsKey, 6), from = addDays(wsKey, -42);
    const m = meets().filter(x => x.date <= end && x.date >= from).sort((a, b) => a.date < b.date ? 1 : -1)[0];
    if (!m) return null;
    const is = issueOf(m); if (!is) return null;
    const f = FOCUS_INFO[is.k], ev = TK.lblE(m.ev);
    return { ev: m.ev, ty: f.ty, re: f.re, note: `Your last ${ev}${is.why ? ' ' + is.why : m.bad ? ` (“${String(m.bad).slice(0, 60)}”)` : ''}: this week has ${f.plan}. ${f.tip}` };
  };

  function badges() {
    const L = meets(), best = {}, sb = {};
    [...L].sort((a, b) => a.date < b.date ? -1 : 1).forEach(m => {
      const y = m.date.slice(0, 4), k = m.ev + '|' + y, t = parseT(m.t);
      if (!(sb[k] && sb[k].t <= t)) sb[k] = { t, id: m.id };
      if (!(best[m.ev] && best[m.ev] <= t)) best[m.ev] = t;
    });
    return sb;
  }

  let editing = false, delArm = '';
  function drawMeets() {
    const L = [...meets()].sort((a, b) => a.date < b.date ? 1 : -1), sb = badges(), yr = today().slice(0, 4);
    const evs = Object.keys(TK.EVS), main = TK.S.p.main || '400';
    const sbs = Object.entries(sb).filter(([k]) => k.endsWith('|' + yr)).map(([k, v]) => ({ ev: k.split('|')[0], t: v.t })).sort((a, b) => dist(a.ev) - dist(b.ev));
    left.innerHTML = `<div class="spw"><span class="prem">Premium</span><h2>Meet results</h2>
<p class="lead">Every race in one place. Say what went well and what didn't, and your plan works on it before your next meet.</p>
${sbs.length ? `<h3 class="mh">${yr} season bests</h3><div class="sbs">${sbs.map(x => `<span><b>${esc(TK.lblE(x.ev))}</b> ${esc(fmtT(x.t))}</span>`).join('')}</div>` : ''}
${editing ? `<form class="mform" id="mform">
<div class="mgrid"><div><label for="mdate">Date</label><input type="date" id="mdate" name="date" value="${today()}" max="${today()}" required></div>
<div><label for="mev">Event</label><select id="mev" name="ev">${evs.map(e => `<option value="${e}"${e === main ? ' selected' : ''}>${esc(TK.lblE(e))}</option>`).join('')}</select></div></div>
<div class="mgrid"><div><label for="mio">Track</label><select id="mio" name="io"><option value="out"${TK.S.p.indoor ? '' : ' selected'}>Outdoor (400 m)</option><option value="in"${TK.S.p.indoor ? ' selected' : ''}>Indoor (200 m)</option></select></div><div></div></div>
<label for="mname">Meet (optional)</label><input id="mname" name="name" maxlength="60" placeholder="e.g. Truro Indoor Open">
<label for="mt_s">Time</label><div id="mtw">${tmPick('data-mt name="t"', '', TK.tmSpec(main), 'mt', main)}</div>
<label for="msp">Splits (optional)</label><input id="msp" name="splits" maxlength="60" placeholder="${esc(spHint(main, TK.S.p.indoor ? 'in' : 'out'))}">
<label for="mgood">What went well</label><textarea id="mgood" name="good" rows="2" maxlength="300" placeholder="e.g. strong start, good bend"></textarea>
<label for="mbad">What didn't go well</label><textarea id="mbad" name="bad" rows="2" maxlength="300" placeholder="e.g. slow out of the blocks, faded in the last 100"></textarea>
<div class="nav"><button type="submit" class="pri">Save race</button><button type="button" data-mcancel>Cancel</button></div></form>`
      : '<div class="nav"><button type="button" class="pri" data-madd>+ Add a race</button></div>'}
<div class="mlist">${L.length ? L.map(m => {
        const is = issueOf(m), y = m.date.slice(0, 4), isSB = sb[m.ev + '|' + y] && sb[m.ev + '|' + y].id === m.id;
        return `<article class="mres"><div class="mtop"><div><b class="mev">${esc(TK.lblE(m.ev))}</b> <span class="mtime">${esc(fmtT(parseT(m.t)))}</span>${m.pb ? '<span class="bdg pb">🏅 PB</span>' : isSB ? '<span class="bdg">SB</span>' : ''}</div><button type="button" class="linkb" data-mdel="${esc(m.id)}">${delArm === m.id ? 'Tap again to delete' : 'Delete'}</button></div>
<p class="mmeta">${esc(nice(m.date))}${m.io === 'in' ? ' · indoor' : ''}${m.name ? ' · ' + esc(m.name) : ''}${splitsOf(m.splits).length ? ' · splits ' + esc(splitsOf(m.splits).map(fmtT).join(', ')) : ''}</p>
${m.good ? `<p><span class="mlab ok">Went well</span> ${esc(m.good)}</p>` : ''}${m.bad ? `<p><span class="mlab no">To work on</span> ${esc(m.bad)}</p>` : ''}
${is ? `<p class="mfoc">Plan: ${esc(FOCUS_INFO[is.k].plan)} before your next meet.</p>` : ''}</article>`;
      }).join('') : '<p class="lead">No races yet. Add your first one above.</p>'}</div></div>`;
  }

  left.addEventListener('click', e => {
    if (e.target.closest('[data-madd]')) { editing = true; drawMeets(); const f = left.querySelector('#mform'); if (f) f.scrollIntoView({ block: 'start' }); return; }
    if (e.target.closest('[data-mcancel]')) { editing = false; drawMeets(); return; }
    const d = e.target.closest('[data-mdel]');
    if (d) {
      const id = d.dataset.mdel;
      if (delArm !== id) { delArm = id; drawMeets(); setTimeout(() => { if (delArm === id) { delArm = ''; if (cur === -1) drawMeets(); } }, 4000); return; }
      delArm = ''; TK.S.meets = meets().filter(m => m.id !== id); TK.save(); drawMeets(); TK.render(); TK.say('Race deleted.', 3000);
    }
  });
  // the time picker follows the chosen event (sprints show hundredths, longer races minutes)
  left.addEventListener('change', e => {
    if (e.target.id !== 'mev' && e.target.id !== 'mio') return;
    const ev = left.querySelector('#mev').value, io = left.querySelector('#mio').value;
    if (e.target.id === 'mev') left.querySelector('#mtw').innerHTML = tmPick('data-mt name="t"', '', TK.tmSpec(ev), 'mt', ev);
    left.querySelector('#msp').placeholder = spHint(ev, io);
  });
  left.addEventListener('submit', e => {
    if (e.target.id !== 'mform') return;
    e.preventDefault();
    const fd = new FormData(e.target), t = String(left.querySelector('input[data-mt]').value || ''), tt = parseT(t), ev = String(fd.get('ev'));
    if (!isFinite(tt) || tt <= 0) { TK.say('Pick your time first.', 3000); return; }
    const m = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), date: String(fd.get('date') || today()), ev, t, io: String(fd.get('io') || 'out'), name: String(fd.get('name') || '').trim(), splits: String(fd.get('splits') || '').trim(), good: String(fd.get('good') || '').trim(), bad: String(fd.get('bad') || '').trim() };
    const p = TK.S.p, old = parseT(p['pb' + ev]);
    if (!isFinite(old) || tt < old) { m.pb = 1; p['pb' + ev] = t; }
    meets().push(m); TK.save(); editing = false; drawMeets(); TK.render();
    const is = issueOf(m);
    TK.say(m.pb ? `New PB in the ${TK.lblE(ev)}! 🏅` + (is ? ' Your plan now works on ' + FOCUS_INFO[is.k].plan + '.' : '') : is ? 'Saved. Your plan now works on ' + FOCUS_INFO[is.k].plan + '.' : 'Race saved.', 3000);
  });
  TK.render();

  function go(n) {
    n = Math.max(-1, Math.min(1, n)); if (n === cur) return; cur = n;
    left.classList.toggle('on', n === -1); right.classList.toggle('on', n === 1);
    if (n === 1) { mine = null; drawCalc(); right.scrollTop = 0; }
    if (n === -1) { drawMeets(); left.scrollTop = 0; }
    bar.querySelectorAll('button').forEach(b => b.classList.toggle('on', +b.dataset.sp === n));
    document.documentElement.style.overflow = n ? 'hidden' : '';
  }
  bar.addEventListener('click', e => { const b = e.target.closest('[data-sp]'); if (b) go(+b.dataset.sp); });

  // Swipe: a mostly sideways finger move. Not from boxes, pickers, sliders or pop-up sheets, so those still work.
  let sx = 0, sy = 0, ok = false;
  document.addEventListener('touchstart', e => {
    const t = e.touches[0]; sx = t.clientX; sy = t.clientY;
    ok = e.touches.length === 1 && !e.target.closest('input,select,textarea,[role=dialog],#sheet,.seg,.laps,svg,.noswipe');
  }, { passive: true });
  document.addEventListener('touchend', e => {
    if (!ok) return; ok = false;
    const t = e.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy;
    if (Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 1.8) return;
    if (document.querySelector('#sheet:not([hidden]), .setsec:not([hidden]), .crop:not([hidden])')) return;
    go(cur + (dx < 0 ? 1 : -1));
  }, { passive: true });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && cur) go(0); });

  /* What the runner's own best times support for event E (free, used by the plan for training paces):
     their best in E if they have one, otherwise the calculator's estimate from their other best times. */
  window.TK.realistic = E => {
    const p = window.TK.S.p || {}, own = parseT(p['pb' + E]), d = (window.TK.EVS[E] || [0])[0];
    if (isFinite(own) && own > 0 && d / own <= 10.6) return own;
    const known = EV.filter(([e]) => e !== E && isFinite(parseT(p['pb' + e])) && parseT(p['pb' + e]) > 0)
      .map(([e, dd, r]) => ({ e, d: dd, r, t: parseT(p['pb' + e]) })).filter(k => k.d / k.t <= 10.6 && k.t / k.r <= 4);
    if (!known.length || !EV.some(e => e[1] === d)) return NaN;
    const r = predict(known, d); return r ? r.t : NaN;
  };
  window.TK.pages = { go, predict: (times, d) => predict(EV.filter(([e]) => times[e]).map(([e, dd, r]) => ({ e, d: dd, r, t: parseT(times[e]) })), d) };
})();
