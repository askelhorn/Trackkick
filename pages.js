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
.sp .lead{color:var(--mute);margin:6px 0 14px;line-height:1.45}.sp .soon{display:grid;place-items:center;text-align:center;min-height:60vh}.sp .soon b{font:700 44px/1 'Barlow Condensed',sans-serif;color:var(--gold)}
.calc{display:flex;flex-direction:column;gap:8px}.crow{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border:1px solid var(--line);border-radius:12px;background:var(--card)}.crow.mine{border-color:color-mix(in srgb,var(--gold) 55%,transparent)}
.crow .ct{display:flex;align-items:baseline;justify-content:space-between;gap:10px}.crow label{font-weight:700;font-size:17px}.crow .tmp{position:relative;width:100%;max-width:280px;margin-left:auto}.crow .tmp .tmx{position:static;flex:0 0 auto;margin-left:6px}
.crow .est{font:700 24px/1 'Barlow Condensed',sans-serif;color:var(--ink);text-align:right}.crow .est small{font:500 12px system-ui,sans-serif;color:var(--mute);margin-left:6px}.crow .est.na{font:500 13px/1.3 system-ui,sans-serif;color:var(--mute);max-width:65%}.crow .est.bad{color:var(--red2)}.crow .yt{font-size:12px;font-weight:700;color:var(--gold);text-transform:uppercase;letter-spacing:.05em}
.ctip{margin:4px 0 12px;padding:10px 12px;border-left:3px solid #5bc0de;color:var(--ink);background:rgba(91,192,222,.08);border-radius:0 10px 10px 0;line-height:1.45}
.spbar{position:fixed;left:50%;bottom:calc(10px + env(safe-area-inset-bottom));transform:translateX(-50%);z-index:59;display:flex;gap:4px;padding:4px;border-radius:999px;background:rgba(24,20,18,.92);border:1px solid var(--line);backdrop-filter:blur(6px)}
.spbar button{min-height:0;padding:7px 12px;border:0;border-radius:999px;background:none;color:var(--mute);font-size:13px;font-weight:600;white-space:nowrap}.spbar button.on{background:var(--red);color:#fff}
body{padding-bottom:64px}`;
  document.head.appendChild(css);

  const left = document.createElement('section');
  left.className = 'sp l'; left.setAttribute('aria-label', 'Coming soon');
  left.innerHTML = `<span class="prem">Premium</span><div class="soon"><div><b>Coming soon</b><p class="lead">Something new for TrackKick Premium is on the way.</p></div></div>`;

  const right = document.createElement('section');
  right.className = 'sp r'; right.setAttribute('aria-label', 'Event calculator');
  document.body.append(left, right);

  const bar = document.createElement('nav');
  bar.className = 'spbar'; bar.setAttribute('aria-label', 'Pages');
  bar.innerHTML = '<button type="button" data-sp="-1">Coming soon</button><button type="button" data-sp="0" class="on">Plan</button><button type="button" data-sp="1">Event calculator</button>';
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
      if (wrong) out = `<span class="est na bad">Check this time: ${d / wrong.t > 10.6 ? 'faster than a world record' : 'very slow'}. It isn't used.</span>`;
      else if (!has) {
        if (!n) out = '<span class="est na">Add a time to see an estimate</span>';
        else { const p = predict(known, d); out = p ? `<span class="est">≈ ${fmtT(p.t)}<small>${p.between ? 'estimate' : 'rough'}</small></span>` : '<span class="est na">Impossible to determine: too far from your events</span>'; }
      }
      return { e, has, out };
    });
    right.innerHTML = `<span class="prem">Premium</span><h2>Event calculator</h2>
<p class="lead">Put in times you have run. TrackKick estimates what they mean for your other events.</p>
<p class="ctip">The more events you put in, the more accurate the results will be.</p>
<div class="calc">
${rows.map(r => `<div class="crow${r.has ? ' mine' : ''}"><div class="ct"><label for="cx${r.e}_s">${lbl(r.e)}</label>${r.has ? '<span class="yt">Your time</span>' : r.out}</div>${tmPick(`data-cx="${r.e}"`, mine[r.e] || '', spec(r.e), 'cx' + r.e, r.e)}</div>`).join('')}
<p class="lead" style="font-size:13px">Estimates use common coaching conversions (for example 800 m ≈ (400 m + 5 s) × 2) and Riegel's formula for longer races, adjusted to your own results. Training, pacing and conditions all change real race times.</p></div>`;
  }
  right.addEventListener('change', e => {
    const h = e.target.closest('input[data-cx]'); if (!h) return;
    mine[h.dataset.cx] = h.value; if (!h.value) delete mine[h.dataset.cx];
    const y = right.scrollTop; drawCalc(); right.scrollTop = y;
  });

  function go(n) {
    n = Math.max(-1, Math.min(1, n)); if (n === cur) return; cur = n;
    left.classList.toggle('on', n === -1); right.classList.toggle('on', n === 1);
    if (n === 1) { mine = null; drawCalc(); right.scrollTop = 0; }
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

  window.TK.pages = { go, predict: (times, d) => predict(EV.filter(([e]) => times[e]).map(([e, dd, r]) => ({ e, d: dd, r, t: parseT(times[e]) })), d) };
})();
