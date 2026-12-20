// Side pages: swipe left or right from the plan (or tap the bar at the bottom).
// Left: meet results (Race mode) or best times (Casual mode). Right: the premium event calculator.
(() => {
  const { $, say } = window.TK;
  const { tmPick, parseT } = window.TK;
  // Premium status (set further down): kept here so the plan can ask for it while the page loads
  const SV = 'https://trackkick-sync.avery-skeleton.workers.dev', KPR = 'trackkick.prem';
  let PR = (() => { try { return JSON.parse(localStorage.getItem(KPR) || '{}'); } catch (e) { return {}; } })();
  const acctTok = () => { try { return localStorage.getItem('trackkick.acct') || ''; } catch (e) { return ''; } };
  function locked() { return !!PR.on && !PR.premium; }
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
    ['3000', 3000, 513], ['5000', 5000, 887], ['10000', 10000, 1862], ['15000', 15000, 2874],
    ['21097', 21097, 4139], ['30000', 30000, 6033], ['42195', 42195, 8691], ['50000', 50000, 10421]];
  const ROAD = d => d >= 5000; // the second section, below the track events
  const lbl = e => e === 'mile' ? 'Mile' : e === '21097' ? 'Half marathon' : e === '42195' ? 'Marathon' : +e >= 5000 ? (+e / 1000) + 'K' : e === '1000' || e === '3000' ? (+e / 1000) + ' km' : e + ' m';
  const spec = e => +e >= 5000 ? 'h' : ['60', '100', '200', '300', '400'].includes(e) ? '2' : ['600', '800', '1000', '1500', 'mile'].includes(e) ? '1' : '0';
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
.spwrap{position:fixed;inset:0;z-index:59;overflow:hidden;pointer-events:none}
.sp{position:absolute;inset:0;pointer-events:auto;background:var(--bg);overflow-y:auto;transition:transform .28s ease;padding:20px 18px 90px;box-sizing:border-box}
.sp.l{transform:translateX(-100%)}.sp.r{transform:translateX(100%)}.sp.on{transform:none}
.sp:not(.on){visibility:hidden;pointer-events:none;transition:transform .28s ease,visibility 0s .28s}
html{overflow-x:hidden;overscroll-behavior-x:none;touch-action:pan-y pinch-zoom}
.sp h2{font:700 30px/1.1 'Barlow Condensed',sans-serif;margin:6px 0 4px}.sp .prem{display:inline-block;font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#1b1200;background:var(--gold);border-radius:999px;padding:3px 10px}
.sp .lead{color:var(--mute);margin:6px 0 14px;line-height:1.45}
.spw{max-width:600px;margin:0 auto}
.cal{text-align:center;max-width:360px}.cal .ctip{border:0;background:none;padding:0;margin:4px 0 18px;color:var(--mute);font-size:14px;border-radius:0}
.cr{display:flex;flex-direction:column;align-items:center;gap:8px;margin:0 0 14px;padding:14px 12px 16px;border:1px solid var(--line);border-radius:14px;background:var(--card)}.cr label{font:700 22px/1.1 'Barlow Condensed',sans-serif;color:var(--ink);margin:0}.cr .res{min-height:18px}
.cr .tmp{flex:0 0 auto;width:auto;gap:2px;justify-content:center}.cr .tmp select{flex:0 0 auto;width:58px;min-height:34px;height:34px;padding:2px 4px;font-size:15px}.cr .tmp{position:relative}.cr .tmp .tmx{position:absolute;left:100%;top:50%;right:auto;transform:translateY(-50%);margin-left:8px;min-height:0}
.cr .res{min-height:0}.cr .tbn{font-size:46px;line-height:1.05}.cbig{background:none;border:0;border-bottom:1.5px solid color-mix(in srgb,var(--mute) 45%,transparent);border-radius:0;padding:0 6px 2px;min-height:0;font:700 46px/1.05 'Barlow Condensed',sans-serif;color:var(--ink);letter-spacing:.01em;cursor:pointer;font-variant-numeric:tabular-nums}.cbig:hover,.cbig:focus-visible{border-bottom-color:var(--gold);outline:0}.cbig.none{color:color-mix(in srgb,var(--mute) 55%,transparent)}.cr .cdone{font-size:14px;padding:2px 0}.cr .est{font:600 15px/1.2 system-ui,sans-serif;color:var(--ink)}.cr .est.na{color:var(--mute);font-size:13px}.cr .est.bad{color:var(--red2);font-size:13px}
.calc{display:flex;flex-direction:column;gap:6px}.crow{display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px;padding:8px 12px;border:1px solid var(--line);border-radius:12px;background:var(--card)}.crow.mine{border-color:color-mix(in srgb,var(--gold) 55%,transparent)}
.crow label{font-weight:700;font-size:16px;width:56px;flex:0 0 auto;margin:0}.crow .tmp{flex:0 0 auto;width:auto;gap:2px}.crow .tmp select{flex:0 0 auto;width:58px;min-height:34px;height:34px;padding:2px 4px;font-size:15px}.crow .tmp .tmx{position:static;flex:0 0 auto;margin-left:6px;min-height:0;top:auto}
.crow .res{margin-left:auto;text-align:right}.crow .est{font:700 22px/1 'Barlow Condensed',sans-serif;color:var(--ink)}.cr .est small{display:block;margin-top:3px;font:500 12px system-ui,sans-serif;color:var(--mute);text-align:center}.crow .est small{font:500 12px system-ui,sans-serif;color:var(--mute);margin-left:5px}.crow .est.na{font:500 13px/1.3 system-ui,sans-serif;color:var(--mute);display:block;max-width:200px}.crow .est.bad{color:var(--red2)}.crow .yt{font-size:12px;font-weight:700;color:var(--gold);text-transform:uppercase;letter-spacing:.05em}
.csec{margin:30px 0 16px;padding-bottom:8px;border-bottom:2px solid var(--gold);font:700 30px/1.1 'Barlow Condensed',sans-serif;letter-spacing:.02em;color:var(--ink);text-align:center}.mh{margin:18px 0 10px;font-size:20px;text-align:center}.bsec{margin:6px 0 18px}.sbh{margin:14px 0 8px;text-align:center;color:#c9ced6;font-size:13px;font-weight:700;text-transform:uppercase;letter-spacing:.05em}.sbs.sbm span{min-width:78px;padding:7px 12px 9px;border-color:rgba(201,206,214,.5);background:linear-gradient(180deg,rgba(201,206,214,.12),var(--card))}.sbs.sbm i{font-size:20px;filter:grayscale(1) brightness(1.35) contrast(1.1)}.sbs.sbm b{color:#c9ced6;font-size:12px}.sbs.sbm em{font-size:22px}.sbs{display:flex;flex-wrap:wrap;justify-content:center;gap:10px}.sbs span{display:flex;flex-direction:column;align-items:center;min-width:96px;padding:10px 16px 12px;border-radius:16px;border:1px solid rgba(240,180,41,.45);background:linear-gradient(180deg,rgba(240,180,41,.12),var(--card));text-align:center}.sbs i{font-style:normal;font-size:26px;line-height:1}.sbs b{color:var(--gold);font-size:14px;margin:4px 0 2px;text-transform:uppercase;letter-spacing:.04em}.sbs em{font:700 30px/1 'Barlow Condensed',sans-serif;font-style:normal;color:var(--ink)}
.mform{display:flex;flex-direction:column;gap:6px;margin:10px 0 14px;padding:12px;border:1px solid var(--line);border-radius:12px;background:var(--card)}.mform label{font-weight:600;font-size:14px;margin-top:4px}.mform input,.mform textarea,.mform select{box-sizing:border-box;width:100%}.mform textarea{font:inherit;color:var(--ink);background:#0f0d0c;border:1px solid var(--line);border-radius:12px;padding:10px 12px;resize:vertical}.mgrid{display:grid;grid-template-columns:1fr 1fr;gap:10px}.mform .tmp{max-width:300px}.mform select.bsel{width:auto;max-width:100%;box-sizing:content-box}.mform .mgrid>div{display:flex;flex-direction:column;align-items:flex-start;gap:2px}.mform label{margin-top:10px}.mform input:not(.tbn),.mform textarea{border:0;border-bottom:1.5px solid color-mix(in srgb,var(--mute) 45%,transparent);border-radius:0;background:none;padding:6px 2px;font-size:17px;color:var(--ink)}.mform input:not(.tbn):focus,.mform textarea:focus{outline:0;border-bottom-color:var(--gold)}.mform textarea{resize:none;min-height:0;field-sizing:content}
.mlist{display:flex;flex-direction:column;gap:8px;margin-top:12px}.mres{padding:10px 12px;border:1px solid var(--line);border-radius:12px;background:var(--card)}.mres p{margin:4px 0;line-height:1.4}.mio{background:transparent;color:var(--ink);border:1px solid rgba(255,255,255,.45);border-radius:10px;padding:0 18px;font-weight:700}.mio:hover{border-color:#fff}.paywall{text-align:center}.pfeat{list-style:none;padding:0;margin:16px auto;max-width:360px;text-align:left;display:flex;flex-direction:column;gap:10px}.pfeat li{padding:10px 12px;border:1px solid var(--line);border-radius:12px;background:var(--card);color:var(--mute);font-size:14px}.pfeat b{display:block;color:var(--ink);font-size:16px;margin-bottom:4px}.pfeat li{line-height:1.45}.pplans{display:flex;gap:10px;justify-content:center;flex-wrap:wrap;margin:18px 0 8px}.pplans button{display:flex;flex-direction:column;align-items:center;min-width:140px;padding:14px 18px;border-radius:14px;border:2px solid var(--gold);background:linear-gradient(180deg,rgba(240,180,41,.16),var(--card));color:var(--ink)}.pplans b{font:700 30px/1 'Barlow Condensed',sans-serif}.pplans span{font-size:13px;color:var(--mute);margin-top:4px}.phint{color:var(--mute);font-size:13px;margin:6px 0}.pman{margin:22px 0 0;text-align:center;color:var(--mute);font-size:13px}.macts{display:flex;gap:12px;flex:0 0 auto}.mtop{display:flex;justify-content:space-between;align-items:baseline;gap:8px}
.mev{font-size:16px}.mtime{font:700 24px/1 'Barlow Condensed',sans-serif;margin-left:6px}.bdg{display:inline-block;margin-left:8px;padding:2px 8px;border-radius:999px;font-size:12px;font-weight:700;background:#2c2522;color:var(--ink);vertical-align:3px}.bdg.pb{background:var(--gold);color:#1b1200}
.mmeta{color:var(--mute);font-size:13px}.mlab{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;margin-right:4px}.mlab.ok{color:var(--easy)}.mlab.no{color:var(--red2)}.mfoc{font-size:13px;color:#8fd3e6}.mtip{font-size:14px;margin:6px 0 0}
.ctip{margin:4px 0 12px;padding:10px 12px;border-left:3px solid #5bc0de;color:var(--ink);background:rgba(91,192,222,.08);border-radius:0 10px 10px 0;line-height:1.45}
.spbar{position:fixed;left:50%;bottom:calc(10px + env(safe-area-inset-bottom));transform:translateX(-50%);z-index:59;display:flex;gap:4px;padding:4px;border-radius:999px;background:rgba(24,20,18,.92);border:1px solid var(--line);backdrop-filter:blur(6px)}
.spbar button{min-height:0;padding:7px 12px;border:0;border-radius:999px;background:none;color:var(--mute);font-size:13px;font-weight:600;white-space:nowrap}.spbar button.on{background:var(--red);color:#fff}
body{padding-bottom:64px}`;
  document.head.appendChild(css);

  const left = document.createElement('section');
  left.className = 'sp l'; left.setAttribute('aria-label', 'Meet results');

  const right = document.createElement('section');
  right.className = 'sp r'; right.setAttribute('aria-label', 'Event calculator');
  // Both side pages sit inside a fixed, clipped box, so a page waiting off-screen can never make the plan
  // wider than the phone (iPhones let a finger drag the whole plan sideways and leave it half-slid).
  const wrap = document.createElement('div');
  wrap.className = 'spwrap'; wrap.append(left, right);
  document.body.append(wrap);

  const bar = document.createElement('nav');
  bar.className = 'spbar'; bar.setAttribute('aria-label', 'Pages');
  bar.innerHTML = '<button type="button" data-sp="-1">Meet results</button><button type="button" data-sp="0" class="on">Plan</button><button type="button" data-sp="1">Event calculator</button>';
  document.body.appendChild(bar);

  let cur = 0, mine = null; // mine: times typed on this page (event -> text); starts from the runner's best times
  function bests() {
    const p = window.TK.S.p || {}, o = {}; EV.forEach(([e]) => { if (p['pb' + e] && isFinite(parseT(p['pb' + e]))) o[e] = String(p['pb' + e]); });
    // Casual runners' best times (1 mile is stored as 1600)
    if (p.lvl === 'fit') (p.fpb || []).forEach(x => { const e = String(x.d) === '1600' ? 'mile' : String(x.d); if (x.t && EV.some(v => v[0] === e) && isFinite(parseT(x.t))) o[e] = String(x.t); });
    return o;
  }

  // Each event's time is a big plain number the runner types straight onto (see tmPick in index.html).
  const crow = r => `<div class="cr" data-crow="${r.e}"><label for="cx${r.e}_${spec(r.e) === 'h' ? 'h' : 's'}">${lbl(r.e)}</label>${tmPick(`data-cx="${r.e}"`, mine[r.e] || '', spec(r.e), 'cx' + r.e, r.e)}<div class="res">${r.out}</div></div>`;

  function drawCalc() {
    // times typed here are saved with the plan (S.calc), so they come back after a reload and on any signed-in device; a cleared box stays cleared
    { const c = (window.TK.S.calc && window.TK.S.calc.t) || {}; mine = { ...bests(), ...c }; for (const k in mine) if (!mine[k]) delete mine[k]; }
    const all = EV.filter(([e]) => mine[e] && isFinite(parseT(mine[e])) && parseT(mine[e]) > 0).map(([e, d, r]) => ({ e, d, r, t: parseT(mine[e]) }));
    // A time faster than a world record (over about 10.6 m/s) or slower than 4x the reference is left out: it would throw every estimate off.
    const odd = k => k.d / k.t > 10.6 || k.t / k.r > 4;
    const known = all.filter(k => !odd(k)), bad = all.filter(odd);
    const n = known.length;
    const rows = EV.map(([e, d]) => {
      const road = ROAD(d);
      const has = known.find(k => k.e === e), wrong = bad.find(k => k.e === e);
      let out = '';
      if (wrong) out = `<span class="est bad">Check this time</span>`;
      else if (!has) {
        if (n) { const p = predict(known, d); out = p ? `<span class="est">≈ ${fmtT(p.t)}</span>` : '<span class="est na">Impossible to determine</span>'; }
      } else {
        // the runner's own time: still show what their other events say they could run now (handy if this one is old)
        const oth = known.filter(k => k.e !== e), p = oth.length ? predict(oth, d) : null;
        if (p) out = `<span class="est">≈ ${fmtT(p.t)}<small>from your other events${p.t < has.t - 0.05 ? ' · PB in reach' : ''}</small></span>`;
      }
      return { e, has, out, road };
    });
    right.innerHTML = `<div class="spw cal"><span class="prem">Premium</span><h2>Event calculator</h2>
<p class="ctip">The more events you put in, the more accurate the results will be.</p>
<h3 class="csec">Track: 60 m to 3000 m</h3>
${rows.filter(r => !r.road).map(r => `${crow(r)}`).join('')}
<h3 class="csec">Longer: 5K to 50K</h3>
${rows.filter(r => r.road).map(r => `${crow(r)}`).join('')}</div>`;
  }
  // Save on every digit (not only when the runner taps ✓ or leaves the box), so a time is never lost by swiping away mid-typing.
  const keepCx = h => { const S = window.TK.S; S.calc = { t: { ...((S.calc && S.calc.t) || {}), [h.dataset.cx]: h.value || '' }, at: Date.now() }; window.TK.save(); };
  right.addEventListener('input', e => { const h = e.target.closest('input[data-cx]'); if (h) keepCx(h); });
  right.addEventListener('change', e => {
    const h = e.target.closest('input[data-cx]'); if (!h) return;
    keepCx(h);
    const y = right.scrollTop; drawCalc(); right.scrollTop = y;
  });

  /* ---------- meet results ----------
     Every race the runner enters (S.meets): event, time, optional splits, and what went well or badly.
     A time faster than the saved best becomes the new best (PB badge); the fastest of the year gets SB.
     Problems from the last few months' races (pacing, start, finish) steer one hard session until the next meet (TK.meetFocus, used by plan(); see steer). */
  const esc = x => String(x == null ? '' : x).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const TK = window.TK;
  const meets = () => (Array.isArray(TK.S.meets) ? TK.S.meets : (TK.S.meets = []));
  const today = () => TK.keyOf(new Date());
  // a new race defaults to the most recent meet day of the last week (people often add results the day after), else today
  const lastMeet = () => { const t = today(), wk = TK.keyOf(new Date(Date.now() - 7 * 864e5)), c = [TK.S.p.meet, ...(Array.isArray(TK.S.pm) ? TK.S.pm : [])].filter(k => k && k <= t && k >= wk).sort(); return c.length ? c[c.length - 1] : t; };
  const addDays = (k, n) => { const [y, m, d] = k.split('-').map(Number); return TK.keyOf(new Date(y, m - 1, d + n)); };
  const nice = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); };
  const dist = e => (TK.EVS[e] || [0])[0];

  // Splits like "24, 34", "24.1 / 33.9" or "1:02, 1:12"
  const splitsOf = txt => String(txt || '').split(/[,;\/|]+|\s+(?:then|and)\s+|\s{2,}/i).map(x => parseT(x.trim().replace(/s$/, ''))).filter(x => isFinite(x) && x > 0);

  /* Splits can be typed as each lap's time (22, 26, 27) or as the clock at each pass of the line (22, 48, 1:15).
     A list that keeps going up and adds up to well over the race time (or ends on it) is clock times: turned into lap times here.
     When the clock list stops one pass short of the finish, the race time fills in the last lap. */
  function lapSplits(m) {
    const sp = splitsOf(m.splits), T = parseT(m.t);
    const up = sp.length >= 2 && sp.every((x, i) => !i || x > sp[i - 1]);
    const clock = up && isFinite(T) && (sp.reduce((a, b) => a + b, 0) > T * 1.1 || Math.abs(sp[sp.length - 1] - T) < 1.5);
    if (!clock) return { sp, clock: null };
    const c = sp.slice(), n = legs(dist(m.ev), m.io, lapM(m)).length;
    if (c.length === n - 1 && c[c.length - 1] < T) c.push(T);
    return { sp: c.map((x, i) => Math.round((i ? x - c[i - 1] : x) * 100) / 100), clock: sp };
  }
  const fmtS = x => x < 60 ? x.toFixed(1) : fmtT(Math.round(x * 10) / 10);
  // What the race says to work on. Splits first (two halves), then the runner's own words about what went badly.
  const RX = {
    start: /slow start|bad start|poor start|reaction|(?:the |my |out of the )?blocks|stumbl|got out slow|slow out|false start|start was/i,
    pace: /faded|fade|died|tied up|tying up|went out (?:too )?(?:fast|hard|quick)|too fast|out too quick|pacing|pace was off|blew up|hit the wall|slowed (?:down|a lot)|couldn.?t hold|ran out of gas|struggled at the end|\bpac(?:e|ed|ing)\b|uneven|splits were off/i,
    slowout: /too slow (?:at the )?start|out too slow|went out (?:too )?slow|held back|too much left|had more left|could have gone faster|too conservative/i,
    finish: /no kick|weak finish|bad finish|got passed|passed at the end|last 100|final 100|finish was|no finish/i,
    form: /\bform\b|\b(?:bad|poor|terrible|awful|sloppy|messy|ugly) from\b|\bfrom (?:was|got|fell|went to)\b|technique|posture|sloppy|flail|fell apart|lost (?:my )?shape|ran ugly|leaned back|sat back|over.?strid|heel strik|tense|tight shoulders|shoulders (?:came |went |were )?up|arms (?:were |went |got )?(?:everywhere|across|crossing|wild)/i,
    bend: /bend|curve/i
  };
  // Splits are per lap: 200 m indoors, 400 m outdoors (a 400 or shorter outdoors is split per 200, since it is one lap)
  const segOf = (d, io) => io === 'in' || d <= 400 ? 200 : 400;
  /* A race can also be on a track of another length (m.lap, metres; e.g. a 166 m indoor track): splits are then each time the
     runner passes the finish line, part lap first (800 m on 166 m = 136 + 4 x 166). A race no longer than one lap is split per 200 m. */
  const stdLap = io => io === 'in' ? 200 : 400;
  const lapM = m => { const v = +(m && m.lap); return v >= 100 && v <= 1000 && Math.abs(v - stdLap(m.io)) > .01 ? v : 0; };
  function legs(d, io, lap) {
    let seg = lap && d > lap + .5 ? lap : segOf(d, io), n = Math.floor(d / seg + 1e-6), r = Math.round((d - n * seg) * 10) / 10;
    if (r < 1) r = 0;
    const L = []; if (r) L.push(r); for (let i = 0; i < n; i++) L.push(seg);
    return L;
  }
  const lapTxt = m => TK.lapName(m);
  // the words in the Splits label: which laps to type in
  const spWhat = (ev, io, lap) => lap ? (dist(ev) > lap + .5 ? `every time you pass the finish line on your ${lapTxt(lap)} track${legs(dist(ev), io, lap)[0] !== lap ? ', part lap first' : ''}: lap times or the clock` : 'each 200 m') : io === 'in' ? 'indoor 200 m laps' : dist(ev) > 400 ? 'outdoor 400 m laps' : 'each 200 m';
  /* No splits entered: a typical split pattern for the final time. 400 m: 2nd 200 about 10% slower than the 1st;
     longer races: quickest first lap (the start), even middle laps, a slightly slower last lap. A part lap comes first (1500 m = 300 + 400s). */
  function estSplits(m) {
    const d = dist(m.ev), T = parseT(m.t); if (d < 400 || !isFinite(T) || T <= 0) return [];
    const L = legs(d, m.io, lapM(m));
    if (L.length < 2) return [];
    const w = L.map((l, i) => l * (L.length === 2 ? (i ? 1.05 : .95) : i === 0 ? .97 : i === L.length - 1 ? 1.02 : 1));
    const sum = w.reduce((a, b) => a + b, 0);
    return w.map(x => T * x / sum);
  }
  function spHint(ev, io, lap) {
    const d = dist(ev), L = legs(d, io, lap), n = L.length;
    if (d <= 200) return 'optional';
    const ref = (EV.find(x => x[1] === d) || [0, 0, 0])[2] * 1.1, ex = L.slice(0, 4).map((l, i) => Math.round(ref / d * l * (1 + i * .04)));
    if (lap && d > lap + .5) { let c = 0; const ck = ex.slice(0, 3).map(x => fmtT(c += x).replace(/\.00$/, '')); return `e.g. ${ck.join(', ')}… or ${ex.slice(0, 3).join(', ')}…`; }
    return `Each ${L[L.length - 1]} m${io === 'in' ? ' lap' : ''}, e.g. ${ex.join(', ')}${n > 4 ? ', …' : ''}`;
  }
  function issueOf(m) {
    const d = dist(m.ev), sp = lapSplits(m).sp, L = legs(d, m.io, lapM(m));
    // compare the second half of the race with the first, when there is a split for every lap
    // (on a track of another length the half-way point can fall inside a lap: that lap's time is shared out by distance)
    if (d >= 400 && L.length >= 2 && sp.length === L.length) {
      let a = 0, at = 0;
      for (let i = 0; i < L.length && at < d / 2 - 1e-6; i++) { const f = Math.min(1, (d / 2 - at) / L[i]); a += sp[i] * f; at += L[i] * f; }
      const tot = sp.reduce((x, y) => x + y, 0), b = tot - a, diff = b - a;
      const show = sp.length > 2 ? `${fmtT(a)} then ${fmtT(b)} for each half` : `${fmtT(a)} then ${fmtT(b)}`;
      if (diff > (d === 400 ? 4 : d === 800 ? 5 : 8)) return { k: 'pace', why: `faded (${show})` };
      if (diff < (d === 400 ? 0.5 : d === 800 ? -1 : -3)) return { k: 'slowout', why: `had a lot left at the end (${show})` };
    }
    const t = String(m.bad || '');
    for (const k of KORD) if (RX[k].test(t)) return { k, why: '' };
    return null;
  }
  const KORD = ['start', 'slowout', 'pace', 'finish', 'form', 'bend'];
  // Every problem the race shows (splits and the runner's words), for the tips on its card
  const issuesOf = m => { const f = issueOf(m), t = String(m.bad || ''), L = f ? [f.k] : []; KORD.forEach(k => { if (!L.includes(k) && RX[k].test(t)) L.push(k); }); return L; };
  const FOCUS_INFO = {
    pace: { ty: 'race', re: /pace|race-model|broken|controlled/i, plan: 'a race-pace session to practise even pacing', tip: 'Run the first half a little slower than feels natural and stay relaxed. An even race finishes faster.' },
    slowout: { ty: 'race', re: /pace|race-model|broken/i, plan: 'a race-pace session so getting out at goal pace feels normal', tip: 'You had more left: get out a bit quicker and trust your fitness.' },
    start: { ty: 'speed', re: /block|start|accel/i, plan: 'more starts and acceleration work', tip: 'Drive low and push for the first 10 to 20 m before you rise.' },
    finish: { ty: 'se', re: /150|120|250|300|350|500|600|lactic|speed end/i, plan: 'speed endurance to hold your speed to the line', tip: 'Keep your arms driving and your form tall in the last 100 m.' },
    form: { ty: 'se', re: /\bform\b/i, plan: 'speed endurance reps that train you to hold your form when tired', tip: 'When you kick, stay tall: hips high, shoulders down and loose, arms driving forward and back, not across. You go faster by staying relaxed, not by straining.' },
    bend: { ty: 'race', re: /bend/i, plan: 'bend running', tip: 'Lean into the bend from your ankles and keep your inside arm close.' }
  };
  /* Which races steer the plan: every race from the last 3 months (indoor and outdoor together) that has a problem.
     Older races count only when there are none in the last 3 months: then the races from the 3 months before the newest race.
     A newer problem replaces an old one (blocks last year, pacing this year -> pacing).
     The plan works on the problem most of those races share (ties go to the newest race). */
  function steer(end) {
    const L = meets().filter(x => x.date <= end).sort((a, b) => a.date < b.date ? 1 : -1);
    if (!L.length) return null;
    const recent = L.filter(x => x.date >= addDays(end, -91)), pool = recent.length ? recent : L.filter(x => x.date >= addDays(L[0].date, -91));
    const R = pool.map(m => ({ m, is: issueOf(m) })).filter(x => x.is);
    if (!R.length) return null;
    const n = {}; R.forEach(x => n[x.is.k] = (n[x.is.k] || 0) + 1);
    const k = R.reduce((b, x) => n[x.is.k] > n[b] ? x.is.k : b, R[0].is.k);
    return { k, races: R.filter(x => x.is.k === k) };
  }
  TK.meetFocus = wsKey => {
    if (locked()) return null; // Premium: races steer the plan only for subscribers
    const s = steer(addDays(wsKey, 6));
    if (!s) return null;
    const f = FOCUS_INFO[s.k], top = s.races[0], m = top.m;
    const who = s.races.length > 1 ? `Your last ${s.races.length} races (${s.races.map(x => TK.lblE(x.m.ev)).join(', ')})` : `Your last ${TK.lblE(m.ev)}${top.is.why ? ' ' + top.is.why : m.bad ? ` (“${String(m.bad).slice(0, 60)}”)` : ''}`;
    return { ev: m.ev, ty: f.ty, re: f.re, who, plan: f.plan, tip: f.tip, note: `${who}: this week has ${f.plan}. ${f.tip}` };
  };

  // Indoor and outdoor bests are kept apart. PB = the fastest race ever in that event on that kind of track;
  // SB = the fastest this calendar year (a race from an earlier season is never an SB).
  const ioOf = m => m.io === 'in' ? 'in' : 'out';
  function badges() {
    const pb = {}, sb = {}, yr = today().slice(0, 4);
    [...meets()].sort((a, b) => a.date < b.date ? -1 : 1).forEach(m => {
      const t = parseT(m.t); if (!isFinite(t)) return;
      const k = m.ev + '|' + ioOf(m);
      if (!(pb[k] && pb[k].t <= t)) pb[k] = { t, id: m.id, ev: m.ev, io: ioOf(m) };
      if (m.date.slice(0, 4) === yr && !(sb[k] && sb[k].t <= t)) sb[k] = { t, id: m.id, ev: m.ev, io: ioOf(m) };
    });
    return { pb, sb };
  }
  function bestsHTML(B, yr) {
    const byD = (a, b) => dist(a.ev) - dist(b.ev);
    // Only the track picked in the top switch (Indoor or Outdoor). A season best the same as the PB isn't shown twice.
    const io = TK.S.p.indoor ? 'in' : 'out', name = io === 'in' ? 'Indoor' : 'Outdoor';
    return [[io, name]].map(([io, name]) => {
      const P = Object.values(B.pb).filter(x => x.io === io).sort(byD), Q = Object.values(B.sb).filter(x => x.io === io && !(B.pb[x.ev + '|' + io] && B.pb[x.ev + '|' + io].t === x.t)).sort(byD);
      if (!P.length) return '';
      return `<section class="bsec"><h3 class="mh">${name}</h3><div class="sbs">${P.map(x => `<span><i aria-hidden="true">🏅</i><b>${esc(TK.lblE(x.ev))} PB</b><em>${esc(fmtT(x.t))}</em></span>`).join('')}</div>
${Q.length ? `<p class="sbh">${yr} season bests</p><div class="sbs sbm">${Q.map(x => `<span><i aria-hidden="true">🏅</i><b>${esc(TK.lblE(x.ev))} SB</b><em>${esc(fmtT(x.t))}</em></span>`).join('')}</div>` : ''}</section>`;
    }).join('');
  }

  let editing = false, delArm = '';
  /* Track choices for a race: the standard indoor and outdoor tracks, the runner's own tracks from Settings when those are
     another length, the length a saved race already has, and "other length" (typed in). Value: "out", "in", "in:166", "in:c". */
  function trackOpts(io0, lap0) {
    // the same lengths as Settings > Your track, plus the runner's own and the saved race's length if those aren't on the list
    const p = TK.S.p, G = { out: [['out', 'Outdoor (400 m track)']], in: [['in', 'Indoor (200 m track)']] }, seen = new Set(['out', 'in']);
    const add = (io, v) => { v = +v; if (!(v >= 100 && v <= 1000) || Math.abs(v - stdLap(io)) < .01) return; const k = io + ':' + (+v.toFixed(2)); if (seen.has(k)) return; seen.add(k); G[io].push([k, `${io === 'in' ? 'Indoor' : 'Outdoor'} (${lapTxt(v)} track)`]); };
    [402.336, 350, 333.33, 300].forEach(v => add('out', v)); [160, 300].forEach(v => add('in', v));
    add('out', p.lapOut); add('in', p.lapIn); if (lap0) add(io0, lap0);
    G.out.push(['out:c', 'Outdoor, other length…']); G.in.push(['in:c', 'Indoor, other length…']);
    const O = [...G.out, ...G.in];
    const sel = lap0 ? io0 + ':' + (+lap0.toFixed(2)) : io0;
    return O.map(([v, t]) => `<option value="${v}"${v === sel ? ' selected' : ''}>${esc(t)}</option>`).join('');
  }
  // what the Track box says now: { io, lap } (lap 0 = standard; NaN = "other length" with no valid number typed yet)
  function trackNow() {
    const v = String(left.querySelector('#mio').value), [io, l] = v.split(':');
    if (!l) return { io, lap: 0 };
    if (l !== 'c') return { io, lap: +l };
    const x = parseFloat(String(left.querySelector('#mlapc').value).replace(',', '.'));
    return { io, lap: x >= 100 && x <= 1000 ? (Math.abs(x - stdLap(io)) < .01 ? 0 : +x.toFixed(2)) : NaN };
  }
  function formHTML(E) {
    const main = TK.S.p.main || '400', evs = Object.keys(TK.EVS), ev0 = E ? E.ev : main, io0 = E ? (E.io || 'out') : (TK.S.p.indoor ? 'in' : 'out'), lap0 = E ? lapM(E) : lapM({ io: io0, lap: io0 === 'in' ? TK.S.p.lapIn : TK.S.p.lapOut });
    return `<form class="mform" id="mform"${E ? ` data-eid="${esc(E.id)}"` : ''}>
<div class="mgrid"><div><label for="mdate">Date</label><input type="date" id="mdate" name="date" value="${E ? E.date : lastMeet()}" max="${today()}" required></div>
<div><label for="mev">Event</label><select id="mev" name="ev" class="bsel">${evs.map(e => `<option value="${e}"${e === ev0 ? ' selected' : ''}>${esc(TK.lblE(e))}</option>`).join('')}</select></div></div>
<label for="mio">Track</label><select id="mio" name="io" class="bsel sm">${trackOpts(io0, lap0)}</select><input id="mlapc" inputmode="decimal" placeholder="Track length in metres, e.g. 166" aria-label="Track length in metres" hidden>
<label for="mname">Meet (optional)</label><input id="mname" name="name" maxlength="60" placeholder="e.g. Truro Indoor Open" value="${esc(E ? E.name : '')}">
<label for="mt_s">Time</label><div id="mtw">${tmPick('data-mt name="t"', E ? E.t : '', TK.tmSpec(ev0), 'mt', ev0)}</div>
<label for="msp">Splits (optional, <span id="msptr">${esc(spWhat(ev0, io0, lap0))}</span>; leave blank and we estimate them)</label><input id="msp" name="splits" maxlength="80" placeholder="${esc(spHint(ev0, io0, lap0))}" value="${esc(E ? E.splits : '')}">
<label for="mgood">What went well</label><textarea id="mgood" name="good" rows="2" maxlength="300" placeholder="e.g. strong start, good bend">${esc(E ? E.good : '')}</textarea>
<label for="mbad">What didn't go well</label><textarea id="mbad" name="bad" rows="2" maxlength="300" placeholder="e.g. slow out of the blocks, faded in the last 100">${esc(E ? E.bad : '')}</textarea>
<div class="nav"><button type="submit" class="pri">${E ? 'Save changes' : 'Save race'}</button><button type="button" data-mcancel>Cancel</button></div></form>`;
  }
  function drawMeets() {
    // Races follow the Indoor/Outdoor switch at the top, like the bests above them.
    const io = TK.S.p.indoor ? 'in' : 'out', all = meets();
    const L = all.filter(m => ioOf(m) === io || editing === m.id).sort((a, b) => a.date < b.date ? 1 : -1), sb = badges(), yr = today().slice(0, 4);
    const evs = Object.keys(TK.EVS), main = TK.S.p.main || '400', st = locked() ? null : steer(today()), stIds = new Set(st ? st.races.map(x => x.m.id) : []);
    left.innerHTML = `<div class="spw"><span class="prem">Premium</span><h2>Meet results</h2>
<p class="lead">Every race in one place. Say what went well and what didn't. Your plan uses your races from the last 3 months to add training and advice for what they show you need to work on.</p>
${bestsHTML(sb, yr)}
${editing === true ? formHTML(null)
      : `<div class="nav"><button type="button" class="pri" data-madd>+ Add a race</button><button type="button" class="mio" data-mio aria-label="${TK.S.p.indoor ? 'Switch to outdoor track' : 'Switch to indoor track'}">${TK.S.p.indoor ? 'Outdoor' : 'Indoor'}</button></div>`}
<div class="mlist">${L.length ? L.map(m => {
        if (editing === m.id) return formHTML(m);
        const is = issueOf(m), y = m.date.slice(0, 4), k = m.ev + '|' + ioOf(m), isPB = sb.pb[k] && sb.pb[k].id === m.id, isSB = sb.sb[k] && sb.sb[k].id === m.id;
        return `<article class="mres"><div class="mtop"><div><b class="mev">${esc(TK.lblE(m.ev))}</b> <span class="mtime">${esc(fmtT(parseT(m.t)))}</span>${isPB ? '<span class="bdg pb">🏅 PB</span>' : isSB ? '<span class="bdg">SB</span>' : ''}</div><span class="macts"><button type="button" class="linkb" data-medit="${esc(m.id)}">Edit</button><button type="button" class="linkb" data-mdel="${esc(m.id)}">${delArm === m.id ? 'Tap again to delete' : 'Delete'}</button></span></div>
<p class="mmeta">${esc(nice(m.date))}${m.io === 'in' ? ' · indoor' : ''}${lapM(m) ? ' · ' + esc(lapTxt(lapM(m))) + ' track' : ''}${m.name ? ' · ' + esc(m.name) : ''}${(() => { const q = lapSplits(m); return q.clock ? ' · clock ' + esc(q.clock.map(fmtS).join(', ')) + ' · laps ' + esc(q.sp.map(fmtS).join(', ')) : q.sp.length ? ' · splits ' + esc(q.sp.map(fmtT).join(', ')) : estSplits(m).length ? ' · estimated splits ≈ ' + esc(estSplits(m).map(fmtS).join(', ')) : ''; })()}</p>
${m.good ? `<p><span class="mlab ok">Went well</span> ${esc(m.good)}</p>` : ''}${m.bad ? `<p><span class="mlab no">To work on</span> ${esc(m.bad)}</p>` : ''}
${issuesOf(m).map(k => `<p class="mtip">💡 ${esc(FOCUS_INFO[k].tip)}</p>`).join('')}
${is && stIds.has(m.id) ? `<p class="mfoc">Plan: ${esc(FOCUS_INFO[is.k].plan)} before your next meet.</p>` : st && issuesOf(m).length && m.date >= addDays(today(), -91) ? `<p class="mfoc">Your plan has ${esc(FOCUS_INFO[st.k].plan)} first, since that came up in more of your recent races.</p>` : ''}</article>`;
      }).join('') : all.length ? `<p class="lead">No ${io === 'in' ? 'indoor' : 'outdoor'} races yet. Tap ${io === 'in' ? 'Outdoor' : 'Indoor'} to see your ${io === 'in' ? 'outdoor' : 'indoor'} races.</p>` : '<p class="lead">No races yet. Add your first one above.</p>'}</div></div>`;
  }

  left.addEventListener('click', e => {
    if (casual()) return;
    if (e.target.closest('[data-madd]')) { editing = true; drawMeets(); const f = left.querySelector('#mform'); if (f) f.scrollIntoView({ block: 'start' }); return; }
    if (e.target.closest('[data-mcancel]')) { editing = false; drawMeets(); return; }
    if (e.target.closest('[data-mio]')) { TK.S.p.indoor = !TK.S.p.indoor; TK.save(); TK.render(); drawMeets(); TK.say((TK.S.p.indoor ? 'Indoor' : 'Outdoor') + ' track (' + TK.lapName(TK.LAPM()) + ' laps).', 3000); return; }
    const ed = e.target.closest('[data-medit]');
    if (ed) { editing = ed.dataset.medit; drawMeets(); const f = left.querySelector('#mform'); if (f) f.scrollIntoView({ block: 'center' }); return; }
    const d = e.target.closest('[data-mdel]');
    if (d) {
      const id = d.dataset.mdel;
      if (delArm !== id) { delArm = id; drawMeets(); setTimeout(() => { if (delArm === id) { delArm = ''; if (cur === -1) drawMeets(); } }, 4000); return; }
      delArm = ''; TK.S.mdel = { ...(TK.S.mdel || {}), [id]: Date.now() }; TK.S.meets = meets().filter(m => m.id !== id); TK.save(); drawMeets(); TK.render(); TK.say('Race deleted.', 3000);
    }
  });
  // the time picker follows the chosen event (sprints show hundredths, longer races minutes)
  function trackHints() {
    const ev = left.querySelector('#mev').value, { io, lap } = trackNow(), l = lap || 0;
    left.querySelector('#msptr').textContent = isNaN(lap) ? 'each lap of your track' : spWhat(ev, io, l);
    left.querySelector('#msp').placeholder = isNaN(lap) ? 'Type your track length first' : spHint(ev, io, l);
  }
  left.addEventListener('change', e => {
    if (e.target.id !== 'mev' && e.target.id !== 'mio' && e.target.id !== 'mlapc') return;
    if (e.target.id === 'mio') { const c = left.querySelector('#mlapc'), oth = /:c$/.test(e.target.value); c.hidden = !oth; if (oth) { c.value = ''; c.focus(); } }
    if (e.target.id === 'mev') left.querySelector('#mtw').innerHTML = tmPick('data-mt name="t"', '', TK.tmSpec(left.querySelector('#mev').value), 'mt', left.querySelector('#mev').value);
    trackHints();
  });
  left.addEventListener('input', e => { if (e.target.id === 'mlapc') trackHints(); });
  left.addEventListener('submit', e => {
    if (e.target.id !== 'mform') return;
    e.preventDefault();
    const fd = new FormData(e.target), t = String(left.querySelector('input[data-mt]').value || ''), tt = parseT(t), ev = String(fd.get('ev'));
    if (!isFinite(tt) || tt <= 0) { TK.say('Pick your time first.', 3000); return; }
    const tr = trackNow();
    if (isNaN(tr.lap)) { TK.say('Type your track length (100 to 1000 metres).', 3000); left.querySelector('#mlapc').focus(); return; }
    const E = e.target.dataset.eid ? meets().find(x => x.id === e.target.dataset.eid) : null;
    const m = { id: E ? E.id : Date.now().toString(36) + Math.random().toString(36).slice(2, 6), date: String(fd.get('date') || today()), ev, t, io: tr.io === 'in' ? 'in' : 'out', ...(tr.lap ? { lap: tr.lap } : {}), name: String(fd.get('name') || '').trim(), splits: String(fd.get('splits') || '').trim(), good: String(fd.get('good') || '').trim(), bad: String(fd.get('bad') || '').trim(), at: Date.now() };
    const p = TK.S.p, old = parseT(p['pb' + ev]);
    if (E && E.pb && E.ev === ev) {
      // this race set the PB: an edited time becomes the PB, unless another race of this event is faster
      const others = meets().filter(x => x.id !== E.id && x.ev === ev).map(x => parseT(x.t)).filter(isFinite), bo = Math.min(Infinity, ...others);
      if (tt <= bo) { m.pb = 1; p['pb' + ev] = t; } else p['pb' + ev] = fmtT(bo).replace(/^0:/, '');
    } else if (!isFinite(old) || tt < old) { m.pb = 1; p['pb' + ev] = t; }
    if (E) meets().splice(meets().indexOf(E), 1, m); else meets().push(m); TK.save(); editing = false; drawMeets(); TK.render();
    const is = issueOf(m);
    TK.say(m.pb && !(E && E.pb) ? `New PB in the ${TK.lblE(ev)}! 🏅` + (is ? ' Your plan now works on ' + FOCUS_INFO[is.k].plan + '.' : '') : is ? 'Saved. Your plan now works on ' + FOCUS_INFO[is.k].plan + '.' : E ? 'Race updated.' : 'Race saved.', 3000);
  });

  /* ---------- best times (Casual mode uses the same left page) ----------
     Casual runners don't race, but they still chase faster times. Their best times live in S.p.fpb ({d,t,w,date,src}),
     the same list the plan reads. TK.autoPB fills them, and race-mode PBs, from Strava runs and runs logged in the app. */
  const casual = () => (TK.S.p || {}).lvl === 'fit';
  const FD = [['400', '400 m', 400], ['800', '800 m', 800], ['1500', '1500 m', 1500], ['1600', '1 mile', 1609], ['3000', '3 km', 3000], ['5000', '5K', 5000], ['10000', '10K', 10000], ['21097', 'Half marathon', 21097], ['42195', 'Marathon', 42195]];
  const fdName = d => (FD.find(x => x[0] === String(d)) || [0, d + ' m'])[1];
  const fdDist = d => (FD.find(x => x[0] === String(d)) || [0, 0, +d || 0])[2];
  const fpb = () => (Array.isArray(TK.S.p.fpb) ? TK.S.p.fpb : (TK.S.p.fpb = []));
  // whole seconds for longer runs (1:05, 24:30, 1:52:10)
  const hms = s => { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); };
  const near = (m, d) => Math.abs(m - d) / d <= (d <= 800 ? 0.05 : 0.03);
  const label = () => { const c = casual(), t = c ? 'Best times' : 'Meet results'; const b = bar.querySelector('[data-sp="-1"]'); if (b && b.textContent !== t) b.textContent = t; left.setAttribute('aria-label', t); };

  /* runs: [{date, m (metres), s (seconds), whole (1 = the whole run, 0 = a Strava best effort inside a longer run), src}] */
  TK.autoPB = (runs, quiet) => {
    const S = TK.S, p = S.p, seen = S.pbSeen || (S.pbSeen = []), got = [];
    for (const r of runs || []) {
      const m = +r.m, s = +r.s; if (!(m > 0 && s > 0) || m / s > 10.6) continue; // faster than a world record: a GPS slip
      const key = r.date + '|' + Math.round(m) + '|' + Math.round(s); if (seen.includes(key)) continue; seen.push(key);
      const from = r.src === 'Strava' ? 'From your Strava run' : r.src === 'Garmin' ? 'From your Garmin run' : 'From a run you logged';
      if (casual()) {
        // Strava's best efforts are GPS splits: trusted from 1 km up. The whole run counts at any distance.
        const f = FD.find(x => r.whole ? near(m, x[2]) : Math.abs(m - x[2]) / x[2] <= 0.01 && x[2] >= 1000); if (!f) continue;
        const L = fpb(), i = L.findIndex(x => String(x.d) === f[0]), old = i >= 0 ? parseT(L[i].t) : NaN, t = s * f[2] / m;
        if (isFinite(old) && old <= t) continue;
        const e = { d: f[0], t: hms(t), w: 'now', date: r.date, src: from, at: Date.now() };
        if (i >= 0) L[i] = e; else L.push(e);
        got.push(f[1] + ' ' + e.t);
      } else {
        if (!r.whole) continue;
        const ev = Object.keys(TK.EVS).find(e => near(m, TK.EVS[e][0])); if (!ev) continue;
        const t = s * TK.EVS[ev][0] / m, old = parseT(p['pb' + ev]);
        if (isFinite(old) && old <= t + 0.005) continue;
        const tt = t < 60 ? t.toFixed(2) : fmtT(t);
        p['pb' + ev] = tt;
        meets().push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), date: r.date, ev, t: tt, io: p.indoor ? 'in' : 'out', name: from, splits: '', good: '', bad: '', pb: 1, auto: 1, at: Date.now() });
        got.push(TK.lblE(ev) + ' ' + tt);
      }
    }
    if (seen.length > 400) seen.splice(0, seen.length - 400);
    if (got.length) { TK.save(); if (cur === -1) redraw(); if (!quiet) TK.say('New best: ' + got.join(', ') + ' 🏅', 3000); }
    return got.length;
  };

  let bEdit = false, bDel = -1;
  function drawBests() {
    const L = fpb().map((x, i) => ({ ...x, i })).filter(x => x.t).sort((a, b) => fdDist(a.d) - fdDist(b.d));
    const yr = today().slice(0, 4), wn = { now: 'This year', recent: '1–3 years ago', old: 'Longer ago' };
    left.innerHTML = `<div class="spw"><span class="prem">Premium</span><h2>Best times</h2>
<p class="lead">Your fastest times. Runs from Strava or runs you log in TrackKick update them on their own, and you can add your own.</p>
${bEdit ? `<form class="mform" id="bform">
<div class="mgrid"><div><label for="bd">Distance</label><select id="bd" name="d" class="bsel">${FD.map(([v, l]) => `<option value="${v}"${v === '5000' ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
<div><label for="bdate">Date</label><input type="date" id="bdate" name="date" value="${today()}" max="${today()}" required></div></div>
<label for="bt_h">Time</label>${tmPick('data-bt name="t"', '', 'h', 'bt', '')}
<div class="nav"><button type="submit" class="pri">Save time</button><button type="button" data-bcancel>Cancel</button></div></form>`
      : '<div class="nav"><button type="button" class="pri" data-badd>+ Add a time</button></div>'}
<div class="mlist">${L.length ? L.map(x => `<article class="mres"><div class="mtop"><div><b class="mev">${esc(fdName(x.d))}</b> <span class="mtime">${esc(x.t)}</span>${x.date && x.date.slice(0, 4) === yr ? '<span class="bdg pb">🏅 PB</span>' : ''}</div><button type="button" class="linkb" data-bdel="${x.i}">${bDel === x.i ? 'Tap again to delete' : 'Delete'}</button></div>
<p class="mmeta">${x.date ? esc(nice(x.date)) : esc(wn[x.w] || '')}${x.src ? ' · ' + esc(x.src) : ''}</p></article>`).join('') : '<p class="lead">No best times yet. Log a run at a set distance (like 1 mile or 5K), connect Strava, or add one above.</p>'}</div></div>`;
  }
  function drawLeft() { label(); if (casual()) drawBests(); else drawMeets(); }

  left.addEventListener('click', e => {
    if (!casual()) return;
    if (e.target.closest('[data-badd]')) { bEdit = true; drawBests(); return; }
    if (e.target.closest('[data-bcancel]')) { bEdit = false; drawBests(); return; }
    const d = e.target.closest('[data-bdel]');
    if (d) {
      const i = +d.dataset.bdel;
      if (bDel !== i) { bDel = i; drawBests(); setTimeout(() => { if (bDel === i) { bDel = -1; if (cur === -1 && casual()) drawBests(); } }, 4000); return; }
      bDel = -1; { const g = fpb()[i]; if (g) TK.S.p.fdel = { ...(TK.S.p.fdel || {}), [String(g.d)]: Date.now() }; } fpb().splice(i, 1); TK.save(); drawBests(); TK.render(); TK.say('Time deleted.', 3000);
    }
  });
  left.addEventListener('submit', e => {
    if (e.target.id !== 'bform') return;
    e.preventDefault();
    const fd = new FormData(e.target), t = String(left.querySelector('input[data-bt]').value || ''), tt = parseT(t), d = String(fd.get('d')), date = String(fd.get('date') || today());
    if (!isFinite(tt) || tt <= 0) { TK.say('Pick your time first.', 3000); return; }
    const L = fpb(), i = L.findIndex(x => String(x.d) === d), old = i >= 0 ? parseT(L[i].t) : NaN;
    const y = +today().slice(0, 4) - +date.slice(0, 4), e2 = { d, t: hms(tt), w: y < 1 ? 'now' : y <= 3 ? 'recent' : 'old', date, at: Date.now() };
    if (isFinite(old) && old <= tt && i >= 0 && L[i].w === 'now') { bEdit = false; drawBests(); TK.say(`Saved. Your best ${fdName(d)} is still ${L[i].t}.`, 3000); return; }
    if (i >= 0) L[i] = e2; else L.push(e2);
    TK.save(); bEdit = false; drawBests(); TK.render();
    TK.say(isFinite(old) && tt < old ? `New best ${fdName(d)}: ${e2.t} 🏅` : 'Time saved.', 3000);
  });
  TK.render();

  /* ---------- Premium (paid with Stripe through the sync server) ----------
     Payments stay off until the server has Stripe set up; until then both pages stay open to everyone.
     Best times (Casual mode) is free. Status is kept on the device so the pages open offline. */
  async function premRefresh() {
    try {
      const t = acctTok(), r = await fetch(SV + '/pay/status', { headers: t ? { Authorization: 'Bearer ' + t } : {} });
      if (!r.ok) return;
      const was = locked(); PR = await r.json(); try { localStorage.setItem(KPR, JSON.stringify(PR)); } catch (e) {}
      // don't redraw a page under the runner's fingers while they're typing a time on it (only if Premium turned on or off)
      const typing = document.activeElement && document.activeElement.closest && document.activeElement.closest('.sp');
      if (cur && (!typing || was !== locked())) redraw(); if (was !== locked()) TK.render();
    } catch (e) {}
  }
  async function payApi(path, body) {
    const r = await fetch(SV + path, { method: 'POST', headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + acctTok() }, body: JSON.stringify(body || {}) });
    return r.json().catch(() => ({}));
  }
  function drawPay(el, what) {
    const P = PR.plans || { month: 2.99, year: 25, trial: 7 }, save = Math.round((1 - P.year / (P.month * 12)) * 100);
    const money = n => 'CA$' + (Number.isInteger(n) ? n : n.toFixed(2));
    el.innerHTML = `<div class="spw paywall"><span class="prem">Premium</span><h2>${what === 'calc' ? 'Event calculator' : what === 'bests' ? 'Best times' : 'Meet results'}</h2>
<p class="lead">${what === 'calc' ? 'See what your times say you can run in every event, from 60 m to 50K, and where a PB is in reach.' : what === 'bests' ? 'All your best times in one place, updated by themselves from Strava, Garmin and runs you log, with PB medals. (You can still enter best times in Settings for free.)' : 'Log every race, earn PB and season-best medals, and let your plan work on what went wrong before your next meet.'}</p>
<ul class="pfeat">${casual() ? `<li><b>🏅 Best times</b>Every distance in one place, from 400 m to the marathon. It updates by itself from Strava, Garmin and the runs you log, and gives you a PB medal each time you beat one.</li>` : `<li><b>🏁 Meet results</b>Log every race with your time, splits and how it went. Your PBs and season bests update by themselves and show as medals. No splits? It estimates them from your time.</li><li><b>🎯 A plan that learns from your races</b>Say what went wrong (a slow start, fading at the end, bad pacing) and your next hard sessions work on exactly that before your next meet.</li>`}<li><b>🧮 Event calculator</b>Put in the times you've run and see what you could run in every other event, from 60 m to 50K. It even shows when a PB is in reach in an event you haven't raced in a while.</li></ul>
<div class="pplans"><button type="button" data-buy="month"><b>${money(P.month)}</b><span>a month</span></button><button type="button" data-buy="year"><b>${money(P.year)}</b><span>a year${save > 0 ? ` · save ${save}%` : ''}</span></button></div>
<p class="phint">${PR.trialUsed ? 'Cancel any time.' : `${P.trial || 7} days free, then billed. Cancel any time before and you pay nothing.`}</p>
${PR.signedIn ? '' : '<p class="phint">You sign in first, so Premium works on all your devices.</p>'}</div>`;
  }
  function manageLink() { return PR.on && PR.premium ? `<p class="pman">${PR.status === 'trialing' ? 'Free trial' : 'Premium'}${PR.end ? (PR.cancel ? ' ends ' : PR.status === 'trialing' ? ' until ' : ' renews ') + new Date(PR.end * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : ''} · <button type="button" class="linkb" data-manage>Manage subscription</button></p>` : ''; }
  function redraw() {
    if (cur === 1) { if (locked()) drawPay(right, 'calc'); else { if (!mine) mine = bests(); drawCalc(); right.querySelector('.spw').insertAdjacentHTML('beforeend', manageLink()); } }
    // Both side pages are Premium in either mode (Casual's free best times live in Settings)
    if (cur === -1) { if (locked()) { label(); drawPay(left, casual() ? 'bests' : 'meets'); } else { drawLeft(); left.querySelector('.spw').insertAdjacentHTML('beforeend', manageLink()); } }
  }
  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-buy],[data-manage]'); if (!b || !e.target.closest('.sp')) return;
    if (!acctTok()) { const s = document.querySelector('[data-signin]'); TK.say('Sign in first, then pick your plan.', 3000); if (s) s.click(); return; }
    b.disabled = true;
    try {
      const j = b.dataset.buy ? await payApi('/pay/checkout', { plan: b.dataset.buy }) : await payApi('/pay/portal');
      if (j.url) { location.href = j.url; return; }
      TK.say(j.error === 'already' ? 'You already have Premium.' : "Payments couldn't start just now. Try again in a minute.", 3000);
      if (j.error === 'already') premRefresh();
    } catch (x) { TK.say("Payments couldn't start just now. Check your connection.", 3000); }
    b.disabled = false;
  });
  // Back from Stripe's checkout page
  { const m = location.hash.match(/^#paid=([01])$/);
    if (m) {
      history.replaceState(null, '', location.pathname);
      if (m[1] === '1') { TK.say('Welcome to TrackKick Premium! 🏅', 3000); let n = 0; const tick = async () => { await premRefresh(); if (!PR.premium && ++n < 8) setTimeout(tick, 2500); }; tick(); }
    } }
  premRefresh();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') premRefresh(); });
  window.addEventListener('storage', e => { if (e.key === 'trackkick.acct') premRefresh(); });

  function go(n) {
    n = Math.max(-1, Math.min(1, n)); if (n === cur) return;
    // finish any time being typed first, so it is kept
    { const a = document.activeElement; if (a && a.matches && a.matches('[data-tbn]') && a.closest('.sp')) a.blur(); }
    cur = n;
    left.classList.toggle('on', n === -1); right.classList.toggle('on', n === 1);
    if (n === 1) { mine = null; redraw(); right.scrollTop = 0; }
    if (n === -1) { redraw(); left.scrollTop = 0; }
    if (n) premRefresh();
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
  window.TK.pages = { go, label: () => { const was = left.getAttribute('aria-label'); label(); if (cur === -1 && was !== left.getAttribute('aria-label')) redraw(); }, predict: (times, d) => predict(EV.filter(([e]) => times[e]).map(([e, dd, r]) => ({ e, d: dd, r, t: parseT(times[e]) })), d) };
  label();
})();
