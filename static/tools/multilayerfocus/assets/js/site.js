/* MultiLayerFocus dissemination page — interactive figures (all fields computed with mlf-engine.js). */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const DPR = Math.min(window.devicePixelRatio || 1, 2);
  const REDUCED = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const SQ = Math.SQRT1_2;
  const PUPILS = {
    x: { kind: 'uniform', px: [1, 0], py: [0, 0] },
    c: { kind: 'uniform', px: [SQ, 0], py: [0, SQ] },
    r: { kind: 'spiral', delta: 0 },
    a: { kind: 'spiral', delta: 90 },
  };
  const FONT = (px, weight) => `${weight || 400} ${px * DPR}px "IBM Plex Sans", "Segoe UI", system-ui, sans-serif`;
  const tok = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const redraws = [];                                   // figure re-renders, run again on resize and theme change
  /** colour of a polarization glyph: blue when it lies in the focal plane (t = 0), orange when along z (t = 1) */
  const tiltColor = (t, light) => `hsl(${(200 - 172 * Math.min(1, t)).toFixed(0)}, 85%, ${light}%)`;
  function rgb(c) {
    c = c.replace('#', ''); if (c.length === 3) c = c.split('').map(x => x + x).join('');
    return [0, 2, 4].map(i => parseInt(c.substr(i, 2), 16) || 0);
  }
  function onTheme(fn) {
    if (window.matchMedia) { const q = window.matchMedia('(prefers-color-scheme: dark)'); if (q.addEventListener) q.addEventListener('change', fn); }
    new MutationObserver(fn).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  }

  // ---------------------------------------------------------------- canvas helpers
  function fit(canvas) {
    const w = Math.max(10, Math.round(canvas.clientWidth * DPR)), h = Math.max(10, Math.round(canvas.clientHeight * DPR));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const ctx = canvas.getContext('2d'); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; return ctx;
  }
  const offscreen = new WeakMap();
  /** draw a scalar field (row-major, row 0 = bottom) with a colour map */
  function heat(canvas, data, nx, ny, o) {
    o = o || {};
    const ctx = fit(canvas), W = canvas.width, H = canvas.height;
    let off = offscreen.get(canvas);
    if (!off || off.width !== nx || off.height !== ny) { off = document.createElement('canvas'); off.width = nx; off.height = ny; offscreen.set(canvas, off); }
    const octx = off.getContext('2d'), img = octx.createImageData(nx, ny), px = img.data;
    const lut = CMAPS[o.cmap || 'inferno'], gray = o.grayMask;
    let lo = o.vmin, hi = o.vmax;
    if (lo === undefined || hi === undefined) { lo = Infinity; hi = -Infinity; for (let i = 0; i < data.length; i++) { const v = data[i]; if (v < lo) lo = v; if (v > hi) hi = v; } }
    const span = hi - lo || 1, g = o.gamma || 1;
    for (let iy = 0; iy < ny; iy++) {
      const row = ny - 1 - iy;
      for (let ix = 0; ix < nx; ix++) {
        const i = iy * nx + ix;
        let t = (data[i] - lo) / span; t = t < 0 ? 0 : t > 1 ? 1 : t; if (g !== 1) t = Math.pow(t, g);
        const k = Math.round(t * 255) * 3, p = (row * nx + ix) * 4;
        if (gray && gray[i]) { const gv = Math.round(255 * Math.pow(t, 0.8) * 0.55); px[p] = gv; px[p + 1] = gv + 4; px[p + 2] = gv + 10; }
        else { px[p] = lut[k]; px[p + 1] = lut[k + 1]; px[p + 2] = lut[k + 2]; }
        px[p + 3] = 255;
      }
    }
    octx.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, W, H); ctx.drawImage(off, 0, 0, W, H);
    return ctx;
  }
  /** map data coordinates to canvas pixels */
  function mapper(canvas, x0, x1, y0, y1) {
    const W = canvas.width, H = canvas.height;
    return { X: (x) => (x - x0) / (x1 - x0) * W, Y: (y) => H - (y - y0) / (y1 - y0) * H, W, H, sx: W / (x1 - x0), sy: H / (y1 - y0) };
  }
  function scaleBar(ctx, m, um, label) {
    const len = um * m.sx, x = 14 * DPR, y = m.H - 14 * DPR;
    ctx.save(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 3 * DPR; ctx.globalAlpha = .9;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + len, y); ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.font = FONT(11); ctx.fillText(label || `${um} µm`, x, y - 7 * DPR); ctx.restore();
  }
  function hline(ctx, m, y, label, right, below) {
    const Y = m.Y(y); if (Y < -2 || Y > m.H + 2) return;
    ctx.save(); ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.setLineDash([6 * DPR, 5 * DPR]); ctx.lineWidth = 1.2 * DPR;
    ctx.beginPath(); ctx.moveTo(0, Y); ctx.lineTo(m.W, Y); ctx.stroke(); ctx.setLineDash([]);
    if (label) { ctx.fillStyle = 'rgba(255,255,255,.88)'; ctx.font = FONT(11); ctx.textAlign = right ? 'right' : 'left';
      ctx.fillText(label, right ? m.W - 8 * DPR : 8 * DPR, below ? Y + 15 * DPR : Y - 6 * DPR); }
    ctx.restore();
  }
  /** keep a canvas at the physical aspect ratio w:h while never exceeding 64% of the viewport height */
  function aspect(canvas, w, h, cap) { canvas.style.aspectRatio = `${w} / ${h}`; canvas.style.maxWidth = `min(calc(64vh * ${(w / h).toFixed(4)}), ${cap || '100%'})`; }
  function intensity(E, n) { const I = new Float32Array(n); for (let i = 0; i < n; i++) { const o = 6 * i; I[i] = E[o] * E[o] + E[o + 1] * E[o + 1] + E[o + 2] * E[o + 2] + E[o + 3] * E[o + 3] + E[o + 4] * E[o + 4] + E[o + 5] * E[o + 5]; } return I; }
  function comp(E, n, c) { const I = new Float32Array(n); for (let i = 0; i < n; i++) { const o = 6 * i + 2 * c; I[i] = E[o] * E[o] + E[o + 1] * E[o + 1]; } return I; }
  const maxOf = (a) => { let m = 0; for (let i = 0; i < a.length; i++) if (a[i] > m) m = a[i]; return m; };
  /** run fn when the element is near the viewport (once) */
  function whenVisible(el, fn, fallbackMs) {
    let done = false; const go = () => { if (done) return; done = true; try { fn(); } catch (e) { console.error(e); } };
    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver((es) => { if (es.some(e => e.isIntersecting)) { io.disconnect(); go(); } }, { rootMargin: '400px' });
      io.observe(el);
    } else go();
    if (fallbackMs) setTimeout(go, fallbackMs);   // pre-compute in idle time even before the section is reached
  }
  /** coalesce rapid slider input into one computation */
  function scheduler(fn) {
    let pending = false, args = null;
    return function (...a) { args = a; if (pending) return; pending = true; setTimeout(() => { pending = false; try { fn(...args); } catch (e) { console.error(e); } }, 12); };
  }
  function seg(id, cb) {
    const el = $(id); el.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
      el.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); cb(b.dataset);
    }));
  }
  function gaussInt(f, a, b, n) { const g = MLF.gaussLegendre(n || 96); let s = 0; for (let i = 0; i < g.x.length; i++) { const t = 0.5 * (b - a) * (g.x[i] + 1) + a; s += g.w[i] * f(t); } return 0.5 * (b - a) * s; }
  /** polarization ellipse of a complex vector: major (A) and minor (B) semi-axes, from psi = E.E */
  function ellipse(Ec) {
    let pr = 0, pi = 0; for (const [a, b] of Ec) { pr += a * a - b * b; pi += 2 * a * b; }
    const g = -0.5 * Math.atan2(pi, pr), cg = Math.cos(g), sg = Math.sin(g);
    return { A: Ec.map(([a, b]) => a * cg - b * sg), B: Ec.map(([a, b]) => a * sg + b * cg) };
  }
  const key = (color, html) => `<span class="k"><i style="background:var(${color})"></i>${html}</span>`;
  function cbars() {
    document.querySelectorAll('.cbar i[data-cmap]').forEach(el => {
      const lut = CMAPS[el.dataset.cmap], st = [];
      for (let k = 0; k <= 10; k++) { const j = Math.round(k * 25.5) * 3; st.push(`rgb(${lut[j]},${lut[j + 1]},${lut[j + 2]}) ${k * 10}%`); }
      el.style.background = `linear-gradient(to right, ${st.join(',')})`;
    });
  }

  // ================================================================ BANNER: live wave field Re Ex(x, z, t)
  function hero() {
    const canvas = $('hero-canvas'), btn = $('hero-pause');
    let E = null, NX = 0, NZ = 0, peak = 1, playing = !REDUCED, raf = 0, onScreen = true, lut = null, img = null;
    const t0 = performance.now(), off = document.createElement('canvas');
    const S = MLF.Solver({ na: 0.9, wl: 0.532, layers: [{ n: 1 }], nTheta: 72, pupil: PUPILS.x });
    // diverging map whose zero is the page background, so the banner melts into the page in both themes
    function buildLut() {
      const st = ['--wave-n2', '--wave-n1', '--bg', '--wave-p1', '--wave-p2'].map(n => rgb(tok(n) || '#888'));
      lut = new Uint8Array(768);
      for (let k = 0; k < 256; k++) { const u = k / 255 * 4, i = Math.min(3, Math.floor(u)), f = u - i;
        for (let c = 0; c < 3; c++) lut[3 * k + c] = Math.round(st[i][c] * (1 - f) + st[i + 1][c] * f); }
    }
    function compute() {
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (w < 10 || h < 10) return false;
      const asp = w / h, zHalf = Math.min(8.5, Math.max(4.6, 2.1 * asp)), xHalf = zHalf / asp;
      NZ = Math.min(480, Math.round(w / 2.4)); NX = Math.max(48, Math.round(NZ / asp));
      E = S.sectionXZ(xHalf, NX, -zHalf, zHalf, NZ);
      peak = 0; for (let i = 0; i < NX * NZ; i++) { const a = Math.hypot(E[6 * i], E[6 * i + 1]); if (a > peak) peak = a; }
      return true;
    }
    function frame(now) {
      if (!E) return;
      const ctx = fit(canvas), W = canvas.width, H = canvas.height;
      if (off.width !== NZ || off.height !== NX || !img) { off.width = NZ; off.height = NX; img = off.getContext('2d').createImageData(NZ, NX); }
      const wt = ((now - t0) / 1000) * 2 * Math.PI / 2.4, c = Math.cos(wt), s = Math.sin(wt), px = img.data;
      for (let r = 0; r < NZ; r++) for (let q = 0; q < NX; q++) {
        const o = 6 * (r * NX + q); let v = (E[o] * c + E[o + 1] * s) / peak;
        v = Math.sign(v) * Math.pow(Math.abs(v), 0.5);
        const k = Math.round((v * 0.5 + 0.5) * 255) * 3, p = ((NX - 1 - q) * NZ + r) * 4;
        px[p] = lut[k]; px[p + 1] = lut[k + 1]; px[p + 2] = lut[k + 2]; px[p + 3] = 255;
      }
      off.getContext('2d').putImageData(img, 0, 0);
      ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'; ctx.drawImage(off, 0, 0, W, H);
      if (playing && onScreen) raf = requestAnimationFrame(frame);
    }
    function start() { cancelAnimationFrame(raf); if (playing && onScreen) raf = requestAnimationFrame(frame); frame(playing ? performance.now() : t0 + 500); }
    btn.addEventListener('click', () => { playing = !playing; btn.textContent = playing ? '❚❚' : '▶'; btn.setAttribute('aria-label', playing ? 'Pause animation' : 'Play animation'); start(); });
    if (!playing) { btn.textContent = '▶'; btn.setAttribute('aria-label', 'Play animation'); }
    buildLut();
    setTimeout(() => { if (compute()) start(); }, 30);
    let rt = 0; window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { if (compute()) start(); }, 250); });
    document.addEventListener('visibilitychange', () => { if (document.hidden) cancelAnimationFrame(raf); else start(); });
    if ('IntersectionObserver' in window) new IntersectionObserver((es) => { onScreen = es[0].isIntersecting; if (onScreen) start(); else cancelAnimationFrame(raf); }).observe(canvas);
    onTheme(() => { buildLut(); start(); });
  }

  // ================================================================ Figure 1: vector focusing
  function vector() {
    let na = 0.9, n = 1;
    const run = scheduler(() => {
      const S = MLF.Solver({ na, wl: 0.532, layers: [{ n }], nTheta: 60, pupil: PUPILS.x });
      const nx = 121, half = 1.0, E = S.planeXY(0, half, nx), N = nx * nx;
      const I = [comp(E, N, 0), comp(E, N, 1), comp(E, N, 2)], tot = intensity(E, N), tmax = maxOf(tot);
      ['v-ex', 'v-ey', 'v-ez'].forEach((id, c) => { const ctx = heat($(id), I[c], nx, nx, { cmap: 'inferno', vmin: 0, vmax: maxOf(I[c]) || 1 }); if (c === 0) scaleBar(ctx, mapper($(id), -half, half, -half, half), 0.5, '0.5 µm'); });
      heat($('v-tot'), tot, nx, nx, { cmap: 'inferno', vmin: 0, vmax: tmax });
      $('v-ey-s').textContent = `(${(100 * maxOf(I[1]) / tmax).toFixed(1)} %)`;
      $('v-ez-s').textContent = `(${(100 * maxOf(I[2]) / tmax).toFixed(1)} %)`;
      // exact energy shares (Parseval) for a uniformly filled x-polarized pupil
      const tm = Math.asin(na / n);
      const fx = gaussInt(t => (3 * Math.cos(t) ** 2 + 2 * Math.cos(t) + 3) / 4 * Math.sin(t), 0, tm);
      const fy = gaussInt(t => (1 - Math.cos(t)) ** 2 / 4 * Math.sin(t), 0, tm);
      const fz = gaussInt(t => Math.sin(t) ** 3, 0, tm), ft = fx + fy + fz;
      const bar = $('v-bar').children;
      bar[0].style.width = `${100 * fx / ft}%`; bar[1].style.width = `${100 * fy / ft}%`; bar[2].style.width = `${100 * fz / ft}%`;
      $('v-bar-txt').innerHTML = key('--cyan', `E<sub>x</sub> ${(100 * fx / ft).toFixed(1)} %`) + key('--lav', `E<sub>y</sub> ${(100 * fy / ft).toFixed(1)} %`) +
        key('--amber', `E<sub>z</sub> ${(100 * fz / ft).toFixed(1)} %`) + `<span class="k">θ<sub>max</sub> = ${(tm * 180 / Math.PI).toFixed(1)}°</span>`;
      tilt(tm);
    });
    /** ray fan, drawn as in an inverted microscope (light travels up): collimated x-polarized rays, bent by the lens
        towards the focus, each carrying its electric field as a double arrow perpendicular to the ray */
    function tilt(tm) {
      const svg = $('tilt-svg'), fx = 180, fy = 50, R = 150, yBot = 236, yArr = 218;
      const per = Math.max(1, Math.min(3, Math.round(R * Math.sin(tm) / 24)));
      const hl = Math.max(4, Math.min(12, 0.4 * 0.65 * R * Math.sin(tm) / per));
      const col = (t) => tiltColor(t, 47), f1 = (v) => v.toFixed(1);
      function dbl(cx, cy, ux, uy, h, color, w) {         // double-headed arrow centred on (cx, cy) along (ux, uy)
        const nx = -uy, ny = ux, hd = Math.min(5.5, 0.55 * h), hw = 0.62 * hd;
        const tip = (sg) => { const tx = cx + sg * h * ux, ty = cy + sg * h * uy, bx = tx - sg * hd * ux, by = ty - sg * hd * uy;
          return `<path d="M${f1(tx)} ${f1(ty)} L${f1(bx + hw * nx)} ${f1(by + hw * ny)} L${f1(bx - hw * nx)} ${f1(by - hw * ny)} Z" fill="${color}"/>`; };
        return `<line x1="${f1(cx - (h - hd) * ux)}" y1="${f1(cy - (h - hd) * uy)}" x2="${f1(cx + (h - hd) * ux)}" y2="${f1(cy + (h - hd) * uy)}" stroke="${color}" stroke-width="${w}"/>${tip(1)}${tip(-1)}`;
      }
      const halo = 'paint-order: stroke; stroke: var(--bg); stroke-width: 4px';
      const am = Math.min(tm + 0.1, 1.45), lx = fx - R * Math.sin(am), rx = fx + R * Math.sin(am), ly = fy + R * Math.cos(am);
      let s = `<line x1="${fx}" y1="${yBot + 6}" x2="${fx}" y2="${fy - 22}" style="stroke: var(--faint)" stroke-width="1" stroke-dasharray="3 4"/>`;
      s += `<path d="M${fx} ${fy - 27} l-3.5 7 h7 z" style="fill: var(--faint)"/><text x="${fx + 7}" y="${fy - 16}" font-size="11" font-style="italic" style="fill: var(--muted)">z</text>`;
      let rays = '', arrows = '';
      for (let k = -per; k <= per; k++) {
        const a = tm * k / per, xs = fx + R * Math.sin(a), ys = fy + R * Math.cos(a);
        rays += `<line x1="${f1(xs)}" y1="${yBot}" x2="${f1(xs)}" y2="${f1(ys)}" style="stroke: var(--faint)" stroke-width="1.1"/>`;
        rays += `<line x1="${f1(xs)}" y1="${f1(ys)}" x2="${fx}" y2="${fy}" style="stroke: var(--accent)" stroke-opacity=".5" stroke-width="1.3"/>`;
        arrows += dbl(xs, yArr, 1, 0, hl, col(0), 2.2);
        // field after the lens: (Ex, Ez) = (cos a, sin a), z pointing up on the page
        const px = xs + 0.35 * (fx - xs), py = ys + 0.35 * (fy - ys), ux = Math.cos(a), uy = -Math.sin(a);
        arrows += dbl(px, py, ux, uy, hl, col(Math.abs(Math.sin(a))), 2.2);
        if (Math.abs(k) === per && k !== 0 && tm > 0.3) {     // split the marginal fields into x and z parts
          const sg = k > 0 ? 1 : -1, Ax = px - hl * ux, Ay = py - hl * uy, Bx = px + hl * ux, By = py + hl * uy;
          const vx = sg > 0 ? Bx : Ax;                          // the z leg sits on the outer side
          arrows += `<path d="M${f1(Ax)} ${f1(Ay)} L${f1(vx)} ${f1(sg > 0 ? Ay : By)} L${f1(Bx)} ${f1(By)}" fill="none" stroke-width="1.3" stroke-dasharray="3 2.5" style="stroke: var(--muted)"/>`;
          arrows += `<text x="${f1(vx + sg * 5)}" y="${f1((Ay + By) / 2 + 4)}" font-size="12" text-anchor="${sg > 0 ? 'start' : 'end'}" fill="${col(1)}" style="${halo}">${sg > 0 ? '+' : '−'}E<tspan font-size="9" dy="3">z</tspan></text>`;
        }
      }
      s += rays;
      s += `<path d="M${f1(lx)} ${f1(ly)} A ${R} ${R} 0 0 0 ${f1(rx)} ${f1(ly)}" fill="none" style="stroke: var(--heading)" stroke-width="5" stroke-linecap="round" stroke-opacity=".85"/>`;
      s += `<text x="${f1(rx + 7)}" y="${f1(ly + 4)}" font-size="12" style="fill: var(--muted)">lens</text>`;
      // aperture angle
      const ra = 44, ax = fx + ra * Math.sin(tm), ay = fy + ra * Math.cos(tm);
      s += `<path d="M${fx} ${fy + ra} A ${ra} ${ra} 0 0 0 ${f1(ax)} ${f1(ay)}" fill="none" style="stroke: var(--text)" stroke-width="1.2"/>`;
      const wide = tm > 0.45, la = wide ? tm / 2 : tm, lr = wide ? 58 : 50;
      s += `<text x="${f1(fx + lr * Math.sin(la) + (wide ? 0 : 6))}" y="${f1(fy + lr * Math.cos(la) + 4)}" font-size="12" text-anchor="${wide ? 'middle' : 'start'}" style="fill: var(--text); ${halo}">θ<tspan font-size="9" dy="3">max</tspan></text>`;
      s += arrows;
      s += `<circle cx="${fx}" cy="${fy}" r="4" style="fill: var(--amber)"/>`;
      s += `<text x="${fx}" y="254" font-size="12" text-anchor="middle" style="fill: var(--muted)">collimated beam, polarized along x</text>`;
      if (tm > 0.3) s += `<text x="${fx}" y="14" font-size="11.5" text-anchor="middle" style="fill: var(--muted)">the z parts cancel on the axis and add up beside it</text>`;
      svg.innerHTML = s;
    }
    $('na').addEventListener('input', (e) => { na = +e.target.value; $('na-val').textContent = na.toFixed(2); run(); });
    document.querySelectorAll('#fig1 .seg button').forEach(b => b.addEventListener('click', () => {
      document.querySelectorAll('#fig1 .seg button').forEach(x => x.classList.toggle('on', x === b));
      n = +b.dataset.n; const r = $('na'); r.max = n > 1.1 ? '1.45' : '0.95'; if (+r.value > +r.max) r.value = r.max; na = +r.value; $('na-val').textContent = na.toFixed(2); run();
    }));
    run(); redraws.push(run);
  }

  // ================================================================ Figure 2: polarization, projected and 3D ellipses
  function polarisation() {
    let p = 'x', l = 0, floor = null, raf = 0, last = performance.now(), drag = null, resumeAt = 0, hint = true;
    let az = 0.62, el = 0.82;
    const half = 0.55, nx = 109, G = 9, g0 = 6, gs = 12, dxy = 2 * half / (nx - 1);   // glyphs sit on pixels g0 + gs·k
    const pts = [], t0 = performance.now();
    const run = scheduler(() => {
      const pupil = Object.assign({}, PUPILS[p], { l });
      const S = MLF.Solver({ na: 1.3, wl: 0.532, layers: [{ n: 1.518 }], nTheta: 60, pupil });
      const E = S.planeXY(0, half, nx), N = nx * nx, tot = intensity(E, N), tmax = maxOf(tot);
      const c = $('p-tot'), ctx = heat(c, tot, nx, nx, { cmap: 'inferno', vmin: 0, vmax: tmax });
      floor = offscreen.get(c);
      ctx.fillStyle = 'rgba(0,0,0,.42)'; ctx.fillRect(0, 0, c.width, c.height);       // dim the map so the glyphs read
      const m = mapper(c, -half, half, -half, half);
      pts.length = 0;
      for (let gy = 0; gy < G; gy++) for (let gx = 0; gx < G; gx++) {
        const ix = g0 + gs * gx, iy = g0 + gs * gy, i = iy * nx + ix;
        if (tot[i] < 0.015 * tmax) continue;
        const o = 6 * i, Ec = [[E[o], E[o + 1]], [E[o + 2], E[o + 3]], [E[o + 4], E[o + 5]]], { A, B } = ellipse(Ec);
        const n2 = A[0] ** 2 + A[1] ** 2 + A[2] ** 2 + B[0] ** 2 + B[1] ** 2 + B[2] ** 2;
        pts.push({ x: -half + dxy * ix, y: -half + dxy * iy, A, B, Re: Ec.map(v => v[0]), Im: Ec.map(v => v[1]), w: tot[i] / tmax,
          tz: Math.sqrt((A[2] ** 2 + B[2] ** 2) / (n2 || 1)), sparse: gx % 2 === 0 && gy % 2 === 0 });
      }
      const cell = 0.43 * gs * dxy * m.sx;                                             // glyph half-size in pixels
      for (const q of pts) {
        const an = Math.hypot(...q.A), bn = Math.hypot(...q.B); if (!an) continue;
        const X = m.X(q.x), Y = m.Y(q.y), color = tiltColor(q.tz, 64);
        ctx.globalAlpha = 0.5 + 0.5 * Math.min(1, 1.6 * Math.sqrt(q.w));
        if (q.tz > 0.82) {                                                              // field along z: ring with a dot
          for (const [w, st] of [[3.6, 'rgba(0,0,0,.6)'], [1.8, color]]) { ctx.lineWidth = w * DPR; ctx.strokeStyle = st; ctx.beginPath(); ctx.arc(X, Y, 0.5 * cell, 0, 7); ctx.stroke(); }
          ctx.fillStyle = color; ctx.beginPath(); ctx.arc(X, Y, 1.9 * DPR, 0, 7); ctx.fill(); continue;
        }
        const k = cell / an, path = () => { ctx.beginPath(); for (let j = 0; j <= 48; j++) { const t = 2 * Math.PI * j / 48;
          const u = X + k * (q.A[0] * Math.cos(t) + q.B[0] * Math.sin(t)), v = Y - k * (q.A[1] * Math.cos(t) + q.B[1] * Math.sin(t)); j ? ctx.lineTo(u, v) : ctx.moveTo(u, v); } };
        ctx.lineJoin = 'round'; ctx.lineCap = 'round';
        path(); ctx.lineWidth = 3.8 * DPR; ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.stroke();
        path(); ctx.lineWidth = 1.9 * DPR; ctx.strokeStyle = color; ctx.stroke();
        const S2 = q.A[0] ** 2 + q.A[1] ** 2 + q.B[0] ** 2 + q.B[1] ** 2, P2 = Math.abs(q.A[0] * q.B[1] - q.A[1] * q.B[0]);
        if (bn / an > 0.14 && P2 / (S2 || 1) > 0.12) {                                  // sense of rotation, when the projected ellipse is open
          const hx = X + k * q.A[0], hy = Y - k * q.A[1]; let tx = q.B[0], ty = -q.B[1]; const tn = Math.hypot(tx, ty) || 1; tx /= tn; ty /= tn;
          const L = 5.5 * DPR, Wd = 3.6 * DPR;
          ctx.fillStyle = color; ctx.beginPath(); ctx.moveTo(hx + L * tx, hy + L * ty); ctx.lineTo(hx - Wd * ty, hy + Wd * tx); ctx.lineTo(hx + Wd * ty, hy - Wd * tx); ctx.closePath();
          ctx.lineWidth = 1.2 * DPR; ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.stroke(); ctx.fill();
        }
      }
      ctx.globalAlpha = 1; scaleBar(ctx, m, 0.25, '250 nm');
      const I = [comp(E, N, 0), comp(E, N, 1), comp(E, N, 2)];
      ['p-ex', 'p-ey', 'p-ez'].forEach((id, c) => heat($(id), I[c], nx, nx, { cmap: 'inferno', vmin: 0, vmax: tmax }));
      // exact longitudinal energy share for a uniform pupil (Parseval)
      const tm = Math.asin(1.3 / 1.518), s1 = gaussInt(t => Math.sin(t), 0, tm), s3 = gaussInt(t => Math.sin(t) ** 3, 0, tm);
      const pw = p === 'r' ? 1 : p === 'a' ? 0 : 0.5;
      $('p-ez-share').textContent = `${(100 * pw * s3 / s1).toFixed(1)} %`;
      render3d(performance.now());
    });
    // 3D view: the ellipses standing on the intensity map; drag to turn it
    function render3d(now) {
      const c = $('p-3d'), ctx = fit(c), W = c.width, H = c.height;
      const dt = Math.min(0.1, (now - last) / 1000); last = now;
      if (!drag && !REDUCED && now > resumeAt) az += 0.12 * dt;
      ctx.fillStyle = '#05070d'; ctx.fillRect(0, 0, W, H);
      if (!pts.length || !floor) return;
      const ca = Math.cos(az), sa = Math.sin(az), ce = Math.cos(el), se = Math.sin(el);
      const s = Math.min(W, 1.25 * H) * 0.345 / half, Hc = H * 0.6;
      const proj = (x, y, z) => { const X = x * ca - y * sa, Y = x * sa + y * ca; return [W / 2 + X * s, Hc - (Y * se + z * ce) * s, Y * ce - z * se]; };
      // floor: the intensity image, mapped onto the tilted focal plane by an affine transform
      const n = floor.width, k = 2 * half / n;
      ctx.save(); ctx.imageSmoothingEnabled = true; ctx.globalAlpha = 0.9;
      ctx.setTransform(s * ca * k, -s * se * sa * k, s * sa * k, s * se * ca * k, W / 2 - s * half * (ca + sa), Hc - s * se * half * (ca - sa));
      ctx.drawImage(floor, 0, 0); ctx.restore();
      ctx.strokeStyle = 'rgba(150,170,200,.45)'; ctx.lineWidth = 1 * DPR; ctx.beginPath();
      [[-half, -half], [half, -half], [half, half], [-half, half], [-half, -half]].forEach(([x, y], j) => { const [u, v] = proj(x, y, 0); j ? ctx.lineTo(u, v) : ctx.moveTo(u, v); }); ctx.stroke();
      // axes with arrowheads from the near corner
      ctx.font = FONT(11, 500);
      const o3 = [-half * 0.9, -half * 0.9, 0];
      for (const [d, lab] of [[[0.3, 0, 0], 'x'], [[0, 0.3, 0], 'y'], [[0, 0, 0.42], 'z']]) {
        const [u0, v0] = proj(...o3), [u1, v1] = proj(o3[0] + d[0] * half, o3[1] + d[1] * half, d[2] * half);
        const ang = Math.atan2(v1 - v0, u1 - u0), hd = 6 * DPR;
        ctx.strokeStyle = 'rgba(200,212,232,.85)'; ctx.fillStyle = 'rgba(200,212,232,.95)'; ctx.lineWidth = 1.3 * DPR;
        ctx.beginPath(); ctx.moveTo(u0, v0); ctx.lineTo(u1, v1); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(u1, v1); ctx.lineTo(u1 - hd * Math.cos(ang - 0.4), v1 - hd * Math.sin(ang - 0.4)); ctx.lineTo(u1 - hd * Math.cos(ang + 0.4), v1 - hd * Math.sin(ang + 0.4)); ctx.fill();
        ctx.fillText(lab, u1 + 4 * DPR * Math.cos(ang) + 2 * DPR, v1 + 4 * DPR * Math.sin(ang) + 3 * DPR);
      }
      const wt = REDUCED ? 0.6 : (now - t0) / 1000 * 2 * Math.PI / 1.8, size = 0.46 * 2 * gs * dxy;
      const order = pts.filter(q => q.sparse).map(q => ({ q, d: proj(q.x, q.y, 0)[2] })).sort((a, b) => b.d - a.d);
      for (const { q } of order) {
        const an = Math.hypot(...q.A); if (!an) continue;
        const sc = size * (0.55 + 0.45 * Math.sqrt(q.w)) / an, color = tiltColor(q.tz, 64);
        const path = () => { ctx.beginPath(); for (let j = 0; j <= 48; j++) { const t = 2 * Math.PI * j / 48;
          const [u, v] = proj(q.x + sc * (q.A[0] * Math.cos(t) + q.B[0] * Math.sin(t)), q.y + sc * (q.A[1] * Math.cos(t) + q.B[1] * Math.sin(t)), sc * (q.A[2] * Math.cos(t) + q.B[2] * Math.sin(t)));
          j ? ctx.lineTo(u, v) : ctx.moveTo(u, v); } };
        ctx.lineJoin = 'round';
        path(); ctx.lineWidth = 4 * DPR; ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.stroke();
        path(); ctx.lineWidth = 2 * DPR; ctx.strokeStyle = color; ctx.stroke();
        // instantaneous field vector Re[E exp(-iωt)]
        const ex = q.Re[0] * Math.cos(wt) + q.Im[0] * Math.sin(wt), ey = q.Re[1] * Math.cos(wt) + q.Im[1] * Math.sin(wt), ez = q.Re[2] * Math.cos(wt) + q.Im[2] * Math.sin(wt);
        const [u0, v0] = proj(q.x, q.y, 0), [u1, v1] = proj(q.x + sc * ex, q.y + sc * ey, sc * ez);
        ctx.strokeStyle = 'rgba(255,255,255,.8)'; ctx.lineWidth = 1.2 * DPR; ctx.beginPath(); ctx.moveTo(u0, v0); ctx.lineTo(u1, v1); ctx.stroke();
        ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(u1, v1, 2.6 * DPR, 0, 7); ctx.fill();
      }
      if (hint) { ctx.fillStyle = 'rgba(190,200,220,.8)'; ctx.font = FONT(11); ctx.textAlign = 'right'; ctx.fillText('drag to rotate', W - 10 * DPR, H - 10 * DPR); ctx.textAlign = 'left'; }
    }
    function loop(now) { render3d(now); raf = requestAnimationFrame(loop); }
    const c3 = $('p-3d');
    c3.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, az, el }; hint = false; if (c3.setPointerCapture) c3.setPointerCapture(e.pointerId); });
    c3.addEventListener('pointermove', (e) => { if (!drag) return; az = drag.az + (e.clientX - drag.x) * 0.012; el = Math.min(1.45, Math.max(0.2, drag.el + (e.clientY - drag.y) * 0.01)); if (!raf) render3d(performance.now()); });
    const end = () => { if (drag) { drag = null; resumeAt = performance.now() + 3000; } };
    c3.addEventListener('pointerup', end); c3.addEventListener('pointercancel', end);
    seg('pol-seg', (d) => { p = d.p; run(); });
    $('lch').addEventListener('input', (e) => { l = +e.target.value; $('l-val').textContent = (l > 0 ? '+' : '') + l; run(); });
    run(); redraws.push(run);
    new IntersectionObserver((es) => { cancelAnimationFrame(raf); raf = 0; if (es[0].isIntersecting) raf = requestAnimationFrame(loop); }).observe(c3);
  }

  // ================================================================ Figure 3: interfaces
  function interfaces() {
    let D = 10, n2 = 1.333;
    const n1 = 1.518, na = 1.3;
    const names = { 1.333: 'water', 1.45: 'silica', 1.518: 'matched' };
    const onAxis = (S, za, zb, nz) => { const a = S.sectionXZ(0, 1, za, zb, nz), I = new Float32Array(nz);
      for (let r = 0; r < nz; r++) { const o = 6 * r; I[r] = a[o] ** 2 + a[o + 1] ** 2 + a[o + 2] ** 2 + a[o + 3] ** 2 + a[o + 4] ** 2 + a[o + 5] ** 2; } return I; };
    let last = null;
    const run = scheduler(() => {
      const layers = n2 === n1 ? [{ n: n1 }] : [{ n: n1 }, { n: n2 }];
      const nTheta = Math.min(320, Math.round(64 + 6.5 * D * Math.abs(n1 - n2) / 0.185));
      const S = MLF.Solver({ na, wl: 0.532, layers, zOut: -D, nTheta, pupil: PUPILS.x });
      const Sm = MLF.Solver({ na, wl: 0.532, layers: [{ n: n1 }], nTheta: Math.min(320, Math.round(64 + 7 * D)), pupil: PUPILS.x });
      // on-axis profiles: through the interface and in matched oil, normalized to the matched peak
      const za = -D - 1, zb = Math.max(1.5, 0.15 * D), nzs = 480, Ia = onAxis(S, za, zb, nzs), Im = onAxis(Sm, za, zb, nzs);
      const ref = onAxis(Sm, 0, 0, 1)[0];
      let ip = 0, Ip = 0; for (let r = 0; r < nzs; r++) if (Ia[r] > Ip) { Ip = Ia[r]; ip = r; }
      const zp = za + (zb - za) * ip / (nzs - 1);
      let lo = ip, hi = ip; while (lo > 0 && Ia[lo] > Ip / 2) lo--; while (hi < nzs - 1 && Ia[hi] > Ip / 2) hi++;
      const fwz = (hi - lo) * (zb - za) / (nzs - 1);
      const Lz = Math.max(3.2, 1.5 * fwz + 2.2), xh = 1.2 + 0.025 * D, z0 = zp - Lz / 2, z1 = zp + Lz / 2;
      const nx = 120, nz = Math.max(50, Math.round(120 * Lz / (2 * xh))), E = S.sectionXZ(xh, nx, z0, z1, nz), I = intensity(E, nx * nz);
      aspect($('if-xz'), 2 * xh, Lz);
      const c = $('if-xz'), ctx = heat(c, I, nx, nz, { cmap: 'inferno', vmin: 0, vmax: maxOf(I) });
      const m = mapper(c, -xh, xh, z0, z1);
      if (n2 !== n1) hline(ctx, m, -D, `oil | ${names[n2]}`, true);
      ctx.save(); ctx.strokeStyle = '#7fd3ff'; ctx.lineWidth = 2 * DPR; const X0 = m.X(0), Y0 = m.Y(0), r = 6 * DPR;
      if (Y0 > 0 && Y0 < m.H) { ctx.beginPath(); ctx.moveTo(X0 - r, Y0 - r); ctx.lineTo(X0 + r, Y0 + r); ctx.moveTo(X0 + r, Y0 - r); ctx.lineTo(X0 - r, Y0 + r); ctx.stroke(); }
      ctx.beginPath(); ctx.arc(m.X(0) + 18 * DPR, m.Y(zp), 3.5 * DPR, 0, 7); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(m.X(0) + 13 * DPR, m.Y(zp)); ctx.lineTo(m.X(0) + 6 * DPR, m.Y(zp)); ctx.stroke(); ctx.restore();
      if (-D < z0) { ctx.save(); ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.font = FONT(11); ctx.textAlign = 'right';
        ctx.fillText(`↓ interface ${(z0 + D).toFixed(1)} µm below`, m.W - 8 * DPR, m.H - 10 * DPR); ctx.restore(); }
      scaleBar(ctx, m, 1, '1 µm');
      last = { za, zb, Ia, Im, ref, zp, Ip }; plot();
      $('if-read').innerHTML = `<div><dt>maximum below the interface</dt><dd>${(zp + D).toFixed(2)} µm</dd></div>` +
        `<div><dt>focal shift</dt><dd>${zp >= 0 ? '+' : ''}${zp.toFixed(2)} µm</dd></div>` +
        `<div><dt>axial FWHM</dt><dd>${(1000 * fwz).toFixed(0)} nm</dd></div>` +
        `<div><dt>peak intensity</dt><dd>${(100 * Ip / ref).toFixed(0)} % of matched</dd></div>`;
    });
    function plot() {
      if (!last) return;
      const { za, zb, Ia, Im, ref, zp, Ip } = last, nz = Ia.length;
      const c = $('if-ax'), ctx = fit(c), W = c.width, H = c.height, L = 34 * DPR, R = 12 * DPR, T = 26 * DPR, B = 30 * DPR;
      const ymax = Math.max(1, Ip / ref) * 1.06, X = (z) => L + (W - L - R) * (z - za) / (zb - za), Y = (v) => H - B - (H - T - B) * v / ymax;
      const zAt = (r) => za + (zb - za) * r / (nz - 1);
      ctx.clearRect(0, 0, W, H); ctx.font = FONT(10.5); ctx.lineWidth = 1 * DPR;
      if (n2 !== n1 && -D > za) {                       // shade the two media and mark the interface
        ctx.fillStyle = tok('--code-bg'); ctx.fillRect(X(za), T, X(-D) - X(za), H - T - B);
        const yl = H - B - 7 * DPR; ctx.fillStyle = tok('--faint'); ctx.textAlign = 'right'; if (X(-D) - X(za) > 26 * DPR) ctx.fillText('oil', X(-D) - 5 * DPR, yl);
        ctx.textAlign = 'left'; ctx.fillText(names[n2], X(-D) + 5 * DPR, yl);
        ctx.strokeStyle = tok('--muted'); ctx.setLineDash([4 * DPR, 3 * DPR]); ctx.beginPath(); ctx.moveTo(X(-D), T); ctx.lineTo(X(-D), H - B); ctx.stroke(); ctx.setLineDash([]);
      }
      ctx.strokeStyle = tok('--line'); ctx.fillStyle = tok('--muted'); ctx.textAlign = 'right';
      for (const v of [0, 0.5, 1]) { ctx.beginPath(); ctx.moveTo(L, Y(v)); ctx.lineTo(W - R, Y(v)); ctx.stroke(); ctx.fillText(v === 0.5 ? '0.5' : String(v), L - 6 * DPR, Y(v) + 4 * DPR); }
      const span = zb - za, step = span > 30 ? 10 : span > 12 ? 5 : span > 5 ? 2 : 1;
      ctx.textAlign = 'center';
      for (let z = Math.ceil(za / step) * step; z <= zb + 1e-9; z += step) ctx.fillText(z === 0 ? '0' : (z < 0 ? '−' : '') + Math.abs(z), X(z), H - B + 15 * DPR);
      ctx.textAlign = 'right'; ctx.fillText('z (µm)', W - R, H - 3 * DPR);
      ctx.textAlign = 'left'; ctx.fillText('intensity on the axis', L, 11 * DPR);
      const curve = (I, color, dash, w) => { ctx.strokeStyle = color; ctx.lineWidth = w * DPR; ctx.setLineDash(dash.map(d => d * DPR)); ctx.beginPath();
        for (let r = 0; r < nz; r++) { const u = X(zAt(r)), v = Y(I[r] / ref); r ? ctx.lineTo(u, v) : ctx.moveTo(u, v); } ctx.stroke(); ctx.setLineDash([]); };
      curve(Im, tok('--faint'), [5, 4], 1.5);
      curve(Ia, tok('--accent'), [], 2.2);
      ctx.fillStyle = tok('--accent'); ctx.beginPath(); ctx.arc(X(zp), Y(Ip / ref), 3.8 * DPR, 0, 7); ctx.fill();
      // legend
      const lx = W - R - 150 * DPR, ly = 11 * DPR; ctx.font = FONT(10.5); ctx.textAlign = 'left';
      if (lx > L + 120 * DPR) {
        ctx.strokeStyle = tok('--accent'); ctx.lineWidth = 2.2 * DPR; ctx.beginPath(); ctx.moveTo(lx, ly - 3.5 * DPR); ctx.lineTo(lx + 16 * DPR, ly - 3.5 * DPR); ctx.stroke();
        ctx.fillStyle = tok('--muted'); ctx.fillText(n2 === n1 ? 'matched oil' : `into ${names[n2]}`, lx + 21 * DPR, ly);
        ctx.strokeStyle = tok('--faint'); ctx.lineWidth = 1.5 * DPR; ctx.setLineDash([5 * DPR, 4 * DPR]); ctx.beginPath(); ctx.moveTo(lx + 82 * DPR, ly - 3.5 * DPR); ctx.lineTo(lx + 98 * DPR, ly - 3.5 * DPR); ctx.stroke(); ctx.setLineDash([]);
        ctx.fillText('matched', lx + 103 * DPR, ly);
      }
    }
    $('depth').addEventListener('input', (e) => { D = +e.target.value; $('d-val').textContent = `${D.toFixed(1)} µm`; run(); });
    seg('med-seg', (d) => { n2 = +d.n; run(); });
    onTheme(plot);
    run(); redraws.push(run);
  }

  // ================================================================ Figure 4: silver film
  function films() {
    let d = 20, log = false;
    const ag = [0.06, 3.6];
    const stackFor = (dn) => dn > 0 ? [{ n: 1.518 }, { n: ag, d: dn / 1000 }, { n: 1 }] : [{ n: 1.518 }, { n: 1 }];
    const run = scheduler(() => {
      const S = MLF.Solver({ na: 1.3, wl: 0.532, layers: stackFor(d), zOut: d / 1000, nTheta: 110, pupil: PUPILS.c });
      const xh = 1.0, z0 = -0.9, z1 = 0.55, nx = 140, nz = 102, E = S.sectionXZ(xh, nx, z0, z1, nz);
      aspect($('ag-xz'), 2 * xh, z1 - z0);
      let I = intensity(E, nx * nz); const mx = maxOf(I);
      if (log) { const J = new Float32Array(I.length); for (let i = 0; i < I.length; i++) J[i] = Math.log10(Math.max(I[i] / mx, 1e-4)); I = J; }
      const c = $('ag-xz'), ctx = heat(c, I, nx, nz, log ? { cmap: 'inferno', vmin: -4, vmax: 0 } : { cmap: 'inferno', vmin: 0, vmax: mx });
      const m = mapper(c, -xh, xh, z0, z1);
      hline(ctx, m, 0, d > 0 ? 'glass | silver' : 'glass | air', false, true); if (d > 0) hline(ctx, m, d / 1000, 'silver | air', true);
      ctx.save(); ctx.fillStyle = 'rgba(255,255,255,.8)'; ctx.font = FONT(11);
      ctx.fillText('air', 10 * DPR, m.Y(0.45)); ctx.textAlign = 'right'; ctx.fillText('glass', m.W - 10 * DPR, m.H - 12 * DPR); ctx.restore();
      scaleBar(ctx, m, 0.5, '0.5 µm');
      const b = S.budget(360), A = b.A.reduce((s, v) => s + v, 0);
      const bar = $('ag-budget').children; bar[0].style.width = `${100 * b.R}%`; bar[1].style.width = `${100 * A}%`; bar[2].style.width = `${100 * b.T}%`;
      $('ag-budget-txt').innerHTML = key('--c-r', `reflected ${(100 * b.R).toFixed(1)} %`) + key('--c-a', `absorbed ${(100 * A).toFixed(1)} %`) + key('--c-t', `transmitted ${(100 * b.T).toFixed(1)} %`);
      chart();
    });
    // absorbed fraction vs thickness (computed once, in the browser)
    const curve = [];
    function buildCurve() {
      for (let dn = 0; dn <= 80; dn += 2) {
        const S = MLF.Solver({ na: 1.3, wl: 0.532, layers: stackFor(dn), zOut: dn / 1000, nTheta: 8, pupil: PUPILS.c });
        const b = S.budget(260); curve.push([dn, b.A.reduce((s, v) => s + v, 0)]);
      }
    }
    function chart() {
      if (!curve.length) return;
      const c = $('ag-chart'), ctx = fit(c), W = c.width, H = c.height, L = 36 * DPR, R = 14 * DPR, T = 24 * DPR, B = 30 * DPR;
      const top = Math.max(...curve.map(p => p[1])) * 1.08, step = [0.01, 0.02, 0.05, 0.1, 0.2].find(v => top / v <= 5) || 0.25;
      const nt = Math.ceil(top / step), ymax = nt * step;
      const X = (x) => L + (W - L - R) * x / 80, Y = (y) => H - B - (H - T - B) * y / ymax;
      ctx.clearRect(0, 0, W, H); ctx.font = FONT(10.5); ctx.fillStyle = tok('--muted'); ctx.strokeStyle = tok('--line'); ctx.lineWidth = 1 * DPR;
      ctx.textAlign = 'right';
      for (let k = 0; k <= nt; k++) { const y = step * k; ctx.beginPath(); ctx.moveTo(L, Y(y)); ctx.lineTo(W - R, Y(y)); ctx.stroke(); ctx.fillText(`${(100 * y).toFixed(0)}%`, L - 6 * DPR, Y(y) + 4 * DPR); }
      ctx.textAlign = 'center'; for (let x = 0; x <= 80; x += 20) ctx.fillText(String(x), X(x), H - B + 15 * DPR);
      ctx.textAlign = 'right'; ctx.fillText('silver thickness (nm)', W - R, H - 3 * DPR);
      ctx.textAlign = 'left'; ctx.fillText('absorbed in the film', L, 11 * DPR);
      ctx.strokeStyle = tok('--c-a'); ctx.lineWidth = 2.2 * DPR; ctx.beginPath(); curve.forEach(([x, y], k) => k ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y))); ctx.stroke();
      // current thickness marker (interpolated)
      const i = Math.min(curve.length - 2, Math.floor(d / 2)), f = (d - curve[i][0]) / 2, yv = curve[i][1] * (1 - f) + curve[i + 1][1] * f;
      ctx.strokeStyle = tok('--accent'); ctx.lineWidth = 1 * DPR; ctx.setLineDash([3 * DPR, 3 * DPR]); ctx.beginPath(); ctx.moveTo(X(d), Y(yv)); ctx.lineTo(X(d), H - B); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = tok('--accent'); ctx.beginPath(); ctx.arc(X(d), Y(yv), 4.5 * DPR, 0, 7); ctx.fill();
    }
    $('agd').addEventListener('input', (e) => { d = +e.target.value; $('ag-val').textContent = `${d} nm`; run(); });
    $('ag-log').addEventListener('change', (e) => { log = e.target.checked; run(); });
    setTimeout(() => { buildCurve(); chart(); }, 50);
    onTheme(chart);
    run(); redraws.push(run);
  }

  // ================================================================ Figure 5: azopolymer film
  function azo() {
    let p = 'x', d = 0.6;
    const nAzo = [1.65, 0.05];
    const run = scheduler(() => {
      const layers = [{ n: 1.518 }, { n: nAzo, d }, { n: 1 }];
      const S = MLF.Solver({ na: 1.3, wl: 0.488, layers, zOut: d / 2, nTheta: 100, pupil: PUPILS[p] });
      const xh = 1.25, z0 = -d / 2 - 0.55, z1 = d / 2 + 0.45, nx = 180, nz = Math.round(180 * (z1 - z0) / (2 * xh)) || 60;
      const E = S.sectionXZ(xh, nx, z0, z1, nz), I = intensity(E, nx * nz);
      aspect($('az-xz'), 2 * xh, z1 - z0, '46rem');
      const mask = new Uint8Array(nx * nz); let fmax = 0;
      for (let r = 0; r < nz; r++) { const z = z0 + (z1 - z0) * r / (nz - 1), inside = z > -d / 2 && z < d / 2;
        for (let q = 0; q < nx; q++) { const i = r * nx + q; mask[i] = inside ? 0 : 1; if (inside && I[i] > fmax) fmax = I[i]; } }
      const c = $('az-xz'), ctx = heat(c, I, nx, nz, { cmap: 'inferno', vmin: 0, vmax: fmax, grayMask: mask });
      const m = mapper(c, -xh, xh, z0, z1);
      hline(ctx, m, -d / 2, 'glass | azopolymer', false, true); hline(ctx, m, d / 2, 'azopolymer | air', true);
      scaleBar(ctx, m, 0.5, '0.5 µm');
      const nxy = 101, half = 0.8, Exy = S.planeXY(0, half, nxy), N = nxy * nxy, tot = intensity(Exy, N), tmax = maxOf(tot);
      ['az-ex', 'az-ey', 'az-ez'].forEach((id, k) => heat($(id), comp(Exy, N, k), nxy, nxy, { cmap: 'inferno', vmin: 0, vmax: tmax }));
      const b = S.budget(300);
      $('az-txt').innerHTML = key('--c-a', `absorbed in the film ${(100 * b.A[1]).toFixed(1)} %`) + key('--c-r', `reflected ${(100 * b.R).toFixed(1)} %`) + key('--c-t', `transmitted to air ${(100 * b.T).toFixed(1)} %`);
    });
    seg('azo-seg', (o) => { p = o.p; run(); });
    $('azd').addEventListener('input', (e) => { d = +e.target.value; $('az-val').textContent = `${d.toFixed(2)} µm`; run(); });
    run(); redraws.push(run);
  }

  // ================================================================ gallery, citation
  function gallery() {
    const tabs = $('gal-tabs'), img = $('gal-img'), cap = $('gal-cap');
    tabs.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
      tabs.querySelectorAll('button').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-selected', x === b); });
      img.src = 'assets/img/gui/' + b.dataset.img; cap.textContent = b.dataset.cap;
    }));
  }
  function cite() {
    const bib = `@article{Reda2026MultiLayerFocus,
  author  = {Reda, Francesco and others},
  title   = {{MultiLayerFocus} -- a toolbox for vectorial focusing in stratified media},
  journal = {Open Research Europe},
  year    = {2026}
}`;
    $('bib-copy').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(bib); $('bib-copy').textContent = 'BibTeX copied'; }
      catch (e) { const pre = $('bib-text'); pre.textContent = bib; pre.hidden = false; const r = document.createRange(); r.selectNodeContents(pre); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); $('bib-copy').textContent = 'Select and copy below'; }
      setTimeout(() => { $('bib-copy').textContent = 'Copy BibTeX'; }, 2000);
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    cbars(); gallery(); cite(); hero();
    whenVisible($('vector'), vector, 900);
    whenVisible($('polarization'), polarisation, 1500);
    whenVisible($('interfaces'), interfaces, 2200);
    whenVisible($('films'), films, 2900);
    whenVisible($('azo'), azo, 3600);
    let rt = 0, lastW = window.innerWidth;
    window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { if (Math.abs(window.innerWidth - lastW) < 2) return; lastW = window.innerWidth; redraws.forEach(f => f()); }, 300); });
  });
})();
