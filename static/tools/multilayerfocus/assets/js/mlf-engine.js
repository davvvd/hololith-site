/*!
 * mlf-engine.js — in-browser port of the MultiLayerFocus physics.
 * Vectorial Debye–Wolf focusing through planar isotropic multilayers.
 *
 *  - pupil: uniform (linear/elliptical/circular) or cylindrical-vector polarisation, optical vortex
 *    of charge l, Gaussian or uniform amplitude, axisymmetric aberrations (defocus, spherical);
 *  - azimuthal integral done exactly with Bessel functions (angular harmonics), polar integral with
 *    composite Gauss–Legendre quadrature split at critical angles;
 *  - multilayer: stable reflection-ratio recursion (forward amplitudes referenced at the bottom,
 *    backward at the top of each layer), identical to stratified_focus 1.1.
 * Conventions follow the MultiLayerFocus paper: lengths in micrometres, exp(-i w t), nominal focus at z = 0,
 * stack listed from the immersion medium to the exit medium.
 */
(function (root) {
  'use strict';
  // ------------------------------------------------------------------ complex helpers (pairs [re, im])
  const C = {
    add: (a, b) => [a[0] + b[0], a[1] + b[1]],
    sub: (a, b) => [a[0] - b[0], a[1] - b[1]],
    mul: (a, b) => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]],
    div: (a, b) => { const d = b[0] * b[0] + b[1] * b[1]; return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d]; },
    scale: (a, s) => [a[0] * s, a[1] * s],
    exp: (a) => { const e = Math.exp(a[0]); return [e * Math.cos(a[1]), e * Math.sin(a[1])]; },
    sqrt: (a) => { const r = Math.hypot(a[0], a[1]); let re = Math.sqrt((r + a[0]) / 2), im = Math.sqrt(Math.max(0, (r - a[0]) / 2)); if (a[1] < 0) im = -im; return [re, im]; },
    abs2: (a) => a[0] * a[0] + a[1] * a[1],
    conj: (a) => [a[0], -a[1]],
  };

  // ------------------------------------------------------------------ Bessel functions J_m(x), m >= 0
  function J0(x) {
    const ax = Math.abs(x);
    if (ax < 8) {
      const y = x * x;
      const a = 57568490574.0 + y * (-13362590354.0 + y * (651619640.7 + y * (-11214424.18 + y * (77392.33017 + y * (-184.9052456)))));
      const b = 57568490411.0 + y * (1029532985.0 + y * (9494680.718 + y * (59272.64853 + y * (267.8532712 + y))));
      return a / b;
    }
    const z = 8 / ax, y = z * z, xx = ax - 0.785398164;
    const a = 1 + y * (-0.1098628627e-2 + y * (0.2734510407e-4 + y * (-0.2073370639e-5 + y * 0.2093887211e-6)));
    const b = -0.1562499995e-1 + y * (0.1430488765e-3 + y * (-0.6911147651e-5 + y * (0.7621095161e-6 - y * 0.934935152e-7)));
    return Math.sqrt(0.636619772 / ax) * (Math.cos(xx) * a - z * Math.sin(xx) * b);
  }
  function J1(x) {
    const ax = Math.abs(x);
    if (ax < 8) {
      const y = x * x;
      const a = x * (72362614232.0 + y * (-7895059235.0 + y * (242396853.1 + y * (-2972611.439 + y * (15704.48260 + y * (-30.16036606))))));
      const b = 144725228442.0 + y * (2300535178.0 + y * (18583304.74 + y * (99447.43394 + y * (376.9991397 + y))));
      return a / b;
    }
    const z = 8 / ax, y = z * z, xx = ax - 2.356194491;
    const a = 1 + y * (0.183105e-2 + y * (-0.3516396496e-4 + y * (0.2457520174e-5 + y * (-0.240337019e-6))));
    const b = 0.04687499995 + y * (-0.2002690873e-3 + y * (0.8449199096e-5 + y * (-0.88228987e-6 + y * 0.105787412e-6)));
    const ans = Math.sqrt(0.636619772 / ax) * (Math.cos(xx) * a - z * Math.sin(xx) * b);
    return x < 0 ? -ans : ans;
  }
  const FACT = [1]; for (let i = 1; i < 60; i++) FACT[i] = FACT[i - 1] * i;
  function Jseries(m, x) {
    let s = 0, h = x / 2, t = Math.pow(h, m) / FACT[m];
    for (let k = 0; k < 40; k++) {
      s += t; t *= -h * h / ((k + 1) * (k + 1 + m));
      if (Math.abs(t) < 1e-17 * Math.abs(s)) break;
    }
    return s;
  }
  /** fill out[0..M] with J_0..J_M at x (x >= 0) */
  function besselSet(x, M, out) {
    out[0] = J0(x); if (M >= 1) out[1] = J1(x);
    if (M < 2) return out;
    if (x > M + 2) {
      for (let m = 1; m < M; m++) out[m + 1] = (2 * m / x) * out[m] - out[m - 1];
    } else {
      for (let m = 2; m <= M; m++) out[m] = Jseries(m, x);
    }
    return out;
  }

  // ------------------------------------------------------------------ Gauss–Legendre
  function gaussLegendre(n) {
    const x = new Float64Array(n), w = new Float64Array(n);
    const m = (n + 1) >> 1;
    for (let i = 0; i < m; i++) {
      let z = Math.cos(Math.PI * (i + 0.75) / (n + 0.5)), pp = 0, z1;
      do {
        let p1 = 1, p2 = 0;
        for (let j = 0; j < n; j++) { const p3 = p2; p2 = p1; p1 = ((2 * j + 1) * z * p2 - j * p3) / (j + 1); }
        pp = n * (z * p1 - p2) / (z * z - 1); z1 = z; z = z1 - p1 / pp;
      } while (Math.abs(z - z1) > 1e-15);
      x[i] = -z; x[n - 1 - i] = z; w[i] = w[n - 1 - i] = 2 / ((1 - z * z) * pp * pp);
    }
    return { x, w };
  }
  /** polar nodes on [0, tmax], split at breakpoints with end-clustering map (as stratified_focus 1.1) */
  function polarNodes(tmax, n, breaks) {
    const cuts = (breaks || []).filter(b => b > 1e-9 && b < tmax - 1e-9).sort((a, b) => a - b);
    if (!cuts.length) { const g = gaussLegendre(n); return { t: Array.from(g.x, v => 0.5 * tmax * (v + 1)), w: Array.from(g.w, v => 0.5 * tmax * v) }; }
    const edges = [0, ...cuts, tmax], k = edges.length - 1, T = [], Wt = [];
    const lens = []; for (let i = 0; i < k; i++) lens.push(edges[i + 1] - edges[i]);
    const counts = lens.map(L => Math.max(6, Math.round(n * L / tmax)));
    for (let i = 0; i < k; i++) {
      const a = edges[i], b = edges[i + 1], g = gaussLegendre(counts[i]);
      for (let j = 0; j < counts[i]; j++) {
        const u = 0.5 * (g.x[j] + 1), wu = 0.5 * g.w[j];
        T.push(a + (b - a) * (1 - Math.cos(Math.PI * u)) / 2); Wt.push(wu * (b - a) * Math.PI * Math.sin(Math.PI * u) / 2);
      }
    }
    return { t: T, w: Wt };
  }

  // ------------------------------------------------------------------ multilayer (stable recursion)
  function asC(n) { return Array.isArray(n) ? n : [n, 0]; }
  function snell(nList, sin1) {
    // returns per medium: cos(theta_j) (complex, forward/decaying branch) and sin(theta_j)
    const n1 = nList[0];
    return nList.map(nj => {
      const s = C.div(C.scale(n1, sin1), nj);                 // sin theta_j
      let c = C.sqrt(C.sub([1, 0], C.mul(s, s)));              // cos theta_j
      const nc = C.mul(nj, c);
      const forward = Math.abs(nc[1]) > 1e-14 ? nc[1] > 0 : nc[0] > 0;
      if (!forward) c = C.scale(c, -1);
      return { s, c };
    });
  }
  function fresnel(pol, ni, nf, ci, cf) {
    if (pol === 's') { const den = C.add(C.mul(ni, ci), C.mul(nf, cf)); return [C.div(C.sub(C.mul(ni, ci), C.mul(nf, cf)), den), C.div(C.scale(C.mul(ni, ci), 2), den)]; }
    const den = C.add(C.mul(nf, ci), C.mul(ni, cf));
    return [C.div(C.sub(C.mul(nf, ci), C.mul(ni, cf)), den), C.div(C.scale(C.mul(ni, ci), 2), den)];
  }
  /** amplitudes for one angle and polarisation */
  function stack(pol, n, d, ang, k0) {
    const N = n.length, plus = new Array(N), minus = new Array(N), kz = ang.map((a, j) => C.scale(C.mul(n[j], a.c), k0));
    for (let j = 0; j < N; j++) { plus[j] = [0, 0]; minus[j] = [0, 0]; }
    if (N === 1) { plus[0] = [1, 0]; return { r: [0, 0], t: [1, 0], plus, minus, kz }; }
    const phase = new Array(N).fill(null).map(() => [1, 0]);
    for (let j = 1; j < N - 1; j++) phase[j] = C.exp(C.mul([0, 1], C.scale(kz[j], d[j])));
    const r = [], t = [];
    for (let j = 0; j < N - 1; j++) { const f = fresnel(pol, n[j], n[j + 1], ang[j].c, ang[j + 1].c); r.push(f[0]); t.push(f[1]); }
    const gt = new Array(N).fill(null).map(() => [0, 0]), gb = new Array(N).fill(null).map(() => [0, 0]);
    for (let j = N - 2; j >= 0; j--) {
      const g = gb[j + 1];
      gt[j] = C.div(C.add(r[j], g), C.add([1, 0], C.mul(r[j], g)));
      gb[j] = (j > 0 && j < N - 1) ? C.mul(gt[j], C.mul(phase[j], phase[j])) : gt[j];
    }
    plus[0] = [1, 0]; let ftop = [1, 0];
    for (let j = 0; j < N - 1; j++) {
      plus[j + 1] = C.div(C.mul(t[j], ftop), C.add([1, 0], C.mul(r[j], gb[j + 1])));
      ftop = (j + 1 < N - 1) ? C.mul(plus[j + 1], phase[j + 1]) : plus[j + 1];
      if (j + 1 < N - 1) minus[j + 1] = C.mul(gt[j + 1], ftop);
    }
    minus[0] = gt[0];
    return { r: gt[0], t: plus[N - 1], plus, minus, kz };
  }

  // ------------------------------------------------------------------ solver
  /**
   * cfg = { na, wl, layers: [{n:[re,im]|re, d:um|null}], zOut, nTheta,
   *         pupil: { kind:'uniform'|'spiral', px:[re,im], py:[re,im], delta:deg, l:int, fill:0|w0/rhomax,
   *                  defocus:rad, spherical:rad } }
   */
  function Solver(cfg) {
    const k0 = 2 * Math.PI / cfg.wl;
    const n = cfg.layers.map(L => asC(L.n));
    const N = n.length, n1 = n[0][0];
    const d = cfg.layers.map((L, j) => (j === 0 || j === N - 1) ? Infinity : L.d);
    const finite = d.slice(1, N - 1);
    const zOut = cfg.zOut || 0;
    const zIn = zOut - finite.reduce((a, b) => a + b, 0);
    const interfaces = [zIn]; for (let j = 1; j < N - 1; j++) interfaces.push(interfaces[j - 1] + d[j]);
    const tmax = Math.asin(Math.min(cfg.na / n1, 0.999999));
    const breaks = [];
    for (let j = 1; j < N; j++) if (Math.abs(n[j][1]) < 1e-9 && n[j][0] < n1 && Math.asin(n[j][0] / n1) < tmax) breaks.push(Math.asin(n[j][0] / n1));
    const nodes = polarNodes(tmax, cfg.nTheta || 120, breaks);
    const T = nodes.t.length;
    const k1 = k0 * n1;
    const P = cfg.pupil || { kind: 'uniform', px: [1, 0], py: [0, 0], l: 0 };
    const l = P.l | 0;
    // pupil harmonics: Ep(phi) = sum ep[m] e^{i m phi}, Es likewise (m relative storage via maps)
    const ep = new Map(), es = new Map();
    const addH = (map, m, v) => map.set(m, C.add(map.get(m) || [0, 0], v));
    if (P.kind === 'spiral') {
      const dl = (P.delta || 0) * Math.PI / 180;
      addH(ep, l, [Math.cos(dl), 0]); addH(es, l, [Math.sin(dl), 0]);
    } else {
      const px = asC(P.px || [1, 0]), py = asC(P.py || [0, 0]);
      const ipy = C.mul([0, 1], py), ipx = C.mul([0, 1], px);
      addH(ep, l + 1, C.scale(C.sub(px, ipy), 0.5)); addH(ep, l - 1, C.scale(C.add(px, ipy), 0.5));
      addH(es, l + 1, C.scale(C.add(ipx, py), 0.5)); addH(es, l - 1, C.scale(C.sub(py, ipx), 0.5));
    }
    // per-angle data
    const th = nodes.t, wt = nodes.w;
    const ang = [], sp = [], ss = [], weight = new Float64Array(T), kpar = new Float64Array(T), apod = [];
    const sinMax = Math.sin(tmax);
    for (let i = 0; i < T; i++) {
      const s1 = Math.sin(th[i]), c1 = Math.cos(th[i]);
      const a = snell(n, s1); ang.push(a);
      sp.push(stack('p', n, d, a, k0)); ss.push(stack('s', n, d, a, k0));
      let amp = 1;
      if (P.fill && P.fill > 0) { const rho = s1 / sinMax; amp = Math.exp(-Math.pow(rho / P.fill, 2)); }
      const rn = s1 / sinMax;
      const ph = (P.defocus || 0) * (2 * rn * rn - 1) + (P.spherical || 0) * (6 * rn ** 4 - 6 * rn * rn + 1);
      apod.push(C.scale(C.exp([0, ph]), amp));
      weight[i] = wt[i] * Math.sqrt(c1) * s1;
      kpar[i] = k1 * s1;
    }
    // harmonic index range
    const mset = new Set();
    for (const m of [...ep.keys(), ...es.keys()]) { mset.add(m - 1); mset.add(m + 1); mset.add(m); }
    const ms = Array.from(mset).sort((a, b) => a - b), M = ms.length;
    const mMax = Math.max(...ms.map(Math.abs));
    const ipow = ms.map(m => { const k = ((m % 4) + 4) % 4; return [[1, 0], [0, 1], [-1, 0], [0, -1]][k]; });

    function region(z) {
      if (N === 1) return 0;
      if (z >= zOut) return N - 1;
      if (z <= zIn) return 0;
      let j = 1; while (j < N - 1 && z >= interfaces[j]) j++;
      return j;
    }
    /** per-angle (Hp, Zp, S) at height z: horizontal-p, z-p and s amplitude coefficients */
    function coeffs(z, i) {
      const j = region(z), a = ang[i][j], kz1 = k1 * Math.cos(th[i]);
      const p = sp[i], s = ss[i];
      let fp, bp, fs, bs;
      if (j === 0) {
        const ef = C.exp([0, kz1 * z]), eb = C.exp([0, kz1 * (2 * zIn - z)]);
        fp = ef; fs = ef; bp = C.mul(p.r, eb); bs = C.mul(s.r, eb);
      } else if (j === N - 1) {
        const e = C.exp(C.add([0, kz1 * zIn], C.mul([0, 1], C.scale(p.kz[j], z - zOut))));
        fp = C.mul(p.t, e); fs = C.mul(s.t, e); bp = [0, 0]; bs = [0, 0];
      } else {
        const zb = interfaces[j - 1], dj = d[j];
        const ef = C.exp(C.add([0, kz1 * zIn], C.mul([0, 1], C.scale(p.kz[j], z - zb))));
        const eb = C.exp(C.add([0, kz1 * zIn], C.mul([0, 1], C.scale(p.kz[j], dj - (z - zb)))));
        fp = C.mul(p.plus[j], ef); bp = C.mul(p.minus[j], eb); fs = C.mul(s.plus[j], ef); bs = C.mul(s.minus[j], eb);
      }
      const ct = a.c, st = a.s;
      const Hp = C.mul(ct, C.sub(fp, bp));
      const Zp = C.scale(C.mul(st, C.add(fp, bp)), -1);
      const S = C.add(fs, bs);
      return { Hp, Zp, S };
    }
    /** complex harmonic coefficients (component c, harmonic index k) for angle i at height z, weights included */
    function harmonics(z, i, out) {
      const { Hp, Zp, S } = coeffs(z, i);
      const W = C.scale(apod[i], weight[i] * 2 * Math.PI);
      for (let k = 0; k < M; k++) {
        const m = ms[k];
        const epm1 = ep.get(m - 1) || [0, 0], epp1 = ep.get(m + 1) || [0, 0], esm1 = es.get(m - 1) || [0, 0], esp1 = es.get(m + 1) || [0, 0];
        const epm = ep.get(m) || [0, 0];
        // E0x_m = Hp (ep_{m-1}+ep_{m+1})/2 - S (es_{m-1}-es_{m+1})/(2i)
        let x = C.sub(C.scale(C.mul(Hp, C.add(epm1, epp1)), 0.5), C.mul(S, C.scale(C.mul([0, -1], C.sub(esm1, esp1)), 0.5)));
        let y = C.add(C.mul(Hp, C.scale(C.mul([0, -1], C.sub(epm1, epp1)), 0.5)), C.scale(C.mul(S, C.add(esm1, esp1)), 0.5));
        let zz = C.mul(Zp, epm);
        const f = C.mul(W, ipow[k]);
        x = C.mul(x, f); y = C.mul(y, f); zz = C.mul(zz, f);
        const o = 6 * k;
        out[o] = x[0]; out[o + 1] = x[1]; out[o + 2] = y[0]; out[o + 3] = y[1]; out[o + 4] = zz[0]; out[o + 5] = zz[1];
      }
    }
    const bes = new Float64Array(mMax + 1);
    function Jm(m, xv) { const v = bes[Math.abs(m)]; return (m < 0 && (Math.abs(m) & 1)) ? -v : v; }

    /** radial profile functions F_{c,m}(rho) at height z on a rho grid; returns {rho, F: Float64Array(nr*M*6)} */
    function radial(z, rhoMax, nr) {
      const F = new Float64Array(nr * M * 6), h = new Float64Array(M * 6);
      const rho = new Float64Array(nr); for (let q = 0; q < nr; q++) rho[q] = rhoMax * q / (nr - 1);
      for (let i = 0; i < T; i++) {
        harmonics(z, i, h);
        for (let q = 0; q < nr; q++) {
          besselSet(kpar[i] * rho[q], mMax, bes);
          const base = q * M * 6;
          for (let k = 0; k < M; k++) {
            const J = Jm(ms[k], 0), o = 6 * k;
            F[base + o] += h[o] * J; F[base + o + 1] += h[o + 1] * J; F[base + o + 2] += h[o + 2] * J;
            F[base + o + 3] += h[o + 3] * J; F[base + o + 4] += h[o + 4] * J; F[base + o + 5] += h[o + 5] * J;
          }
        }
      }
      return { rho, F, nr };
    }
    /** field at (rho, phi) from a radial profile (linear interpolation in rho) */
    function fromRadial(R, rr, phi, out) {
      const t = rr / R.rho[R.nr - 1] * (R.nr - 1); let q = Math.floor(t); if (q >= R.nr - 1) q = R.nr - 2; const a = t - q;
      for (let c = 0; c < 6; c++) out[c] = 0;
      for (let k = 0; k < M; k++) {
        const m = ms[k], cr = Math.cos(m * phi), ci = Math.sin(m * phi), o = 6 * k;
        for (let c = 0; c < 3; c++) {
          const i0 = q * M * 6 + o + 2 * c, i1 = i0 + M * 6;
          const re = (1 - a) * R.F[i0] + a * R.F[i1], im = (1 - a) * R.F[i0 + 1] + a * R.F[i1 + 1];
          out[2 * c] += re * cr - im * ci; out[2 * c + 1] += re * ci + im * cr;
        }
      }
      return out;
    }
    /** XY plane: arrays (re,im) of Ex,Ey,Ez on nx*ny grid centred at origin */
    function planeXY(z, half, nx) {
      const R = radial(z, half * Math.SQRT2 * 1.001, Math.max(600, 6 * nx));
      const E = new Float32Array(nx * nx * 6), o = new Float64Array(6);
      for (let iy = 0; iy < nx; iy++) for (let ix = 0; ix < nx; ix++) {
        const x = -half + 2 * half * ix / (nx - 1), y = -half + 2 * half * iy / (nx - 1);
        fromRadial(R, Math.hypot(x, y), Math.atan2(y, x), o);
        E.set(o, (iy * nx + ix) * 6);
      }
      return E;
    }
    /** XZ section at y = 0: x in [-half, half] (nx), z in [z0, z1] (nz). Row-major (z, x), z ascending. */
    function sectionXZ(half, nx, z0, z1, nz) {
      const E = new Float32Array(nx * nz * 6);
      const xs = new Float64Array(nx); for (let q = 0; q < nx; q++) xs[q] = nx === 1 ? 0 : -half + 2 * half * q / (nx - 1);
      const Jt = new Float64Array(T * nx * M);
      for (let i = 0; i < T; i++) for (let q = 0; q < nx; q++) {
        besselSet(kpar[i] * Math.abs(xs[q]), mMax, bes);
        for (let k = 0; k < M; k++) { const m = ms[k]; let v = Jm(m, 0); if (xs[q] < 0 && (Math.abs(m) & 1)) v = -v; Jt[(i * nx + q) * M + k] = v; }
      }
      const h = new Float64Array(M * 6);
      for (let r = 0; r < nz; r++) {
        const z = nz === 1 ? z0 : z0 + (z1 - z0) * r / (nz - 1);
        const row = new Float64Array(nx * 6);
        for (let i = 0; i < T; i++) {
          harmonics(z, i, h);
          for (let q = 0; q < nx; q++) {
            const jb = (i * nx + q) * M, ob = q * 6;
            for (let k = 0; k < M; k++) {
              const J = Jt[jb + k], o = 6 * k;
              row[ob] += h[o] * J; row[ob + 1] += h[o + 1] * J; row[ob + 2] += h[o + 2] * J;
              row[ob + 3] += h[o + 3] * J; row[ob + 4] += h[o + 4] * J; row[ob + 5] += h[o + 5] * J;
            }
          }
        }
        E.set(row, r * nx * 6);
      }
      return E;
    }
    /** beam-level power budget (R, T, absorbed per medium) with a dense dedicated polar grid */
    function budget(nDense) {
      const nd = polarNodes(tmax, nDense || 400, breaks);
      let tot = 0, Rs = 0, Ts = 0; const A = new Array(N).fill(0);
      const flux = (pol, st, j, where, a) => {
        const F = st.plus[j], B = st.minus[j], ct = a[j].c, nj = n[j];
        let Fv = F, Bv = B;
        if (j > 0 && j < N - 1) { const ph = C.exp(C.mul([0, 1], C.scale(st.kz[j], d[j]))); if (where === 'b') Bv = C.mul(B, ph); else Fv = C.mul(F, ph); }
        if (pol === 's') { const Ey = C.add(Fv, Bv), Hx = C.scale(C.mul(C.mul(nj, ct), C.sub(Fv, Bv)), -1); return -0.5 * C.mul(Ey, C.conj(Hx))[0]; }
        const Ex = C.mul(ct, C.sub(Fv, Bv)), Hy = C.mul(nj, C.add(Fv, Bv)); return 0.5 * C.mul(Ex, C.conj(Hy))[0];
      };
      // phi-averaged p and s power of the pupil: |Ep|^2 avg = sum |ep_m|^2 ; same for s
      let pw = 0, sw = 0; for (const v of ep.values()) pw += C.abs2(v); for (const v of es.values()) sw += C.abs2(v);
      for (let i = 0; i < nd.t.length; i++) {
        const t = nd.t[i], s1 = Math.sin(t), c1 = Math.cos(t);
        const a = snell(n, s1), p = stack('p', n, d, a, k0), s = stack('s', n, d, a, k0);
        let amp = 1; if (P.fill && P.fill > 0) amp = Math.exp(-2 * Math.pow(s1 / sinMax / P.fill, 2));
        const w = nd.w[i] * s1 * c1 * amp, norm = 0.5 * n1 * c1;
        tot += w * (pw + sw);
        Rs += w * (pw * C.abs2(p.r) + sw * C.abs2(s.r));
        Ts += w * (pw * flux('p', p, N - 1, 'b', a) + sw * flux('s', s, N - 1, 'b', a)) / norm;
        for (let j = 1; j < N - 1; j++)
          A[j] += w * (pw * (flux('p', p, j, 'b', a) - flux('p', p, j, 't', a)) + sw * (flux('s', s, j, 'b', a) - flux('s', s, j, 't', a))) / norm;
      }
      return { R: Rs / tot, T: Ts / tot, A: A.map(v => v / tot) };
    }
    return { sectionXZ, planeXY, radial, fromRadial, budget, region, interfaces, zIn, zOut, nNodes: T, harmonicsOrders: ms, k0, tmax };
  }

  root.MLF = { Solver, besselSet, gaussLegendre, polarNodes, stack, snell, C };
})(typeof window !== 'undefined' ? window : globalThis);
