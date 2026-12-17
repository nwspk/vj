/* Newspeak VJ: the maths behind some scenes, kept apart from drawing so it can be checked in Node.
 * Exposes window.VJMath (or module.exports). */
(function (root) {
	'use strict';
	const TAU = Math.PI * 2;
	const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

	// ───────────── ζ(½ + it): Euler–Maclaurin, N = t/2 + 10 terms, 6 Bernoulli corrections
	// (as Night Factor's loading screen computes it; accurate to about 1e-8 along the line)
	function zetaHalf(t) {
		const B = [1 / 12, -1 / 720, 1 / 30240, -1 / 1209600, 1 / 47900160, -691 / 1307674368000];
		const N = Math.ceil(t / 2) + 10;
		let re = 0, im = 0;
		for (let i = 1; i < N; i++) { const m = 1 / Math.sqrt(i), a = -t * Math.log(i); re += m * Math.cos(a); im += m * Math.sin(a); }
		let m = 1 / Math.sqrt(N), a = -t * Math.log(N);
		const pr = m * Math.cos(a), pi = m * Math.sin(a); // N^-s
		const dr = -0.5, dd = dr * dr + t * t; // N^(1-s)/(s-1) + N^-s/2
		re += (N * pr * dr + N * pi * t) / dd + pr / 2;
		im += (N * pi * dr - N * pr * t) / dd + pi / 2;
		let cr = pr / N, ci = pi / N, qr = 0.5, qi = t;
		for (let i = 0; i < B.length; i++) {
			let xr = qr * cr - qi * ci;
			const xi = qr * ci + qi * cr;
			re += B[i] * xr; im += B[i] * xi;
			const a1 = 0.5 + 2 * i + 1, a2 = a1 + 1, mr = a1 * a2 - t * t, mi = t * (a1 + a2);
			xr = qr * mr - qi * mi; qi = qr * mi + qi * mr; qr = xr;
			cr /= N * N; ci /= N * N;
		}
		return [re, im];
	}
	// Hardy's Z(t) = e^(iθ(t)) ζ(½ + it): real, and changes sign at each zero on the line.
	function hardyZ(t, z) {
		const th = (t / 2) * Math.log(t / TAU) - t / 2 - Math.PI / 8 + 1 / (48 * t) + 7 / (5760 * t * t * t);
		z = z || zetaHalf(t);
		return Math.cos(th) * z[0] - Math.sin(th) * z[1];
	}

	// The curve ζ(½ + it) sampled every 0.02 in t, from the origin at t = −14.1347… (the first zero's mirror
	// image), turned a quarter turn anticlockwise so the real axis stands upright: (re, im) → (−im, re).
	// Zeros found between samples are pinned down and put in as samples of their own. Grows on demand.
	class RiemannCurve {
		constructor() {
			const T1 = 14.134725141734694;
			this.ts = [-T1]; this.xs = [0]; this.ys = [0]; this.len = [0]; this.zeros = [];
			while (!this.zeros.length) this.extend();
			this.firstLoop = this.len[this.zeros[0]];
		}
		zetaAt(t) { if (t >= 0) return zetaHalf(t); const z = zetaHalf(-t); return [z[0], -z[1]]; }
		push(t, z) {
			const k = this.xs.length - 1, x = -z[1], y = z[0];
			this.ts.push(t); this.xs.push(x); this.ys.push(y);
			this.len.push(this.len[k] + Math.hypot(x - this.xs[k], y - this.ys[k]));
		}
		extend() {
			const k = this.ts.length - 1, t = this.ts[k] + 0.02, z = this.zetaAt(t);
			if (t > 10) {
				let a = this.ts[k], b = t, za = hardyZ(a);
				const zb = hardyZ(b, z);
				if (za * zb < 0) {
					for (let j = 0; j < 40; j++) { const c = (a + b) / 2, zc = hardyZ(c); if (zc * za <= 0) b = c; else { a = c; za = zc; } }
					this.push((a + b) / 2, [0, 0]);
					this.zeros.push(this.ts.length - 1);
				}
			}
			this.push(t, z);
		}
	}

	// ───────────── three-body choreographies
	// Equal masses, G = 1. Šuvakov & Dmitrašinović (2013) family: bodies at (−1, 0), (1, 0), (0, 0) with
	// velocities (p1, p2), (p1, p2), (−2p1, −2p2); T is the period.
	const ORBITS = {
		figure8: { name: 'Figure eight', p: [0.347111, 0.532728], T: 6.324449 },
		butterfly: { name: 'Butterfly I', p: [0.30689, 0.12551], T: 6.2356 },
		butterfly2: { name: 'Butterfly II', p: [0.39295, 0.09758], T: 7.0039 },
		butterfly3: { name: 'Butterfly III', p: [0.40592, 0.23016], T: 13.8658 },
		moth: { name: 'Moth I', p: [0.46444, 0.39606], T: 14.8939 },
		moth2: { name: 'Moth II', p: [0.43917, 0.45297], T: 28.6703 },
		goggles: { name: 'Goggles', p: [0.0833, 0.12789], T: 10.4668 },
		yinyang: { name: 'Yin-yang', p: [0.51394, 0.30474], T: 17.3284 },
		dragonfly: { name: 'Dragonfly', p: [0.08058, 0.58884], T: 21.271 },
		bumblebee: { name: 'Bumblebee', p: [0.18428, 0.58719], T: 63.5345 },
		yarn: { name: 'Yarn', p: [0.55906, 0.34919], T: 55.5018 }
	};
	function accel(s, out) {
		// s: x1 y1 x2 y2 x3 y3 vx1 vy1 vx2 vy2 vx3 vy3 → derivative
		for (let i = 0; i < 6; i++) out[i] = s[6 + i];
		for (let i = 6; i < 12; i++) out[i] = 0;
		let rmin = Infinity;
		for (let a = 0; a < 3; a++) for (let b = a + 1; b < 3; b++) {
			const dx = s[2 * b] - s[2 * a], dy = s[2 * b + 1] - s[2 * a + 1], r2 = dx * dx + dy * dy, r = Math.sqrt(r2), f = 1 / (r2 * r);
			rmin = Math.min(rmin, r);
			out[6 + 2 * a] += dx * f; out[7 + 2 * a] += dy * f;
			out[6 + 2 * b] -= dx * f; out[7 + 2 * b] -= dy * f;
		}
		return rmin;
	}
	// One period, sampled at M uniform times: Float64Array of M × (x1 y1 x2 y2 x3 y3). Also the closure error.
	function integrateOrbit(key, M = 4000) {
		const o = ORBITS[key] || ORBITS.figure8, [p1, p2] = o.p, T = o.T;
		const s = new Float64Array([-1, 0, 1, 0, 0, 0, p1, p2, p1, p2, -2 * p1, -2 * p2]);
		const k1 = new Float64Array(12), k2 = new Float64Array(12), k3 = new Float64Array(12), k4 = new Float64Array(12), tmp = new Float64Array(12);
		const out = new Float64Array(M * 6);
		let t = 0, k = 0;
		const prev = new Float64Array(6);
		const record = (t0, t1) => {
			while (k < M && k * (T / M) <= t1) {
				const f = t1 > t0 ? (k * (T / M) - t0) / (t1 - t0) : 0;
				for (let i = 0; i < 6; i++) out[k * 6 + i] = prev[i] + (s[i] - prev[i]) * f;
				k++;
			}
		};
		for (let i = 0; i < 6; i++) prev[i] = s[i];
		record(0, 0);
		while (t < T) {
			const rmin = accel(s, k1);
			let h = 2e-4 * clamp(Math.pow(rmin / 0.4, 1.5), 0.002, 1);
			if (t + h > T) h = T - t;
			for (let i = 0; i < 12; i++) tmp[i] = s[i] + (h / 2) * k1[i];
			accel(tmp, k2);
			for (let i = 0; i < 12; i++) tmp[i] = s[i] + (h / 2) * k2[i];
			accel(tmp, k3);
			for (let i = 0; i < 12; i++) tmp[i] = s[i] + h * k3[i];
			accel(tmp, k4);
			for (let i = 0; i < 6; i++) prev[i] = s[i];
			for (let i = 0; i < 12; i++) s[i] += (h / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
			record(t, t + h);
			t += h;
		}
		const err = Math.hypot(s[0] + 1, s[1], s[2] - 1, s[3], s[4], s[5]);
		return { pos: out, M, T, err, name: o.name };
	}

	// ───────────── Julia sets
	// Smooth escape-time field over a grid: value = iterations to escape (fractional), maxIter inside.
	function juliaField(cx, cy, GW, GH, x0, y0, dx, dy, maxIter, out) {
		const LOG2 = Math.log(2);
		for (let j = 0; j < GH; j++) {
			const zy0 = y0 + j * dy;
			for (let i = 0; i < GW; i++) {
				let x = x0 + i * dx, y = zy0, n = 0, xx = x * x, yy = y * y;
				while (n < maxIter && xx + yy < 256) { y = 2 * x * y + cy; x = xx - yy + cx; xx = x * x; yy = y * y; n++; }
				out[j * GW + i] = n >= maxIter ? maxIter : n + 1 - Math.log(Math.log(xx + yy) / 2 / LOG2) / LOG2;
			}
		}
		return out;
	}
	// Marching squares with linked output: calls emit(xs, ys, n) for each contour line at `level`,
	// in grid coordinates. Scratch arrays are kept between calls.
	let scratch = null;
	function contours(f, GW, GH, level, emit) {
		const size = GW * GH * 2;
		if (!scratch || scratch.size < size) {
			scratch = { size, nb0: new Int32Array(size), nb1: new Int32Array(size), px: new Float32Array(size), py: new Float32Array(size), gen: new Int32Array(size), seen: new Int32Array(size), g: 0, touched: new Int32Array(size), xs: new Float32Array(size + 1), ys: new Float32Array(size + 1) };
		}
		const S = scratch, g = ++S.g;
		let nt = 0;
		const node = (id, x, y) => {
			if (S.gen[id] !== g) { S.gen[id] = g; S.nb0[id] = -1; S.nb1[id] = -1; S.px[id] = x; S.py[id] = y; S.touched[nt++] = id; }
			return id;
		};
		const link = (a, b) => {
			if (S.nb0[a] < 0) S.nb0[a] = b; else S.nb1[a] = b;
			if (S.nb0[b] < 0) S.nb0[b] = a; else S.nb1[b] = a;
		};
		const it = (va, vb) => { const d = vb - va; return d ? clamp((level - va) / d, 0, 1) : 0.5; };
		for (let j = 0; j < GH - 1; j++) for (let i = 0; i < GW - 1; i++) {
			const a = f[j * GW + i], b = f[j * GW + i + 1], c = f[(j + 1) * GW + i + 1], d = f[(j + 1) * GW + i];
			const code = ((a >= level) << 3) | ((b >= level) << 2) | ((c >= level) << 1) | (d >= level);
			if (code === 0 || code === 15) continue;
			const T = () => node((j * GW + i) * 2, i + it(a, b), j);
			const R = () => node((j * GW + i + 1) * 2 + 1, i + 1, j + it(b, c));
			const B = () => node(((j + 1) * GW + i) * 2, i + it(d, c), j + 1);
			const L = () => node((j * GW + i) * 2 + 1, i, j + it(a, d));
			switch (code) {
				case 1: case 14: link(L(), B()); break;
				case 2: case 13: link(B(), R()); break;
				case 3: case 12: link(L(), R()); break;
				case 4: case 11: link(T(), R()); break;
				case 6: case 9: link(T(), B()); break;
				case 7: case 8: link(L(), T()); break;
				case 5: link(T(), L()); link(B(), R()); break;
				case 10: link(T(), R()); link(L(), B()); break;
			}
		}
		const walk = (start) => {
			let n = 0, prev = -1, cur = start;
			while (cur >= 0 && S.seen[cur] !== g) {
				S.seen[cur] = g;
				S.xs[n] = S.px[cur]; S.ys[n] = S.py[cur]; n++;
				const nx = S.nb0[cur] !== prev && S.nb0[cur] >= 0 ? S.nb0[cur] : S.nb1[cur] !== prev ? S.nb1[cur] : -1;
				prev = cur; cur = nx;
			}
			if (cur === start && n > 2) { S.xs[n] = S.xs[0]; S.ys[n] = S.ys[0]; n++; }
			if (n > 1) emit(S.xs, S.ys, n);
		};
		for (let k = 0; k < nt; k++) { const id = S.touched[k]; if (S.seen[id] !== g && S.nb1[id] < 0) walk(id); } // open lines first
		for (let k = 0; k < nt; k++) { const id = S.touched[k]; if (S.seen[id] !== g) walk(id); }
	}

	// ───────────── crystal trees (after Night Factor's crystal trees: a trunk forking in two or three,
	// children turned round their parent by the golden angle, each starting once its parent's tip has passed
	// its fork; crystal points at the last tips, last of all)
	function makeRng(seed) {
		let a = seed >>> 0;
		return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
	}
	const v3 = {
		add: (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k],
		norm: (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
		cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
	};
	function lean(d, tilt, azimuth) {
		const ref = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
		const u = v3.norm(v3.cross(d, ref)), v = v3.cross(d, u);
		const out = v3.add(v3.add([0, 0, 0], u, Math.cos(azimuth)), v, Math.sin(azimuth));
		return v3.norm(v3.add(v3.add([0, 0, 0], d, Math.cos(tilt)), out, Math.sin(tilt)));
	}
	const GOLDEN = Math.PI * (3 - Math.sqrt(5));
	const TREE_DEFAULTS = { spread: 0.61, shrink: 0.67, thin: 0.64, lift: 0.57, girth: 0.075, crystals: 1, crystalSize: 0.4, bushy: 0.31, width: 1.9, reach: 1.65, stem: 1, down: false };
	function treePlan(o) {
		const k = { ...TREE_DEFAULTS, ...o };
		const rnd = makeRng((o.seed * 2654435761) ^ 0x9e3779b9);
		const range = (a, b) => a + (b - a) * rnd();
		const levels = clamp(Math.round(o.levels), 1, 7), height = 1;
		const pieces = [], leaves = [];
		let sum = 0;
		for (let i = 0; i < levels; i++) sum += k.shrink ** i;
		const trunkLen = (height * 0.92) / Math.max(1, sum * 0.82), trunkR = height * k.girth, twigR = trunkR * k.thin ** levels;
		const grow = (foot, d, length, r, level, t0, az, nominal) => {
			const dur = length * (0.75 + 0.5 * rnd()) * (1 + level * 0.12);
			const last = level === levels - 1;
			const piece = { foot, d, length, r0: r, r1: r * (last ? 0.55 : 0.78), point: last ? 2.2 : 1.4, t0, t1: t0 + dur, thin0: clamp((twigR * 1.6) / r, 0.12, 1), glow: 0 };
			pieces.push(piece);
			if (last) { leaves.push(piece); return; }
			const n = rnd() < k.bushy ? 3 : 2;
			for (let i = 0; i < n; i++) {
				const leader = i === 0, at = leader ? 1 : range(0.5, 0.92);
				const azimuth = az + GOLDEN * (i + 1) + range(-0.4, 0.4) + (leader ? Math.PI : 0);
				const tilt = k.spread * (leader ? range(0.25, 0.55) : range(0.8, 1.25));
				let cd = lean(d, tilt, azimuth);
				cd = v3.norm(v3.add(cd, [0, 1, 0], k.lift * 0.6));
				cd = v3.norm([cd[0] * k.width, cd[1], cd[2] * k.width]);
				const floor = k.down ? 0.06 : -0.1;
				if (cd[1] < floor) cd = v3.norm([cd[0], floor, cd[2]]);
				const cn = nominal * k.shrink * range(leader ? 0.9 : 0.75, leader ? 1.08 : 1);
				const cr = r * k.thin * (leader ? 1.05 : 0.9) * (at < 1 ? 0.95 : 1);
				grow(v3.add(foot, d, length * at), cd, cn * k.reach, Math.min(cr, piece.r0 * 0.95), level + 1, t0 + dur * at + 0.02 * length, azimuth, cn);
			}
		};
		grow([0, 0, 0], lean([0, 1, 0], range(0, 0.12), rnd() * TAU), trunkLen * k.stem, trunkR, 0, 0, rnd() * TAU, trunkLen);
		const branchEnd = Math.max(...pieces.map((p) => p.t1)), tipStart = branchEnd * 0.82;
		if (!k.down) for (const leaf of leaves) {
			const tip = v3.add(leaf.foot, leaf.d, leaf.length);
			for (let i = 0; i < k.crystals; i++) {
				const cd = lean(leaf.d, range(0, 0.2), rnd() * 6.3), cl = leaf.length * k.crystalSize * range(0.45, 1), cr = Math.max(leaf.r1 * 0.9, cl * 0.09);
				const t0 = Math.max(tipStart, leaf.t1) + range(0, 0.06) * branchEnd;
				pieces.push({ foot: tip, d: cd, length: cl, r0: cr * 0.8, r1: cr, point: 2.8, t0, t1: t0 + branchEnd * range(0.1, 0.16), thin0: 1, glow: 1 });
			}
		}
		const end = Math.max(...pieces.map((p) => p.t1));
		for (const p of pieces) { p.t0 /= end; p.t1 /= end; }
		if (k.down) for (const p of pieces) { p.foot = [p.foot[0], -p.foot[1], p.foot[2]]; p.d = [p.d[0], -p.d[1], p.d[2]]; }
		return pieces;
	}

	const api = { zetaHalf, hardyZ, RiemannCurve, ORBITS, integrateOrbit, juliaField, contours, treePlan, makeRng };
	if (typeof module === 'object' && module.exports) module.exports = api;
	else root.VJMath = api;
})(typeof window !== 'undefined' ? window : globalThis);
