/* Newspeak VJ: oscilloscope visuals for a wall.
 *
 * Every scene draws into a Beam: an ordered list of points the electron beam
 * visits. The renderer draws each segment as a Gaussian beam whose brightness is
 * inversely proportional to how fast the beam moved, accumulates it into a
 * fading buffer (phosphor persistence), and adds a bloom.
 */
'use strict';
(() => {
	// ───────────────────────── utilities ─────────────────────────
	const TAU = Math.PI * 2;
	const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
	const lerp = (a, b, t) => a + (b - a) * t;
	const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
	const uid = () => Math.random().toString(36).slice(2, 10);
	const $ = (s) => document.querySelector(s);

	function h(tag, attrs, ...kids) {
		const el = document.createElement(tag);
		for (const [k, v] of Object.entries(attrs || {})) {
			if (v == null || v === false) continue;
			if (k === 'class') el.className = v;
			else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
			else el.setAttribute(k, v === true ? '' : v);
		}
		for (const c of kids.flat()) {
			if (c == null || c === false) continue;
			el.append(c.nodeType ? c : document.createTextNode(String(c)));
		}
		return el;
	}

	// ───────────────────────── the beam ─────────────────────────
	// Points are (x, y, on). The segment that ends at a point is lit with
	// intensity `on`; on = 0 means the beam jumped there blanked.
	class Beam {
		constructor() {
			this.data = new Float32Array(3 * 8192);
			this.n = 0;
			this.step = 0.008; // max segment length for straight lines (constant beam speed)
			this.cue = 1;
			this.corner = 0; // extra samples at the end of each straight line (bright vertices)
		}
		reset() { this.n = 0; this.cue = 1; }
		ensure(k) {
			const need = (this.n + k) * 3;
			if (need <= this.data.length) return;
			let c = this.data.length;
			while (c < need) c *= 2;
			const d = new Float32Array(c);
			d.set(this.data.subarray(0, this.n * 3));
			this.data = d;
		}
		push(x, y, on) {
			if (this.n * 3 + 3 > this.data.length) this.ensure(1);
			const i = this.n * 3;
			this.data[i] = x; this.data[i + 1] = y; this.data[i + 2] = on;
			this.n++;
		}
		moveTo(x, y, cue = 1) {
			this.cue = cue;
			if (this.n) {
				const i = this.n * 3 - 3;
				if (Math.abs(this.data[i] - x) < 1e-7 && Math.abs(this.data[i + 1] - y) < 1e-7) return;
			}
			this.push(x, y, 0);
		}
		// straight line at constant beam speed (uniform brightness)
		lineTo(x, y, on = 1) {
			if (!this.n) { this.push(x, y, 0); this.cue = on; return; }
			const i = this.n * 3 - 3, x0 = this.data[i], y0 = this.data[i + 1], c0 = this.cue;
			const dx = x - x0, dy = y - y0;
			const k = Math.max(1, Math.ceil(Math.hypot(dx, dy) / this.step));
			this.ensure(k + this.corner);
			for (let j = 1; j <= k; j++) {
				const f = j / k;
				this.push(x0 + dx * f, y0 + dy * f, c0 + (on - c0) * f);
			}
			for (let j = 0; j < this.corner; j++) this.push(x, y, on); // the beam lingers at the corner
			this.cue = on;
		}
		// one sample of a parametric curve: the beam's speed (and so brightness) is the curve's own
		point(x, y, on = 1) { this.push(x, y, on); }
		dwell(k, on = 1) {
			if (!this.n) return;
			const i = this.n * 3 - 3, x = this.data[i], y = this.data[i + 1];
			for (let j = 0; j < k; j++) this.push(x, y, on);
		}
		poly(pts, tf, on = 1) {
			if (!pts.length) return;
			let p = tf ? tf(pts[0][0], pts[0][1]) : pts[0];
			this.moveTo(p[0], p[1]);
			for (let i = 1; i < pts.length; i++) {
				p = tf ? tf(pts[i][0], pts[i][1]) : pts[i];
				this.lineTo(p[0], p[1], on);
			}
		}
	}

	// Blend two beams point-by-point (resampled by index): the beam "melts" from one shape to the next.
	function morph(out, A, B, u) {
		const N = Math.min(60000, Math.max(A.n, B.n, 2));
		out.reset();
		out.ensure(N);
		const a = A.data, b = B.data;
		for (let i = 0; i < N; i++) {
			const f = i / (N - 1);
			let ax = 0, ay = 0, ao = 0, bx = 0, by = 0, bo = 0;
			if (A.n) {
				const p = f * (A.n - 1), k = Math.floor(p), r = p - k, k2 = Math.min(k + 1, A.n - 1);
				ax = lerp(a[k * 3], a[k2 * 3], r); ay = lerp(a[k * 3 + 1], a[k2 * 3 + 1], r); ao = a[k2 * 3 + 2];
			}
			if (B.n) {
				const p = f * (B.n - 1), k = Math.floor(p), r = p - k, k2 = Math.min(k + 1, B.n - 1);
				bx = lerp(b[k * 3], b[k2 * 3], r); by = lerp(b[k * 3 + 1], b[k2 * 3 + 1], r); bo = b[k2 * 3 + 2];
			}
			if (!A.n) { ax = bx; ay = by; }
			if (!B.n) { bx = ax; by = ay; }
			out.push(lerp(ax, bx, u), lerp(ay, by, u), lerp(ao, bo, u));
		}
	}

	// ───────────────────────── geometry helpers ─────────────────────────
	function rotator(ax, ay, az) {
		const sx = Math.sin(ax), cx = Math.cos(ax), sy = Math.sin(ay), cy = Math.cos(ay), sz = Math.sin(az), cz = Math.cos(az);
		return (x, y, z, out) => {
			const y1 = y * cx - z * sx, z1 = y * sx + z * cx;
			const x2 = x * cy + z1 * sy, z2 = -x * sy + z1 * cy;
			out[0] = x2 * cz - y1 * sz; out[1] = x2 * sz + y1 * cz; out[2] = z2;
			return out;
		};
	}
	const DIST = 4;
	const persp = (v, size) => { const s = (size * DIST) / (DIST - v[2]); v[0] *= s; v[1] *= s; return v; };
	const depthCue = (z) => 0.35 + 0.65 * clamp((z + 1) / 2, 0, 1);

	// Turn an edge list into as few continuous strokes as possible.
	function chainEdges(verts, edges) {
		const adj = verts.map(() => []);
		edges.forEach(([a, b], k) => { adj[a].push(k); adj[b].push(k); });
		const used = new Uint8Array(edges.length);
		const free = (v) => adj[v].some((k) => !used[k]);
		const chains = [];
		let left = edges.length, cur = 0;
		const d2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
		while (left) {
			let best = -1, bd = Infinity;
			for (let v = 0; v < verts.length; v++) {
				if (!free(v)) continue;
				// prefer odd-degree vertices: chains starting there come out longer
				const odd = adj[v].filter((k) => !used[k]).length % 2 ? 0 : 1e-3;
				const d = d2(verts[v], verts[cur]) + odd;
				if (d < bd) { bd = d; best = v; }
			}
			let v = best;
			const chain = [v];
			for (;;) {
				const k = adj[v].find((k) => !used[k]);
				if (k === undefined) break;
				used[k] = 1; left--;
				v = edges[k][0] === v ? edges[k][1] : edges[k][0];
				chain.push(v);
			}
			chains.push(chain);
			cur = v;
		}
		return chains;
	}

	function edgesByMinDistance(verts) {
		let min = Infinity;
		for (let i = 0; i < verts.length; i++)
			for (let j = i + 1; j < verts.length; j++) min = Math.min(min, Math.hypot(...verts[i].map((c, k) => c - verts[j][k])));
		const edges = [];
		for (let i = 0; i < verts.length; i++)
			for (let j = i + 1; j < verts.length; j++)
				if (Math.hypot(...verts[i].map((c, k) => c - verts[j][k])) < min * 1.01) edges.push([i, j]);
		return edges;
	}

	const PHI = (1 + Math.sqrt(5)) / 2;
	const POLYHEDRA = {
		tetrahedron: () => [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]],
		cube: () => { const v = []; for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) v.push([x, y, z]); return v; },
		octahedron: () => [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]],
		icosahedron: () => {
			const v = [];
			for (const a of [-1, 1]) for (const b of [-PHI, PHI]) v.push([0, a, b], [a, b, 0], [b, 0, a]);
			return v;
		},
		dodecahedron: () => {
			const v = [];
			for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) v.push([x, y, z]);
			for (const a of [-1 / PHI, 1 / PHI]) for (const b of [-PHI, PHI]) v.push([0, a, b], [a, b, 0], [b, 0, a]);
			return v;
		}
	};
	const geoCache = new Map();
	function polyGeometry(name) {
		const key = 'poly:' + name;
		if (!geoCache.has(key)) {
			let verts = (POLYHEDRA[name] || POLYHEDRA.cube)();
			const r = Math.max(...verts.map((v) => Math.hypot(...v)));
			verts = verts.map((v) => v.map((c) => c / r));
			geoCache.set(key, { verts, chains: chainEdges(verts, edgesByMinDistance(verts)) });
		}
		return geoCache.get(key);
	}

	function mengerGeometry(level) {
		const key = 'menger:' + level;
		if (geoCache.has(key)) return geoCache.get(key);
		const n = 3 ** level, cubes = [];
		(function rec(x, y, z, size, l) {
			if (l === 0) { cubes.push([x, y, z]); return; }
			const s = size / 3;
			for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) {
				if ((i === 1) + (j === 1) + (k === 1) >= 2) continue;
				rec(x + i * s, y + j * s, z + k * s, s, l - 1);
			}
		})(0, 0, 0, n, level);
		const vid = new Map(), verts = [], eset = new Set(), edges = [];
		const V = (x, y, z) => {
			const k = x + ',' + y + ',' + z;
			if (!vid.has(k)) { vid.set(k, verts.length); verts.push([((x / n) * 2 - 1) / Math.sqrt(3), ((y / n) * 2 - 1) / Math.sqrt(3), ((z / n) * 2 - 1) / Math.sqrt(3)]); }
			return vid.get(k);
		};
		for (const [x, y, z] of cubes) {
			for (let axis = 0; axis < 3; axis++) for (let b = 0; b < 4; b++) {
				const o = [0, 0, 0], u = (b & 1) ? 1 : 0, w = (b & 2) ? 1 : 0;
				const others = [0, 1, 2].filter((a) => a !== axis);
				o[others[0]] = u; o[others[1]] = w;
				const e = [...o]; e[axis] = 1;
				const a = V(x + o[0], y + o[1], z + o[2]), c = V(x + e[0], y + e[1], z + e[2]);
				const k = a < c ? a + '-' + c : c + '-' + a;
				if (!eset.has(k)) { eset.add(k); edges.push([a, c]); }
			}
		}
		const g = { verts, chains: chainEdges(verts, edges) };
		geoCache.set(key, g);
		return g;
	}

	function drawWire(beam, g, rot, size) {
		const v = [0, 0, 0];
		for (const chain of g.chains) {
			chain.forEach((idx, i) => {
				const p = g.verts[idx];
				persp(rot(p[0], p[1], p[2], v), size);
				const cue = depthCue(v[2]);
				if (i === 0) beam.moveTo(v[0], v[1], cue);
				else beam.lineTo(v[0], v[1], cue);
			});
		}
	}

	// Sierpiński arrowhead curve: one continuous stroke that draws the triangle.
	function arrowhead(level) {
		const key = 'arrow:' + level;
		if (geoCache.has(key)) return geoCache.get(key);
		let s = 'A';
		for (let i = 0; i < level; i++) s = s.replace(/[AB]/g, (c) => (c === 'A' ? 'B-A-B' : 'A+B+A'));
		let x = 0, y = 0, a = level % 2 ? Math.PI / 3 : 0;
		const pts = [[0, 0]];
		for (const c of s) {
			if (c === '+') a += Math.PI / 3;
			else if (c === '-') a -= Math.PI / 3;
			else { x += Math.cos(a); y += Math.sin(a); pts.push([x, y]); }
		}
		let mx = 0, my = 0;
		for (const p of pts) { mx += p[0]; my += p[1]; }
		mx /= pts.length; my /= pts.length;
		let r = 0;
		for (const p of pts) r = Math.max(r, Math.hypot(p[0] - mx, p[1] - my));
		const out = pts.map((p) => [(p[0] - mx) / r, (p[1] - my) / r]);
		geoCache.set(key, out);
		return out;
	}

	// ───────────────────────── vector font ─────────────────────────
	// Single-stroke glyphs on a 4×6 grid (y up). "|" separates strokes.
	const FONT_SRC = {
		A: '0,0 0,4 2,6 4,4 4,0|0,3 4,3', B: '0,0 0,6 3,6 4,5 4,4 3,3 0,3|3,3 4,2 4,1 3,0 0,0',
		C: '4,1 3,0 1,0 0,1 0,5 1,6 3,6 4,5', D: '0,0 0,6 2,6 4,4 4,2 2,0 0,0', E: '4,0 0,0 0,6 4,6|0,3 3,3',
		F: '0,0 0,6 4,6|0,3 3,3', G: '4,5 3,6 1,6 0,5 0,1 1,0 3,0 4,1 4,3 2,3', H: '0,0 0,6|4,0 4,6|0,3 4,3',
		I: '1,0 3,0|2,0 2,6|1,6 3,6', J: '0,1 1,0 3,0 4,1 4,6', K: '0,0 0,6|4,6 0,3 4,0', L: '0,6 0,0 4,0',
		M: '0,0 0,6 2,3 4,6 4,0', N: '0,0 0,6 4,0 4,6', O: '1,0 0,1 0,5 1,6 3,6 4,5 4,1 3,0 1,0',
		P: '0,0 0,6 3,6 4,5 4,4 3,3 0,3', Q: '1,0 0,1 0,5 1,6 3,6 4,5 4,1 3,0 1,0|2,2 4,0',
		R: '0,0 0,6 3,6 4,5 4,4 3,3 0,3|2,3 4,0', S: '4,5 3,6 1,6 0,5 0,4 1,3 3,3 4,2 4,1 3,0 1,0 0,1',
		T: '0,6 4,6|2,6 2,0', U: '0,6 0,1 1,0 3,0 4,1 4,6', V: '0,6 2,0 4,6', W: '0,6 1,0 2,3 3,0 4,6',
		X: '0,0 4,6|0,6 4,0', Y: '0,6 2,3 4,6|2,3 2,0', Z: '0,6 4,6 0,0 4,0',
		0: '1,0 0,1 0,5 1,6 3,6 4,5 4,1 3,0 1,0|0,1 4,5', 1: '1,5 2,6 2,0|1,0 3,0', 2: '0,5 1,6 3,6 4,5 4,4 0,0 4,0',
		3: '0,5 1,6 3,6 4,5 4,4 3,3 1,3|3,3 4,2 4,1 3,0 1,0 0,1', 4: '3,0 3,6 0,2 4,2', 5: '4,6 0,6 0,3 3,3 4,2 4,1 3,0 0,0',
		6: '4,5 3,6 1,6 0,5 0,1 1,0 3,0 4,1 4,2 3,3 0,3', 7: '0,6 4,6 1,0',
		8: '1,3 0,4 0,5 1,6 3,6 4,5 4,4 3,3 1,3 0,2 0,1 1,0 3,0 4,1 4,2 3,3', 9: '4,3 1,3 0,4 0,5 1,6 3,6 4,5 4,1 3,0 1,0 0,1',
		'.': '2,0 2.35,0.35 2,0.7 1.65,0.35 2,0', ',': '2,0.5 1.5,-1', '!': '2,6 2,2|2,0 2.35,0.35 2,0.7 1.65,0.35 2,0', '?': '0,5 1,6 3,6 4,5 4,4 2,3 2,2|2,0 2.35,0.35 2,0.7 1.65,0.35 2,0',
		':': '2,3.8 2.35,4.1499999999999995 2,4.5 1.65,4.1499999999999995 2,3.8|2,1 2.35,1.35 2,1.7 1.65,1.35 2,1', ';': '2,3.8 2.35,4.1499999999999995 2,4.5 1.65,4.1499999999999995 2,3.8|2,1 1.5,-0.5', '-': '1,3 3,3', '+': '1,3 3,3|2,2 2,4', '=': '1,2 3,2|1,4 3,4',
		"'": '2,6 2,5', '"': '1.5,6 1.5,5|2.5,6 2.5,5', '/': '0,0 4,6', '\\': '0,6 4,0', '(': '3,6 2,5 2,1 3,0', ')': '1,6 2,5 2,1 1,0',
		'[': '3,6 2,6 2,0 3,0', ']': '1,6 2,6 2,0 1,0', '<': '3,5 1,3 3,1', '>': '1,5 3,3 1,1', _: '0,0 4,0',
		'*': '2,1 2,5|0.5,2 3.5,4|0.5,4 3.5,2', '#': '1,0 1,6|3,0 3,6|0,2 4,2|0,4 4,4',
		'&': '4,0 1,4 1,5 2,6 3,5 3,4 0,1.5 0,1 1,0 2,0 4,2', '@': '3,2 3,4 1,4 1,2 3,2 4,2 4,5 3,6 1,6 0,5 0,1 1,0 4,0',
		'£': '4,5 3,6 2,6 1,5 1,0 4,0|0,3 3,3', $: '4,5 3,6 1,6 0,5 0,4 1,3 3,3 4,2 4,1 3,0 1,0 0,1|2,7 2,-1', '%': '0,0 4,6|0,6 0,5|4,1 4,0',
		'·': '2,2.65 2.35,3.0 2,3.3499999999999996 1.65,3.0 2,2.65'
	};
	const FONT = {};
	for (const [ch, src] of Object.entries(FONT_SRC))
		FONT[ch] = src.split('|').map((s) => s.trim().split(/\s+/).map((p) => p.split(',').map(Number)));

	function layoutLine(str) {
		let x = 0;
		const strokes = [];
		for (const ch of str.toUpperCase()) {
			const g = FONT[ch];
			if (g) for (const st of g) strokes.push(st.map(([a, b]) => [a + x, b]));
			x += 6;
		}
		return { strokes, width: Math.max(0, x - 2) };
	}
	function expandText(s) {
		const d = new Date(), pad = (n) => String(n).padStart(2, '0');
		return s
			.replace(/\{time\}/gi, `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`)
			.replace(/\{hm\}/gi, `${pad(d.getHours())}:${pad(d.getMinutes())}`)
			.replace(/\{date\}/gi, d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }));
	}

	// ───────────────────────── logos ─────────────────────────
	const BUILTIN_LOGOS = window.VJ_LOGOS || [];
	const logoCache = new Map();
	const allLogos = () => [...BUILTIN_LOGOS, ...(config.logos || [])];
	function getLogo(id) {
		const all = allLogos();
		const L = all.find((l) => l.id === id) || all[0];
		if (!L) return null;
		let P = logoCache.get(L.id);
		if (!P) {
			const paths = L.paths.map((arr) => Float32Array.from(arr, (v) => v / 1000));
			let total = 0;
			for (const f of paths) for (let i = 2; i < f.length; i += 2) total += Math.hypot(f[i] - f[i - 2], f[i + 1] - f[i - 1]);
			P = { paths, total };
			logoCache.set(L.id, P);
		}
		return P;
	}

	// ───────────────────────── cached maths for scenes ─────────────────────────
	let zetaCurveCache = null;
	const zetaCurve = () => zetaCurveCache || (zetaCurveCache = new VJMath.RiemannCurve());
	const orbitCache = new Map();
	function orbitData(key) {
		if (!orbitCache.has(key)) {
			const o = VJMath.integrateOrbit(key);
			let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
			for (let i = 0; i < o.pos.length; i += 2) { x0 = Math.min(x0, o.pos[i]); x1 = Math.max(x1, o.pos[i]); y0 = Math.min(y0, o.pos[i + 1]); y1 = Math.max(y1, o.pos[i + 1]); }
			orbitCache.set(key, { ...o, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, hw: Math.max(1e-6, (x1 - x0) / 2), hh: Math.max(1e-6, (y1 - y0) / 2) });
		}
		return orbitCache.get(key);
	}
	const treeCache = new Map();
	function treeData(seed, p) {
		const { levels, spread, bushy, lift, width, roots } = p;
		const key = [seed, levels, spread, bushy, lift, width, roots].join();
		if (!treeCache.has(key)) {
			if (treeCache.size > 6) treeCache.delete(treeCache.keys().next().value);
			const pieces = VJMath.treePlan({ seed, levels, spread, bushy, lift, width });
			const rootPieces = roots ? VJMath.treePlan({ seed: seed + 1, levels: Math.max(2, levels - 2), spread, bushy, down: true, stem: 0.3, width: width * 1.2, lift: 0.1 }) : null;
			let top = 0, bottom = 0, reach = 0;
			for (const pc of [...pieces, ...(rootPieces || [])]) {
				const e = [pc.foot[0] + pc.d[0] * pc.length, pc.foot[1] + pc.d[1] * pc.length, pc.foot[2] + pc.d[2] * pc.length];
				top = Math.max(top, e[1]); bottom = Math.min(bottom, e[1]); reach = Math.max(reach, Math.hypot(e[0], e[2]));
			}
			treeCache.set(key, { pieces, roots: rootPieces, oy: (top + bottom) / 2, S: Math.max((top - bottom) / 2, reach) * 1.05, reach });
		}
		return treeCache.get(key);
	}

	// ───────────────────────── scenes ─────────────────────────
	// Each scene type: params (schema for the editor), summary (playlist label), and
	// create(params) → { render(beam, ctx) }. Params are read live, so edits show at once.
	const R = (k, label, min, max, def, step = 0.01, extra = {}) => ({ k, label, type: 'range', min, max, def, step, ...extra });
	const I = (k, label, min, max, def, extra = {}) => ({ k, label, type: 'int', min, max, def, ...extra });
	const SEL = (k, label, options, def, extra = {}) => ({ k, label, type: 'select', options, def, ...extra });
	const SIZE = R('size', 'Size', 0.2, 1.4, 0.85);

	const SCENES = {
		logo: {
			label: 'Logo',
			params: [
				SEL('logo', 'Logo', () => allLogos().map((l) => [l.id, l.name]), 'newspeak'),
				R('size', 'Size', 0.2, 1.4, 0.95),
				R('drawOn', 'Draw-on time', 0, 20, 6, 0.5, { help: 'Seconds the beam takes to write the logo; 0 shows it at once.' }),
				R('spin', 'Spin', 0, 1.5, 0),
				R('wobble', 'Wobble', 0, 1, 0.15)
			],
			summary: (p) => (allLogos().find((l) => l.id === p.logo) || { name: '?' }).name,
			create: (p) => ({
				render(beam, c) {
					const L = getLogo(p.logo);
					if (!L) return;
					const th = c.t * p.spin * 0.8, cs = Math.cos(th), sn = Math.sin(th), wob = p.wobble * 0.03, t = c.t;
					const out = [0, 0];
					const tf = (x, y) => {
						x *= p.size; y *= p.size;
						if (wob) { const x0 = x; x += wob * Math.sin(y * 7 + t * 2.3); y += wob * Math.sin(x0 * 6 + t * 1.7); }
						const s = DIST / (DIST - x * sn);
						out[0] = x * cs * s; out[1] = y * s;
						return out;
					};
					let budget = p.drawOn > 0 && c.t < p.drawOn ? easeInOut(c.t / p.drawOn) * L.total : Infinity;
					for (const f of L.paths) {
						let q = tf(f[0], f[1]);
						beam.moveTo(q[0], q[1]);
						for (let i = 2; i < f.length; i += 2) {
							const len = Math.hypot(f[i] - f[i - 2], f[i + 1] - f[i - 1]);
							if (budget < len) {
								const r = budget / len;
								q = tf(lerp(f[i - 2], f[i], r), lerp(f[i - 1], f[i + 1], r));
								beam.lineTo(q[0], q[1]);
								beam.dwell(10);
								return;
							}
							budget -= len;
							q = tf(f[i], f[i + 1]);
							beam.lineTo(q[0], q[1]);
						}
					}
				}
			})
		},

		lissajous: {
			label: 'Lissajous',
			params: [I('a', 'X frequency', 1, 9, 3), I('b', 'Y frequency', 1, 9, 2), R('drift', 'Phase drift', 0, 2, 0.35), SIZE],
			summary: (p) => `${p.a}:${p.b}`,
			create: (p) => ({
				render(beam, c) {
					const N = 2400, ph = c.t * p.drift;
					for (let i = 0; i <= N; i++) {
						const s = (i / N) * TAU, x = Math.sin(p.a * s + ph) * p.size, y = Math.sin(p.b * s) * p.size;
						if (i) beam.point(x, y); else beam.moveTo(x, y);
					}
				}
			})
		},

		harmonograph: {
			label: 'Harmonograph',
			params: [
				SEL('ratio', 'Ratio', ['2:3', '3:4', '1:2', '1:3', '2:5', '3:5', '4:5'], '2:3'),
				R('detune', 'Detune', 0, 0.05, 0.012, 0.001), R('decay', 'Decay', 0.008, 0.08, 0.025, 0.001),
				R('speed', 'Speed', 0, 2, 0.4), SIZE
			],
			summary: (p) => p.ratio,
			create: (p) => ({
				render(beam, c) {
					const [r1, r2] = p.ratio.split(':').map(Number);
					const N = 6000, S = 1.8 / p.decay, ph = c.t * p.speed, dt = p.detune * (1 + 0.5 * Math.sin(c.t * 0.07));
					for (let i = 0; i <= N; i++) {
						const s = (i / N) * S, e = Math.exp(-p.decay * s) * 0.5 * p.size;
						const x = e * (Math.sin(r1 * s + ph) + Math.sin((r2 + dt) * s + ph * 0.31));
						const y = e * (Math.sin(r2 * s + ph * 0.7) + Math.sin((r1 + dt * 0.7) * s + 1.3));
						if (i) beam.point(x, y); else beam.moveTo(x, y);
					}
				}
			})
		},

		spirograph: {
			label: 'Spirograph',
			params: [I('lobes', 'Lobes', 3, 13, 7), I('loops', 'Loops', 1, 6, 3), R('pen', 'Pen offset', 0.1, 1.6, 0.9), R('speed', 'Rotation', 0, 1, 0.12), SIZE],
			summary: (p) => `${p.lobes}/${p.loops}`,
			create: (p) => ({
				render(beam, c) {
					let q = p.loops, n = p.lobes;
					while (n % q === 0 && q > 1) q--; // keep the ratio closed and interesting
					const r = q / n, d = p.pen * r * (1 + 0.35 * Math.sin(c.t * 0.25)), k = (1 - r) / r;
					const norm = p.size / (1 - r + d), rot = c.t * p.speed, cr = Math.cos(rot), sr = Math.sin(rot);
					const N = 900 * q;
					for (let i = 0; i <= N; i++) {
						const s = (i / N) * TAU * q;
						const x = ((1 - r) * Math.cos(s) + d * Math.cos(k * s)) * norm, y = ((1 - r) * Math.sin(s) - d * Math.sin(k * s)) * norm;
						const X = x * cr - y * sr, Y = x * sr + y * cr;
						if (i) beam.point(X, Y); else beam.moveTo(X, Y);
					}
				}
			})
		},

		sierpinski: {
			label: 'Sierpiński triangle',
			params: [I('level', 'Depth', 1, 8, 6), R('speed', 'Rotation', 0, 1, 0.1), R('breathe', 'Breathe', 0, 0.4, 0.08), SIZE],
			summary: (p) => `depth ${p.level}`,
			create: (p) => ({
				render(beam, c) {
					const pts = arrowhead(p.level), a = c.t * p.speed, ca = Math.cos(a), sa = Math.sin(a);
					const s = p.size * (1 + p.breathe * Math.sin(c.t * 0.8)), out = [0, 0];
					beam.poly(pts, (x, y) => { out[0] = (x * ca - y * sa) * s; out[1] = (x * sa + y * ca) * s; return out; });
				}
			})
		},

		menger: {
			label: 'Menger sponge',
			params: [I('level', 'Depth', 1, 2, 1), R('speed', 'Spin', 0, 1.5, 0.35), R('tilt', 'Tilt', 0, 1.2, 0.5), SIZE],
			summary: (p) => `depth ${p.level}`,
			create: (p) => ({
				render(beam, c) {
					const g = mengerGeometry(p.level), t = c.t * p.speed;
					drawWire(beam, g, rotator(p.tilt + 0.2 * Math.sin(t * 0.5), t, 0.1 * Math.sin(t * 0.3)), p.size);
				}
			})
		},

		polyhedron: {
			label: 'Polyhedron',
			params: [SEL('shape', 'Shape', Object.keys(POLYHEDRA), 'icosahedron'), R('speed', 'Spin', 0, 1.5, 0.4), R('tilt', 'Tilt', 0, 1.2, 0.4), SIZE],
			summary: (p) => p.shape,
			create: (p) => ({
				render(beam, c) {
					const t = c.t * p.speed;
					drawWire(beam, polyGeometry(p.shape), rotator(p.tilt + 0.3 * Math.sin(t * 0.4), t, 0.2 * Math.sin(t * 0.23)), p.size);
				}
			})
		},

		torusknot: {
			label: 'Torus knot',
			params: [I('p', 'Windings P', 1, 9, 3), I('q', 'Windings Q', 1, 13, 7), R('speed', 'Spin', 0, 1.5, 0.3), SIZE],
			summary: (p) => `${p.p},${p.q}`,
			create: (p) => ({
				render(beam, c) {
					const t = c.t * p.speed, rot = rotator(0.6 + 0.4 * Math.sin(t * 0.5), t, 0), v = [0, 0, 0];
					const N = 3000;
					for (let i = 0; i <= N; i++) {
						const s = (i / N) * TAU, r = (Math.cos(p.q * s) + 2) / 3;
						persp(rot(r * Math.cos(p.p * s), r * Math.sin(p.p * s), -Math.sin(p.q * s) / 3, v), p.size);
						if (i) beam.point(v[0], v[1], depthCue(v[2])); else beam.moveTo(v[0], v[1]);
					}
				}
			})
		},

		text: {
			label: 'Text',
			params: [
				{ k: 'text', label: 'Text', type: 'text', def: 'NEWSPEAK HOUSE', help: 'New line for multiple lines. {hm} = clock, {time} = clock with seconds, {date} = today.' },
				SEL('mode', 'Mode', [['static', 'Static'], ['scroll', 'Scroll']], 'static'),
				R('size', 'Size', 0.05, 1, 0.3), R('speed', 'Scroll speed', 0.1, 3, 0.7), R('wave', 'Wave', 0, 0.4, 0)
			],
			summary: (p) => JSON.stringify((p.text || '').split('\n')[0].slice(0, 22)),
			create: (p) => ({
				render(beam, c) {
					const lines = expandText(p.text || '').split('\n').map((s) => s.trim());
					const out = [0, 0];
					const wave = (x, y) => [x, y + p.wave * Math.sin(x * 2.2 + c.t * 3)];
					if (p.mode === 'scroll') {
						const L = layoutLine(lines.filter(Boolean).join('   ·   '));
						const u = p.size / 6, total = L.width * u, span = 2 * c.xmax;
						const off = c.xmax - ((c.t * p.speed) % (total + span));
						for (const st of L.strokes) {
							const x0 = off + st[0][0] * u;
							if (x0 < -c.xmax - 5 * u || x0 > c.xmax + 5 * u) continue;
							beam.poly(st, (x, y) => { const w = wave(off + x * u, (y - 3) * u); out[0] = w[0]; out[1] = w[1]; return out; });
						}
						return;
					}
					const Ls = lines.map(layoutLine), maxw = Math.max(1, ...Ls.map((l) => l.width)), lineH = 10;
					let u = p.size / 6;
					if (maxw * u > c.xmax * 1.8) u = (c.xmax * 1.8) / maxw;
					let H = (Ls.length * lineH - 4) * u;
					if (H > c.ymax * 1.7) { u *= (c.ymax * 1.7) / H; H = c.ymax * 1.7; }
					Ls.forEach((L, i) => {
						const x0 = (-L.width * u) / 2, y0 = H / 2 - 6 * u - i * lineH * u;
						for (const st of L.strokes) beam.poly(st, (x, y) => { const w = wave(x0 + x * u, y0 + y * u); out[0] = w[0]; out[1] = w[1]; return out; });
					});
				}
			})
		},

		julia: {
			label: 'Julia set',
			params: [
				SEL('c', 'Constant', [['wander', 'Wandering (animated)'], ['dendrite', 'Dendrite'], ['rabbit', 'Douady rabbit'], ['sanmarco', 'San Marco'], ['siegel', 'Siegel disc'], ['galaxy', 'Spiral galaxy'], ['dragon', 'Dragon']], 'wander'),
				SEL('style', 'Style', [['contours', 'Contour lines'], ['dust', 'Point dust']], 'contours'),
				I('levels', 'Contour lines', 2, 10, 6), R('speed', 'Wander speed', 0, 1, 0.12), R('zoom', 'Zoom', 0.5, 3, 1), R('spin', 'Spin', 0, 0.5, 0.03)
			],
			summary: (p) => p.c,
			create: (p) => {
				let field = null;
				return {
					render(beam, c) {
						const C = { dendrite: [0, 1], rabbit: [-0.123, 0.745], sanmarco: [-0.75, 0], siegel: [-0.391, -0.587], galaxy: [-0.8, 0.156], dragon: [-0.835, -0.2321] }[p.c];
						let cx, cy;
						if (C) { cx = C[0] + 0.004 * Math.sin(c.t * 0.7); cy = C[1] + 0.004 * Math.cos(c.t * 0.5); }
						else { const a = 1.9 + c.t * p.speed * 0.35; cx = 0.7885 * Math.cos(a); cy = 0.7885 * Math.sin(a); }
						const k = 1.25 / p.zoom, rot = c.t * p.spin, cr = Math.cos(rot), sr = Math.sin(rot);
						const put = (x, y, first, on) => { const X = x * cr - y * sr, Y = x * sr + y * cr; if (first) beam.moveTo(X, Y, on); else beam.lineTo(X, Y, on); };
						if (p.style === 'dust') {
							let x = 1, y = 0;
							for (let i = 0; i < 5000; i++) { // inverse iteration: z → ±√(z − c)
								const ax = x - cx, ay = y - cy, r = Math.hypot(ax, ay), sx = Math.sqrt((r + ax) / 2) * (Math.random() < 0.5 ? -1 : 1);
								const sy = (ay < 0 ? -1 : 1) * Math.sqrt(Math.max(0, (r - ax) / 2)) * Math.sign(sx);
								x = sx; y = sy;
								if (i < 30) continue;
								put(x / k, y / k, true, 1); put(x / k + 0.003, y / k, false, 1);
							}
							return;
						}
						// smooth escape-time field over the visible area, drawn as contour lines (outer dim, inner bright)
						const R = Math.hypot(c.xmax, c.ymax), cell = 0.022, GW = Math.ceil((2 * R) / cell) + 1, GH = GW;
						if (!field || field.length < GW * GH) field = new Float32Array(GW * GH);
						const MAXI = 60;
						VJMath.juliaField(cx, cy, GW, GH, -R * k, -R * k, cell * k, cell * k, MAXI, field);
						const L = p.levels;
						for (let l = 0; l < L; l++) {
							const level = 3.2 * Math.pow((MAXI * 0.7) / 3.2, L > 1 ? l / (L - 1) : 1), on = 0.3 + 0.7 * (L > 1 ? l / (L - 1) : 1);
							VJMath.contours(field, GW, GH, level, (xs, ys, n) => {
								for (let i = 0; i < n; i++) put(-R + xs[i] * cell, -R + ys[i] * cell, i === 0, on);
							});
						}
					}
				};
			}
		},

		riemann: {
			label: 'Riemann ζ curve',
			params: [R('speed', 'Pace', 0.2, 3, 1), R('tail', 'Tail (loops)', 0.5, 6, 2.5), R('size', 'Size', 0.3, 1.2, 0.95)],
			summary: () => 'ζ(½ + it)',
			// After Night Factor's loading screen: ζ(½ + it), turned a quarter turn, drawing itself at a steady pace
			// through the zeros, its tail a few loops long and fading, the view easing to take in the tail.
			create: (p) => {
				const BASE = [-1.1, 1.1, -1.7, 1.8], box = BASE.slice(), boxV = [0, 0, 0, 0], ZOOM = 1.2;
				let s = 0, hi = 0, lo = 0, zi = 0, pulse = 0;
				return {
					render(beam, c) {
						const C = zetaCurve(), SPEED = (C.firstLoop / 3.2) * p.speed, TAIL = C.firstLoop * p.tail;
						const { xs, ys, len } = C;
						s += c.dt * SPEED;
						while (len[len.length - 1] < s + SPEED * 3.2) C.extend();
						while (hi < len.length - 2 && len[hi + 1] <= s) hi++;
						while (lo < hi && len[lo] < s - TAIL) lo++;
						while (zi < C.zeros.length && C.zeros[zi] <= hi) { zi++; pulse = 1; }
						pulse *= Math.exp(-c.dt * 5);
						const span = len[hi + 1] - len[hi], f = span > 0 ? Math.min(1, (s - len[hi]) / span) : 0;
						const head = [xs[hi] + (xs[hi + 1] - xs[hi]) * f, ys[hi] + (ys[hi + 1] - ys[hi]) * f];
						const seen = BASE.slice();
						for (let q = lo; q < len.length && len[q] <= s + SPEED * 3; q++) {
							if (xs[q] < seen[0]) seen[0] = xs[q]; if (xs[q] > seen[1]) seen[1] = xs[q];
							if (ys[q] < seen[2]) seen[2] = ys[q]; if (ys[q] > seen[3]) seen[3] = ys[q];
						}
						const half = Math.max(-seen[0], seen[1]), want = [-half, half, seen[2], seen[3]];
						for (let q = 0; q < 4; q++) {
							const to = want[q] + (q % 2 ? 0.15 : -0.15) * (want[q] !== BASE[q]);
							boxV[q] += ((to - box[q]) * ZOOM * ZOOM - 2 * ZOOM * boxV[q]) * c.dt;
							box[q] += boxV[q] * c.dt;
						}
						const sc = p.size * Math.min((1.8 * c.xmax) / (box[1] - box[0]), (1.8 * c.ymax) / (box[3] - box[2]));
						const oy = -((box[2] + box[3]) / 2) * sc;
						const fade = (q) => Math.pow(Math.max(0, 1 - (s - len[q]) / TAIL), 1.4);
						beam.moveTo(xs[lo] * sc, ys[lo] * sc + oy, fade(lo));
						for (let q = lo + 1; q <= hi; q++) beam.lineTo(xs[q] * sc, ys[q] * sc + oy, fade(q));
						beam.lineTo(head[0] * sc, head[1] * sc + oy, 1);
						beam.dwell(6 + Math.round(pulse * 18));
					}
				};
			}
		},

		threebody: {
			label: 'Three-body orbit',
			params: [
				SEL('orbit', 'Orbit', () => Object.entries(VJMath.ORBITS).map(([k, o]) => [k, o.name]), 'figure8'),
				R('period', 'Seconds per orbit', 2, 60, 9, 0.5), R('trail', 'Trail', 0.05, 1, 0.3), R('ghost', 'Whole path', 0, 0.5, 0.1), SIZE
			],
			summary: (p) => (VJMath.ORBITS[p.orbit] || {}).name || p.orbit,
			create: (p) => ({
				render(beam, c) {
					const o = orbitData(p.orbit), M = o.M, P = o.pos;
					const sc = p.size * Math.min((c.xmax * 0.95) / o.hw, (c.ymax * 0.95) / o.hh);
					const X = (k, b) => (P[k * 6 + b * 2] - o.cx) * sc, Y = (k, b) => (P[k * 6 + b * 2 + 1] - o.cy) * sc;
					if (p.ghost > 0) { // the whole orbit, faint (each body traces the same curve or its own)
						for (let b = 0; b < 3; b++) {
							beam.moveTo(X(0, b), Y(0, b), p.ghost);
							for (let k = 8; k <= M; k += 8) beam.point(X(k % M, b), Y(k % M, b), p.ghost);
						}
					}
					const now = ((c.t / p.period) % 1) * M, n = Math.max(2, Math.floor(p.trail * M));
					for (let b = 0; b < 3; b++) {
						for (let i = 0; i <= n; i++) {
							const k = (Math.floor(now) - n + i + 2 * M) % M, on = Math.pow(i / n, 1.6);
							if (i === 0) beam.moveTo(X(k, b), Y(k, b), on); else beam.point(X(k, b), Y(k, b), Math.max(on, 0.02));
						}
						beam.dwell(10);
					}
				}
			})
		},

		tree: {
			label: 'Crystal tree',
			params: [
				I('levels', 'Levels', 3, 7, 5), R('grow', 'Growing time', 3, 40, 14, 0.5), R('hold', 'Hold time', 0, 30, 8, 0.5),
				R('spread', 'Fork angle', 0.1, 1.4, 0.95), R('bushy', 'Three-way forks', 0, 1, 0.75), R('lift', 'Turning up', 0, 1, 0.15),
				R('width', 'Width', 0.5, 4, 3, 0.05), R('spin', 'Turn', 0, 0.6, 0.12),
				{ k: 'roots', label: 'Roots', type: 'bool', def: true }, SIZE
			],
			summary: (p) => `${p.levels} levels`,
			// After Night Factor's crystal trees: a shoot rises, each branch pushes out once its parent's tip has passed its
			// fork, its growing end glowing; crystal points come last. Then it holds, fades, and a new one grows.
			create: (p) => ({
				render(beam, c) {
					const FALL = 2.5, cycle = p.grow + p.hold + FALL, n = Math.floor(c.t / cycle), u = c.t - n * cycle;
					const T = treeData(n * 7919 + 13, p);
					const g = clamp(u / p.grow, 0, 1), fade = u > p.grow + p.hold ? 1 - (u - p.grow - p.hold) / FALL : 1;
					const rot = rotator(-0.18, c.t * p.spin + n, 0), v = [0, 0, 0], w = [0, 0, 0];
					const S = p.size / T.S, oy = T.oy;
					const proj = (q, out) => { rot(q[0] * S, (q[1] - oy) * S, q[2] * S, out); return persp(out, 1); };
					// the ground: a faint ellipse
					for (let i = 0; i <= 64; i++) {
						proj([Math.cos((i / 64) * TAU) * T.reach * 1.1, 0, Math.sin((i / 64) * TAU) * T.reach * 1.1], v);
						if (i) beam.lineTo(v[0], v[1], 0.18 * fade); else beam.moveTo(v[0], v[1], 0.18 * fade);
					}
					const drawSet = (pieces, gg, mute) => {
						for (const pc of pieces) {
							const sp = clamp((gg - pc.t0) / (pc.t1 - pc.t0), 0, 1);
							if (sp <= 0) continue;
							const thick = pc.thin0 + (1 - pc.thin0) * clamp((gg - pc.t0) / Math.max(1e-3, 1 - pc.t0), 0, 1);
							const Lp = pc.length * sp, tipL = Math.max(0, Lp - Math.min(Lp, pc.r1 * pc.point));
							const foot = proj(pc.foot, [0, 0, 0]), neck = proj([pc.foot[0] + pc.d[0] * tipL, pc.foot[1] + pc.d[1] * tipL, pc.foot[2] + pc.d[2] * tipL], [0, 0, 0]);
							const tip = proj([pc.foot[0] + pc.d[0] * Lp, pc.foot[1] + pc.d[1] * Lp, pc.foot[2] + pc.d[2] * Lp], w);
							const on = depthCue((foot[2] + tip[2]) / 2) * fade * mute * (pc.glow ? 1.25 : 1);
							let nx = -(tip[1] - foot[1]), ny = tip[0] - foot[0];
							const nl = Math.hypot(nx, ny) || 1; nx /= nl; ny /= nl;
							const r0 = pc.r0 * thick * S * 1.3, r1 = pc.r1 * thick * S * 1.3;
							if (r0 > 0.0045 || pc.glow) { // a faceted shard: two sides and a point
								beam.moveTo(foot[0] + nx * r0, foot[1] + ny * r0, on);
								beam.lineTo(neck[0] + nx * r1, neck[1] + ny * r1, on);
								beam.lineTo(tip[0], tip[1], on);
								beam.lineTo(neck[0] - nx * r1, neck[1] - ny * r1, on);
								beam.lineTo(foot[0] - nx * r0, foot[1] - ny * r0, on);
							} else {
								beam.moveTo(foot[0], foot[1], on);
								beam.lineTo(tip[0], tip[1], on);
							}
							if (sp < 1) beam.dwell(4, 1); // the growing end glows
						}
					};
					if (T.roots) drawSet(T.roots, clamp(g + 0.15, 0, 1), 0.45); // roots: muted, a little ahead
					drawSet(T.pieces, g, 1);
				}
			})
		},

		waveform: {
			label: 'Audio scope',
			params: [
				SEL('mode', 'Mode', [['trace', 'Trace (time)'], ['phase', 'Phase portrait'], ['xy', 'Stereo XY']], 'phase'),
				R('gain', 'Gain', 0.2, 4, 1), I('lag', 'Phase lag', 1, 400, 37)
			],
			summary: (p) => p.mode,
			create: (p) => ({
				render(beam, c) {
					const a = c.audio;
					let L = a.waveL, Rr = a.waveR;
					if (!a.active) { // no microphone: a slowly evolving synthetic signal
						L = synthL; Rr = synthR;
						for (let i = 0; i < L.length; i++) {
							const s = i / 48000, t = c.t;
							L[i] = 0.5 * Math.sin(TAU * 110 * s + t) + 0.3 * Math.sin(TAU * 165.4 * s + t * 0.7) + 0.15 * Math.sin(TAU * 441 * s - t * 1.3);
							Rr[i] = 0.5 * Math.sin(TAU * 110.2 * s + 2 * t) + 0.3 * Math.sin(TAU * 220.5 * s) + 0.15 * Math.sin(TAU * 330 * s + t);
						}
					}
					const g = p.gain * (a.active ? a.autoGain : 0.85);
					const N = L.length;
					if (p.mode === 'trace') {
						let start = 0;
						for (let i = 1; i < N / 2; i++) if (L[i - 1] < 0 && L[i] >= 0) { start = i; break; }
						const M = N / 2, W = c.xmax * 0.95;
						for (let i = 0; i < M; i++) {
							const x = -W + (2 * W * i) / (M - 1), y = clamp(L[start + i] * g * 0.8, -1.05, 1.05);
							if (i) beam.point(x, y); else beam.moveTo(x, y);
						}
					} else {
						const lag = p.mode === 'phase' ? p.lag : 0, src2 = p.mode === 'phase' ? L : Rr;
						for (let i = 0; i + lag < N; i++) {
							const x = clamp(L[i] * g, -1.1, 1.1), y = clamp(src2[i + lag] * g, -1.1, 1.1);
							if (i) beam.point(x, y); else beam.moveTo(x, y);
						}
					}
				}
			})
		}
	};
	const synthL = new Float32Array(2048), synthR = new Float32Array(2048);

	// ───────────────────────── renderer (WebGL2) ─────────────────────────
	const FS_VERT = `#version 300 es
out vec2 v_uv;
void main(){ vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2)); v_uv=p; gl_Position=vec4(p*2.0-1.0,0.0,1.0); }`;

	const SEG_VERT = `#version 300 es
layout(location=0) in vec2 a_corner;
layout(location=1) in vec3 a_p0;
layout(location=2) in vec3 a_p1;
uniform vec2 u_scale; uniform float u_r, u_blank;
out vec2 v_local; out float v_len; out float v_on;
void main(){
	vec2 a=a_p0.xy, b=a_p1.xy, d=b-a; float len=length(d);
	vec2 dir = len>1e-7 ? d/len : vec2(1.0,0.0);
	vec2 nrm = vec2(-dir.y,dir.x);
	float along = mix(-u_r, len+u_r, a_corner.x);
	float side = a_corner.y*u_r;
	v_local=vec2(along,side); v_len=len; v_on=a_p1.z;
	gl_Position=vec4((a+dir*along+nrm*side)*u_scale,0.0,1.0);
	if(a_p1.z<=0.0 && u_blank<=0.0) gl_Position=vec4(2.0,2.0,2.0,1.0); // blanked jump: draw nothing at all
}`;

	const SEG_FRAG = `#version 300 es
precision highp float;
in vec2 v_local; in float v_len; in float v_on;
uniform float u_sigma, u_energy, u_blank, u_avg;
out vec4 o;
float erf_(float x){ float s=sign(x), a=abs(x); float t=1.0+(0.278393+(0.230389+0.078108*(a*a))*a)*a; t*=t; return s-s/(t*t); }
void main(){
	float on = v_on;
	if(on<=0.0){ on = u_blank*v_len/u_avg; }   // blanked retrace: faint line of uniform brightness
	if(on<=0.0) discard;
	float s=u_sigma, x=v_local.x, y=v_local.y, I;
	if(v_len < s*0.2){ I = exp(-(x*x+y*y)/(2.0*s*s))/(6.2831853*s*s); }
	else { float k=0.70710678/s; I = exp(-y*y/(2.0*s*s))/(2.5066283*s) * 0.5*(erf_((v_len-x)*k)+erf_(x*k))/v_len; }
	o = vec4(I*u_energy*on,0.0,0.0,0.0);
}`;

	const FADE_FRAG = `#version 300 es
precision mediump float; out vec4 o; void main(){ o=vec4(0.0); }`;

	const DOWN_FRAG = `#version 300 es
precision highp float; in vec2 v_uv; uniform sampler2D u_tex; uniform vec2 u_texel; out vec4 o;
void main(){ vec2 t=u_texel;
	o=0.25*(texture(u_tex,v_uv+vec2(-t.x,-t.y))+texture(u_tex,v_uv+vec2(t.x,-t.y))+texture(u_tex,v_uv+vec2(-t.x,t.y))+texture(u_tex,v_uv+vec2(t.x,t.y))); }`;

	const BLUR_FRAG = `#version 300 es
precision highp float; in vec2 v_uv; uniform sampler2D u_tex; uniform vec2 u_dir; out vec4 o;
void main(){
	vec4 c=texture(u_tex,v_uv)*0.2270270;
	c+=(texture(u_tex,v_uv+u_dir*1.3846154)+texture(u_tex,v_uv-u_dir*1.3846154))*0.3162162;
	c+=(texture(u_tex,v_uv+u_dir*3.2307692)+texture(u_tex,v_uv-u_dir*3.2307692))*0.0702703;
	o=c; }`;

	const COMP_FRAG = `#version 300 es
precision highp float;
uniform sampler2D u_accum, u_a, u_b;
uniform vec3 u_color; uniform float u_glow, u_master, u_grat, u_k; uniform vec4 u_region; uniform vec2 u_res;
out vec4 o;
void main(){
	vec2 uv=gl_FragCoord.xy/u_res;
	float v=texture(u_accum,uv).r;
	float g=texture(u_a,uv).r*0.8+texture(u_b,uv).r*0.7;
	float e=(v+g*u_glow*0.6)*u_master;
	vec3 col=1.0-exp(-e*u_color*1.4);
	if(u_grat>0.0){
		float ppu=u_k*u_region.w*0.5;
		vec2 p=(gl_FragCoord.xy-(u_region.xy+u_region.zw*0.5))/ppu;
		float xm=floor(u_region.z/(2.0*ppu)/0.25)*0.25;
		float inside=step(abs(p.y),1.0+1.0/ppu)*step(abs(p.x),xm+1.0/ppu);
		vec2 dd=abs(fract(p/0.25+0.5)-0.5)*0.25*ppu;
		float grid=max(1.0-smoothstep(0.35,1.1,dd.x),1.0-smoothstep(0.35,1.1,dd.y));
		vec2 td=abs(fract(p/0.05+0.5)-0.5)*0.05*ppu;
		float tick=max((1.0-smoothstep(0.35,1.1,td.x))*step(abs(p.y)*ppu,5.0),(1.0-smoothstep(0.35,1.1,td.y))*step(abs(p.x)*ppu,5.0));
		col+=u_color*0.09*u_grat*inside*max(grid,tick)*u_master;
	}
	o=vec4(col,1.0);
}`;

	// the built-in colours: named after real CRT phosphors (the shader treats each as a per-channel gain)
	const PHOSPHORS = {
		p31: [0.18, 1.0, 0.32], p1: [0.1, 1.0, 0.15], p7: [0.25, 0.55, 1.0], p3: [1.0, 0.55, 0.08], p4: [0.8, 0.85, 1.0], red: [1.0, 0.12, 0.08]
	};
	const PHOSPHOR_NAMES = [['p31', 'P31 green'], ['p1', 'P1 green'], ['p7', 'P7 blue'], ['p4', 'P4 white'], ['p3', 'P3 amber'], ['red', 'Red']];
	const isHex = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
	// a colour is a preset key or a custom '#rrggbb'; customs are scaled so the strongest channel is full,
	// so a dark pick changes the hue, not the brightness
	function rgbOf(key) {
		if (PHOSPHORS[key]) return PHOSPHORS[key];
		if (isHex(key)) {
			const c = [1, 3, 5].map((i) => parseInt(key.slice(i, i + 2), 16) / 255), m = Math.max(...c);
			if (m > 0.02) return c.map((v) => v / m);
		}
		return PHOSPHORS.p31;
	}
	const cssOf = (key) => `rgb(${rgbOf(key).map((v) => Math.round(v * 255)).join(',')})`;

	class Renderer {
		constructor(canvas) {
			const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
			if (!gl) throw new Error('This browser does not support WebGL2, which the oscilloscope needs.');
			this.gl = gl; this.canvas = canvas;
			this.hdr = !!gl.getExtension('EXT_color_buffer_float');
			gl.getExtension('EXT_float_blend');
			this.pSeg = this.program(SEG_VERT, SEG_FRAG);
			this.pFade = this.program(FS_VERT, FADE_FRAG);
			this.pDown = this.program(FS_VERT, DOWN_FRAG);
			this.pBlur = this.program(FS_VERT, BLUR_FRAG);
			this.pComp = this.program(FS_VERT, COMP_FRAG);
			this.vao = gl.createVertexArray();
			gl.bindVertexArray(this.vao);
			const quad = gl.createBuffer();
			gl.bindBuffer(gl.ARRAY_BUFFER, quad);
			gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, -1, 1, -1, 0, 1, 1, 1]), gl.STATIC_DRAW);
			gl.enableVertexAttribArray(0);
			gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
			this.inst = gl.createBuffer();
			gl.bindBuffer(gl.ARRAY_BUFFER, this.inst);
			gl.enableVertexAttribArray(1);
			gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 12, 0);
			gl.vertexAttribDivisor(1, 1);
			gl.enableVertexAttribArray(2);
			gl.vertexAttribPointer(2, 3, gl.FLOAT, false, 12, 12);
			gl.vertexAttribDivisor(2, 1);
			gl.bindVertexArray(null);
			this.emptyVao = gl.createVertexArray();
			this.w = this.h = 0;
		}
		program(vs, fs) {
			const gl = this.gl;
			const sh = (type, src) => {
				const s = gl.createShader(type);
				gl.shaderSource(s, src);
				gl.compileShader(s);
				if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
				return s;
			};
			const p = gl.createProgram();
			gl.attachShader(p, sh(gl.VERTEX_SHADER, vs));
			gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
			gl.linkProgram(p);
			if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
			const u = {};
			const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
			for (let i = 0; i < n; i++) { const name = gl.getActiveUniform(p, i).name; u[name] = gl.getUniformLocation(p, name); }
			return { p, u };
		}
		target(w, h) {
			const gl = this.gl, tex = gl.createTexture();
			gl.bindTexture(gl.TEXTURE_2D, tex);
			if (this.hdr) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
			else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
			for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]])
				gl.texParameteri(gl.TEXTURE_2D, k, v);
			const fb = gl.createFramebuffer();
			gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
			gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
			gl.clearColor(0, 0, 0, 0);
			gl.clear(gl.COLOR_BUFFER_BIT);
			return { tex, fb, w, h };
		}
		resize(w, h) {
			if (w === this.w && h === this.h) return;
			const gl = this.gl;
			for (const t of [this.accum, this.a0, this.a1, this.b0, this.b1]) if (t) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); }
			this.w = w; this.h = h;
			this.accum = this.target(w, h);
			const aw = Math.max(1, Math.ceil(w / 4)), ah = Math.max(1, Math.ceil(h / 4));
			this.a0 = this.target(aw, ah); this.a1 = this.target(aw, ah);
			const bw = Math.max(1, Math.ceil(aw / 4)), bh = Math.max(1, Math.ceil(ah / 4));
			this.b0 = this.target(bw, bh); this.b1 = this.target(bw, bh);
		}
		static scaleFor(region) { return region.w >= region.h ? 0.92 : (0.92 * region.w) / region.h; }
		static extents(region) { const k = Renderer.scaleFor(region); return { xmax: region.w / (k * region.h), ymax: 1 / k }; }
		pass(prog, dst, src, uniforms) {
			const gl = this.gl;
			gl.useProgram(prog.p);
			gl.bindFramebuffer(gl.FRAMEBUFFER, dst ? dst.fb : null);
			gl.viewport(0, 0, dst ? dst.w : this.w, dst ? dst.h : this.h);
			if (src) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, src.tex); gl.uniform1i(prog.u.u_tex, 0); }
			uniforms && uniforms(prog.u);
			gl.drawArrays(gl.TRIANGLES, 0, 3);
		}
		draw(beam, look, region, dt, master) { // look: the frame's tuning, with avg, scale and rgb filled in
			const gl = this.gl;
			gl.bindVertexArray(this.emptyVao);
			// 1. phosphor decay
			const d = look.persistence > 0 ? Math.pow(look.persistence, dt * 60) : 0;
			gl.enable(gl.BLEND);
			gl.blendFunc(gl.ZERO, gl.CONSTANT_ALPHA);
			gl.blendColor(0, 0, 0, d);
			this.pass(this.pFade, this.accum);
			// 2. beam segments
			if (beam.n > 1) {
				const a = beam.data, avg = look.avg;
				const k = Renderer.scaleFor(region), sigma = 0.0032 * look.beam;
				const energy = look.brightness * sigma * 2.5066 * avg * (1 - d) * look.scale;
				gl.useProgram(this.pSeg.p);
				gl.bindFramebuffer(gl.FRAMEBUFFER, this.accum.fb);
				gl.viewport(region.x, region.y, region.w, region.h);
				gl.blendFunc(gl.ONE, gl.ONE);
				const u = this.pSeg.u;
				gl.uniform2f(u.u_scale, (k * region.h) / region.w, k);
				gl.uniform1f(u.u_r, sigma * 3.5);
				gl.uniform1f(u.u_sigma, sigma);
				gl.uniform1f(u.u_energy, energy);
				gl.uniform1f(u.u_blank, look.blanking);
				gl.uniform1f(u.u_avg, avg);
				gl.bindVertexArray(this.vao);
				gl.bindBuffer(gl.ARRAY_BUFFER, this.inst);
				gl.bufferData(gl.ARRAY_BUFFER, a.subarray(0, beam.n * 3), gl.STREAM_DRAW);
				gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, beam.n - 1);
				gl.bindVertexArray(this.emptyVao);
			}
			gl.disable(gl.BLEND);
			// 3. bloom
			this.pass(this.pDown, this.a0, this.accum, (u) => gl.uniform2f(u.u_texel, 1 / this.w, 1 / this.h));
			this.pass(this.pBlur, this.a1, this.a0, (u) => gl.uniform2f(u.u_dir, 1 / this.a0.w, 0));
			this.pass(this.pBlur, this.a0, this.a1, (u) => gl.uniform2f(u.u_dir, 0, 1 / this.a0.h));
			this.pass(this.pDown, this.b0, this.a0, (u) => gl.uniform2f(u.u_texel, 1 / this.a0.w, 1 / this.a0.h));
			for (let i = 0; i < 2; i++) {
				this.pass(this.pBlur, this.b1, this.b0, (u) => gl.uniform2f(u.u_dir, 1 / this.b0.w, 0));
				this.pass(this.pBlur, this.b0, this.b1, (u) => gl.uniform2f(u.u_dir, 0, 1 / this.b0.h));
			}
			// 4. composite
			const pc = this.pComp;
			gl.useProgram(pc.p);
			[this.accum, this.a0, this.b0].forEach((t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t.tex); });
			gl.uniform1i(pc.u.u_accum, 0); gl.uniform1i(pc.u.u_a, 1); gl.uniform1i(pc.u.u_b, 2);
			gl.uniform3fv(pc.u.u_color, look.rgb);
			gl.uniform1f(pc.u.u_glow, look.glow);
			gl.uniform1f(pc.u.u_master, master);
			gl.uniform1f(pc.u.u_grat, look.graticule ? 1 : 0);
			gl.uniform1f(pc.u.u_k, Renderer.scaleFor(region));
			gl.uniform4f(pc.u.u_region, region.x, region.y, region.w, region.h);
			gl.uniform2f(pc.u.u_res, this.w, this.h);
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			gl.viewport(0, 0, this.w, this.h);
			gl.drawArrays(gl.TRIANGLES, 0, 3);
			gl.activeTexture(gl.TEXTURE0);
		}
	}

	// ───────────────────────── the beam in time ─────────────────────────
	// A real beam takes time to draw. At a beam speed (points a second, like an audio DAC) a cursor walks
	// round the scene's points, carrying on each frame where it stopped; each point is dimmed by how long
	// before the end of the frame it was drawn, so busy drawings show the beam sweeping through them.
	// The amplifier: a second-order low-pass on the beam's position (rounded corners, overshoot, ringing,
	// visible jumps). "Instant" draws the whole drawing every frame, as before.
	class Scanner {
		constructor() { this.out = new Beam(); this.cursor = 0; this.carry = 0; this.fx = 0; this.fy = 0; this.vx = 0; this.vy = 0; }
		process(src, L, dt) {
			const s = src.data, n = src.n, out = this.out;
			let sum = 0, cnt = 0; // the average lit segment sets how bright a line is
			for (let i = 1; i < n; i++) {
				if (s[i * 3 + 2] <= 0) continue;
				sum += Math.hypot(s[i * 3] - s[i * 3 - 3], s[i * 3 + 1] - s[i * 3 - 2]);
				cnt++;
			}
			L.avg = cnt ? Math.max(sum / cnt, 1e-4) : src.step;
			L.scale = 1;
			const rate = Number(L.rate) || 0;
			const w = L.bandwidth >= 25 ? 0 : Math.min(1, (TAU * L.bandwidth * 1000) / (rate || 48000)), w2 = w * w, damp = w / Math.max(0.3, L.ringing);
			const step = (x, y) => {
				if (!w) { this.fx = x; this.fy = y; return; }
				this.vx += w2 * (x - this.fx) - damp * this.vx; this.vy += w2 * (y - this.fy) - damp * this.vy;
				this.fx += this.vx; this.fy += this.vy;
			};
			out.reset();
			if (n < 2) return out;
			if (!rate) {
				if (!w) return src;
				this.fx = s[0]; this.fy = s[1]; this.vx = this.vy = 0;
				out.ensure(n);
				for (let i = 0; i < n; i++) { step(s[i * 3], s[i * 3 + 1]); out.push(this.fx, this.fy, s[i * 3 + 2]); }
				return out;
			}
			this.carry += rate * dt;
			const S = Math.min(Math.floor(this.carry), 120000);
			this.carry -= Math.floor(this.carry);
			if (S < 1) return out;
			// the decay over this frame, so a point drawn early in it has already faded a little by its end
			// (point k of S is drawn at (k + 1) / S of the way through the frame and keeps d^(1 − that) of its light)
			const d = Math.max(0.02, L.persistence > 0 ? Math.pow(L.persistence, dt * 60) : 0), r = Math.pow(d, -1 / S);
			let wt = Math.pow(d, (S - 1) / S);
			out.ensure(S + 1);
			out.push(this.fx, this.fy, 0); // where the beam was at the end of the last frame
			let c = Math.floor(this.cursor) % n;
			for (let k = 0; k < S; k++) {
				step(s[c * 3], s[c * 3 + 1]);
				out.push(this.fx, this.fy, s[c * 3 + 2] * wt);
				wt *= r;
				if (++c >= n) c = 0;
			}
			this.cursor = c;
			// Energy per point: "auto" keeps every scene as bright as instant mode (n/S); dimming makes a drawing
			// with more points dimmer, as on a real scope, where each spot is revisited less often.
			// (and points drawn earlier in the frame have partly faded by its end: make up the average loss)
			const kept = d < 0.999 ? (1 - d) / -Math.log(d) : 1;
			L.scale = ((n / S) * Math.min(2, Math.pow(2000 / n, L.dimming))) / kept;
			return out;
		}
	}

	// ───────────────────────── microphone ─────────────────────────
	const audio = {
		active: false, level: 0, bass: 0, mid: 0, high: 0, beat: 0, kick: 1, autoGain: 1,
		waveL: new Float32Array(2048), waveR: new Float32Array(2048),
		peaks: { bass: 0.1, mid: 0.1, high: 0.1 }, bassAvg: 0, lastBeat: 0, wavePeak: 0.05,
		async start() {
			if (this.ctx) return;
			const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
			const ctx = new AudioContext();
			const src = ctx.createMediaStreamSource(stream);
			const mk = () => { const a = ctx.createAnalyser(); a.fftSize = 2048; a.smoothingTimeConstant = 0.5; return a; };
			this.an = mk(); src.connect(this.an);
			const split = ctx.createChannelSplitter(2);
			src.connect(split);
			this.anL = mk(); this.anR = mk();
			split.connect(this.anL, 0); split.connect(this.anR, 1);
			this.freq = new Uint8Array(this.an.frequencyBinCount);
			this.ctx = ctx; this.stream = stream; this.active = true;
			if (ctx.state === 'suspended') await ctx.resume();
		},
		update(dt, now) {
			if (!this.active) { this.bass = this.mid = this.high = this.level = 0; this.beat *= Math.exp(-dt * 6); return; }
			this.anL.getFloatTimeDomainData(this.waveL);
			this.anR.getFloatTimeDomainData(this.waveR);
			this.an.getByteFrequencyData(this.freq);
			const hz = this.ctx.sampleRate / this.an.fftSize;
			const band = (lo, hi) => {
				const a = Math.max(1, Math.floor(lo / hz)), b = Math.min(this.freq.length - 1, Math.ceil(hi / hz));
				let s = 0;
				for (let i = a; i <= b; i++) s += this.freq[i];
				return s / ((b - a + 1) * 255);
			};
			const raw = { bass: band(25, 160), mid: band(160, 2000), high: band(2000, 9000) };
			for (const k of ['bass', 'mid', 'high']) {
				this.peaks[k] = Math.max(this.peaks[k] * Math.exp(-dt * 0.15), raw[k], 0.04);
				const v = raw[k] / this.peaks[k];
				this[k] = v > this[k] ? lerp(this[k], v, 0.6) : lerp(this[k], v, 1 - Math.exp(-dt * 8));
			}
			let pk = 0, ss = 0;
			for (const v of this.waveL) { pk = Math.max(pk, Math.abs(v)); ss += v * v; }
			this.level = Math.sqrt(ss / this.waveL.length);
			this.wavePeak = Math.max(this.wavePeak * Math.exp(-dt * 0.5), pk, 0.01);
			this.autoGain = config.audio.autogain ? 0.9 / this.wavePeak : 1;
			// beat: bass well above its recent average
			this.bassAvg = lerp(this.bassAvg, raw.bass, 1 - Math.exp(-dt * 1.5));
			if (raw.bass > this.bassAvg * 1.3 + 0.03 && now - this.lastBeat > 0.28) { this.beat = 1; this.lastBeat = now; this.kick = -this.kick; }
			else this.beat *= Math.exp(-dt * 6);
		}
	};

	// s is the master sensitivity (a scene can tune its own); A holds the global amount of each effect
	function applyAudio(beam, t, s, A) {
		const sc = 1 + s * (0.16 * A.swell * audio.bass + 0.2 * A.pulse * audio.beat);
		const rot = s * (0.09 * A.twist * audio.beat * audio.kick + 0.02 * A.sway * Math.sin(t * 0.5) * audio.mid);
		const jit = s * 0.01 * A.shimmer * audio.high * audio.high;
		const c = Math.cos(rot) * sc, sn = Math.sin(rot) * sc, a = beam.data;
		for (let i = 0; i < beam.n; i++) {
			const x = a[i * 3], y = a[i * 3 + 1];
			a[i * 3] = x * c - y * sn + (Math.random() - 0.5) * jit;
			a[i * 3 + 1] = x * sn + y * c + (Math.random() - 0.5) * jit;
		}
	}

	// ───────────────────────── tracing uploads ─────────────────────────
	function rdp(pts, eps) {
		if (pts.length < 3) return pts.slice();
		const keep = new Uint8Array(pts.length);
		keep[0] = keep[pts.length - 1] = 1;
		const stack = [[0, pts.length - 1]];
		while (stack.length) {
			const [a, b] = stack.pop();
			const [ax, ay] = pts[a], [bx, by] = pts[b], dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy);
			let md = -1, mi = -1;
			for (let i = a + 1; i < b; i++) {
				const d = L > 1e-9 ? Math.abs(dy * (pts[i][0] - ax) - dx * (pts[i][1] - ay)) / L : Math.hypot(pts[i][0] - ax, pts[i][1] - ay);
				if (d > md) { md = d; mi = i; }
			}
			if (md > eps) { keep[mi] = 1; stack.push([a, mi], [mi, b]); }
		}
		return pts.filter((_, i) => keep[i]);
	}

	// Normalise to -1000..1000 (y up), simplify, and order paths to keep beam jumps short.
	function finishPaths(paths, eps) {
		let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
		for (const p of paths) for (const [x, y] of p) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
		const s = 1900 / Math.max(x1 - x0, y1 - y0, 1e-9), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
		let ps = paths.map((p) => rdp(p.map(([x, y]) => [(x - cx) * s, -(y - cy) * s]), eps)).filter((p) => p.length > 1);
		const ordered = [];
		let cur = [-1000, 1000];
		while (ps.length) {
			let best = Infinity, bi = 0, bj = 0;
			ps.forEach((p, i) => {
				const closed = p.length > 2 && Math.hypot(p[0][0] - p[p.length - 1][0], p[0][1] - p[p.length - 1][1]) < 1e-6;
				const cands = closed ? p.length - 1 : 1;
				for (let j = 0; j < cands; j++) { const d = (p[j][0] - cur[0]) ** 2 + (p[j][1] - cur[1]) ** 2; if (d < best) { best = d; bi = i; bj = j; } }
				if (!closed) { const j = p.length - 1, d = (p[j][0] - cur[0]) ** 2 + (p[j][1] - cur[1]) ** 2; if (d < best) { best = d; bi = i; bj = -1; } }
			});
			let p = ps.splice(bi, 1)[0];
			if (bj === -1) p = p.slice().reverse();
			else if (bj > 0) p = [...p.slice(bj, -1), ...p.slice(0, bj + 1)];
			ordered.push(p);
			cur = p[p.length - 1];
		}
		return ordered.map((p) => p.flatMap(([x, y]) => [Math.round(x), Math.round(y)]));
	}

	async function traceImage(file) {
		const url = URL.createObjectURL(file);
		const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Could not read that image')); i.src = url; });
		URL.revokeObjectURL(url);
		const sc = Math.min(1, 700 / Math.max(img.width, img.height));
		const w = Math.max(2, Math.round(img.width * sc)), hgt = Math.max(2, Math.round(img.height * sc));
		const W = w + 2, H = hgt + 2;
		const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
		const cx = cv.getContext('2d', { willReadFrequently: true });
		cx.fillStyle = '#fff'; cx.fillRect(0, 0, W, H); cx.drawImage(img, 1, 1, w, hgt);
		const px = cx.getImageData(0, 0, W, H).data;
		const lum = new Float32Array(W * H);
		let mean = 0;
		for (let i = 0; i < W * H; i++) { lum[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]; mean += lum[i]; }
		mean /= W * H;
		const invert = mean < 110; // light-on-dark artwork
		const g = new Uint8Array(W * H);
		for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const i = y * W + x; g[i] = invert ? lum[i] > 128 : lum[i] < 128; }
		// marching squares → linked contour loops
		const key = (x, y, v) => (y * (W + 1) + x) * 2 + v, pt = new Map(), adj = new Map();
		const P = (x, y, v) => { const k = key(x, y, v); if (!pt.has(k)) pt.set(k, v ? [x, y + 0.5] : [x + 0.5, y]); return k; };
		const link = (a, b) => { (adj.get(a) || adj.set(a, []).get(a)).push(b); (adj.get(b) || adj.set(b, []).get(b)).push(a); };
		for (let y = 0; y < H - 1; y++) for (let x = 0; x < W - 1; x++) {
			const c = (g[y * W + x] << 3) | (g[y * W + x + 1] << 2) | (g[(y + 1) * W + x + 1] << 1) | g[(y + 1) * W + x];
			if (!c || c === 15) continue;
			const T = () => P(x, y, 0), Rt = () => P(x + 1, y, 1), B = () => P(x, y + 1, 0), Lf = () => P(x, y, 1);
			switch (c) {
				case 1: case 14: link(Lf(), B()); break;
				case 2: case 13: link(B(), Rt()); break;
				case 3: case 12: link(Lf(), Rt()); break;
				case 4: case 11: link(T(), Rt()); break;
				case 6: case 9: link(T(), B()); break;
				case 7: case 8: link(Lf(), T()); break;
				case 5: link(T(), Rt()); link(Lf(), B()); break;
				case 10: link(Lf(), T()); link(B(), Rt()); break;
			}
		}
		const seen = new Set(), loops = [];
		for (const start of adj.keys()) {
			if (seen.has(start)) continue;
			const loop = [];
			let prev = -1, cur = start;
			while (cur !== undefined && !seen.has(cur)) {
				seen.add(cur); loop.push(pt.get(cur));
				const nb = adj.get(cur).find((n) => n !== prev && !seen.has(n));
				prev = cur; cur = nb;
			}
			if (loop.length > 6) { loop.push(loop[0]); loops.push(loop); }
		}
		if (!loops.length) throw new Error('No outlines found in that image');
		return finishPaths(loops, 2.2);
	}

	async function traceSvg(text) {
		const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
		const root = doc.documentElement;
		if (root.nodeName.toLowerCase() !== 'svg') throw new Error('That does not look like an SVG file');
		const holder = h('div', { style: 'position:absolute;left:-99999px;top:0;width:1000px;height:1000px;visibility:hidden' });
		const svg = document.importNode(root, true);
		holder.append(svg);
		document.body.append(holder);
		try {
			const els = [...svg.querySelectorAll('path,line,polyline,polygon,rect,circle,ellipse')].filter((e) => !e.closest('defs,clipPath,mask,symbol,pattern,marker'));
			let total = 0;
			const lens = els.map((e) => { let L = 0; try { L = e.getTotalLength(); } catch { /* not renderable */ } total += L; return L; });
			if (!total) throw new Error('No drawable shapes in that SVG (text must be converted to outlines)');
			const spacing = total / 8000, paths = [];
			els.forEach((e, i) => {
				const L = lens[i];
				if (!L) return;
				const m = e.getCTM() || new DOMMatrix();
				const n = Math.max(2, Math.ceil(L / spacing)), step = L / n, ms = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || 1;
				let cur = [], last = null;
				for (let j = 0; j <= n; j++) {
					const p = e.getPointAtLength(j * step), q = new DOMPoint(p.x, p.y).matrixTransform(m), xy = [q.x, q.y];
					if (last && Math.hypot(xy[0] - last[0], xy[1] - last[1]) > step * ms * 3) { if (cur.length > 1) paths.push(cur); cur = []; }
					cur.push(xy); last = xy;
				}
				if (cur.length > 1) paths.push(cur);
			});
			return finishPaths(paths, 1.5);
		} finally {
			holder.remove();
		}
	}

	// ───────────────────────── config ─────────────────────────
	const STORE = 'newspeak-vj-v1';
	const LOOK_FIELDS = [
		SEL('color', 'Phosphor', () => [...PHOSPHOR_NAMES, ...config.colors.map((c) => [c, 'Custom ' + c])], 'p31', { help: 'Add your own colours under Colours below.' }),
		R('beam', 'Beam width', 0.4, 5, 1.5, 0.05), R('brightness', 'Brightness', 0.2, 3, 1.1), R('glow', 'Glow', 0, 3, 1.1),
		R('persistence', 'Persistence', 0, 0.97, 0.82, 0.005, { help: 'How long the phosphor glows after the beam passes.' }),
		SEL('rate', 'Beam speed', [['0', 'Instant (whole drawing every frame)'], ['192000', '192,000 points/s'], ['96000', '96,000 points/s'], ['48000', '48,000 points/s (audio)'], ['24000', '24,000 points/s'], ['12000', '12,000 points/s']], '96000',
			{ help: 'How fast the beam draws. Slower, and you see it sweep through busy drawings like the roundel.' }),
		R('dimming', 'Busy scenes dimmer', 0, 1, 0.35, 0.01, { help: 'At 1 a drawing with more points is dimmer, as on a real scope; at 0 every scene is equally bright. Not used at instant speed.' }),
		R('bandwidth', 'Amplifier bandwidth', 1, 25, 25, 0.5, { fmt: (v) => (v >= 25 ? 'perfect' : v + 'k'), help: 'Below perfect, corners round off and jumps between strokes streak, like a real amplifier.' }),
		R('ringing', 'Ringing', 0.5, 4, 0.9, 0.05, { help: 'Overshoot and wobble after sharp turns (with bandwidth below perfect).' }),
		I('cornerDwell', 'Corner dwell', 0, 6, 0, { help: 'Extra beam time at each corner of straight lines: bright vertex dots.' }),
		R('blanking', 'Retrace lines', 0, 0.6, 0, 0.01, { help: 'Show the faint jumps between strokes, like a scope without blanking.' }),
		{ k: 'graticule', label: 'Graticule', type: 'bool', def: false }
	];
	const AUDIO_FIELDS = [
		{ k: 'reactive', label: 'React to sound', type: 'bool', def: false, help: 'Scenes pulse with the bass and kick on beats. Turns the microphone on when you press Play.' },
		R('sensitivity', 'Sensitivity', 0, 3, 1, 0.01, { help: 'Master amount: scales every effect below. A scene can set its own under Tune this scene.' }),
		{ k: 'autogain', label: 'Auto gain', type: 'bool', def: true },
		R('swell', 'Bass → size', 0, 3, 1, 0.01, { help: 'The drawing grows with the bass.' }),
		R('pulse', 'Beat → size', 0, 3, 1, 0.01, { help: 'A jump in size on each beat.' }),
		R('twist', 'Beat → twist', 0, 3, 1, 0.01, { help: 'A turn on each beat, alternating left and right.' }),
		R('sway', 'Mids → sway', 0, 3, 1, 0.01, { help: 'A slow rocking that follows the mid frequencies.' }),
		R('shimmer', 'Highs → shimmer', 0, 3, 1, 0.01, { help: 'The beam jitters with the treble.' })
	];
	// a global colour cycle: overrides every scene's phosphor, drifting through them all at its own pace
	const CYCLE_FIELDS = [
		{ k: 'colorCycle', label: 'Cycle phosphor colours', type: 'bool', def: false, help: 'Every scene, whatever its own phosphor, slowly drifts through all the colours in turn.' },
		R('cycleSeconds', 'Seconds per colour', 5, 600, 60, 1, { help: 'How long each colour takes to melt into the next. Separate from the scene timing.' })
	];
	const CYCLE_ORDER = ['p31', 'p1', 'p7', 'p4', 'p3', 'red']; // the default cycle
	const allColors = () => [...PHOSPHOR_NAMES.map(([k]) => k), ...config.colors];
	function cycleRgb(phase) { // phase counts colours; ease so each colour lingers and the blend passes quickly
		const pick = new Set(config.look.cycleColors), list = allColors().filter((k) => pick.has(k));
		const n = list.length;
		if (!n) return null;
		const i = Math.floor(phase), f = phase - i;
		const a = rgbOf(list[i % n]), b = rgbOf(list[(i + 1) % n]);
		const u = easeInOut(f);
		return a.map((v, j) => lerp(v, b[j], u));
	}
	// what a scene can set for itself: every phosphor and beam setting, and how hard it reacts to sound
	const TUNE_FIELDS = [
		{ ...R('duration', 'Seconds on screen', 5, 300, 30, 1), from: 'playback' },
		...LOOK_FIELDS.map((d) => ({ ...d, from: 'look' })),
		{ ...AUDIO_FIELDS[1], label: 'Sound sensitivity', from: 'audio' }
	];
	function tuningOf(cfg) {
		const o = {};
		for (const d of TUNE_FIELDS) { const v = cfg && cfg.tune ? cfg.tune[d.k] : undefined; o[d.k] = v !== undefined ? v : config[d.from][d.k]; }
		o.rgb = rgbOf(o.color);
		return o;
	}
	function blendTuning(a, b, u) {
		const o = {};
		for (const d of TUNE_FIELDS) o[d.k] = d.type === 'range' || d.type === 'int' ? lerp(a[d.k], b[d.k], u) : u < 0.5 ? a[d.k] : b[d.k];
		o.rgb = a.rgb.map((v, i) => lerp(v, b.rgb[i], u));
		return o;
	}
	const PLAY_FIELDS = [R('duration', 'Seconds per scene', 5, 300, 30, 1, { help: 'How long each scene stays on screen. A scene can set its own time under Tune this scene.' }), R('transition', 'Morph time', 0, 8, 2.5, 0.1, { help: 'Seconds the beam spends melting from one scene into the next.' }), { k: 'shuffle', label: 'Shuffle', type: 'bool', def: false }];
	const defaultsOf = (fields) => Object.fromEntries(fields.map((f) => [f.k, f.def]));

	function normScene(s) {
		const def = SCENES[s && s.type];
		if (!def) return null;
		const params = {};
		for (const d of def.params) params[d.k] = s.params && s.params[d.k] !== undefined ? s.params[d.k] : d.def;
		const tune = {};
		for (const d of TUNE_FIELDS) if (s.tune && s.tune[d.k] !== undefined) tune[d.k] = s.tune[d.k];
		return { id: s.id || uid(), type: s.type, params, tune };
	}
	function defaultConfig(logos = []) {
		const S = (type, _seconds, params) => normScene({ type, params }); // (the seconds are the playlist's, not the scene's)
		return {
			version: 1,
			look: { ...defaultsOf(LOOK_FIELDS), ...defaultsOf(CYCLE_FIELDS), cycleColors: [...CYCLE_ORDER] },
			colors: [],
			audio: defaultsOf(AUDIO_FIELDS),
			playback: defaultsOf(PLAY_FIELDS),
			logos,
			scenes: [
				S('logo', 40, { logo: 'newspeak' }),
				S('lissajous', 25, { a: 3, b: 2 }),
				S('sierpinski', 25, {}),
				S('menger', 30, {}),
				S('text', 30, { text: 'NEWSPEAK HOUSE\nLONDON COLLEGE OF POLITICAL TECHNOLOGY', mode: 'scroll', size: 0.32, wave: 0.12 }),
				S('harmonograph', 30, {}),
				S('torusknot', 25, {}),
				S('logo', 30, { logo: 'newspeak-book', spin: 0.5, drawOn: 4 }),
				S('spirograph', 25, {}),
				S('polyhedron', 20, { shape: 'icosahedron' }),
				S('text', 20, { text: '{hm}', size: 0.6 }),
				S('logo', 30, { logo: 'ctfg', drawOn: 5 }),
				S('riemann', 40, {}),
				S('julia', 30, {}),
				S('threebody', 27, { orbit: 'figure8' }),
				S('tree', 24, {}),
				S('threebody', 30, { orbit: 'butterfly', period: 7 }),
				S('logo', 20, { logo: 'ctfg-mark', spin: 0.6, size: 0.7, drawOn: 2 }),
				S('waveform', 25, { mode: 'phase' })
			]
		};
	}
	function loadConfig() {
		try {
			const raw = JSON.parse(localStorage.getItem(STORE));
			if (raw && raw.version === 1) return sanitize(raw);
		} catch { /* fall through to defaults */ }
		return defaultConfig();
	}
	function sanitize(raw) {
		const d = defaultConfig();
		const logos = Array.isArray(raw.logos) ? raw.logos.filter((l) => l && l.id && Array.isArray(l.paths)) : [];
		const scenes = Array.isArray(raw.scenes) ? raw.scenes.map(normScene).filter(Boolean) : d.scenes;
		const colors = Array.isArray(raw.colors) ? [...new Set(raw.colors.filter(isHex).map((c) => c.toLowerCase()))] : [];
		const look = { ...d.look, ...(raw.look || {}) };
		const known = new Set([...PHOSPHOR_NAMES.map(([k]) => k), ...colors]);
		look.cycleColors = Array.isArray(look.cycleColors) ? look.cycleColors.filter((k) => known.has(k)) : [...CYCLE_ORDER];
		return {
			version: 1,
			look,
			colors,
			audio: { ...d.audio, ...(raw.audio || {}) },
			playback: { ...d.playback, ...(raw.playback || {}) },
			logos,
			scenes
		};
	}
	let config = loadConfig();
	let saveTimer = 0;
	function save() {
		clearTimeout(saveTimer);
		saveTimer = setTimeout(() => {
			try { localStorage.setItem(STORE, JSON.stringify(config)); }
			catch { toast('Could not save: browser storage is full'); }
		}, 250);
	}

	// ───────────────────────── player ─────────────────────────
	const canvas = $('#scope'), panel = $('#panel');
	let renderer;
	try { renderer = new Renderer(canvas); }
	catch (e) { const f = $('#fatal'); f.hidden = false; f.textContent = e.message; panel.remove(); return; }

	const beamA = new Beam(), beamB = new Beam(), beamM = new Beam(), scanner = new Scanner();
	const st = { cyclePhase: 0, mode: 'admin', sel: 0, index: 0, cur: null, next: null, transStart: 0, transDur: 0, hold: false, blackout: false, master: 1, now: 0 };
	const FALLBACK = normScene({ type: 'lissajous', params: {} });

	function instantiate(cfg) { return { cfg, inst: SCENES[cfg.type].create(cfg.params), start: st.now }; }
	function show(index, trans) {
		const cfg = config.scenes[index] || FALLBACK;
		st.index = index;
		if (st.next) st.cur = st.next, st.next = null;
		const it = instantiate(cfg);
		if (st.cur && trans > 0) { st.next = it; st.transStart = st.now; st.transDur = trans; }
		else st.cur = it;
	}
	function nextIndex(dir = 1) {
		const n = config.scenes.length;
		if (!n) return 0;
		if (config.playback.shuffle && n > 2 && dir > 0) {
			let i;
			do i = Math.floor(Math.random() * n); while (i === st.index);
			return i;
		}
		return (st.index + dir + n) % n;
	}

	function renderScene(it, beam, ctx) {
		beam.reset();
		try { it.inst.render(beam, { ...ctx, t: st.now - it.start }); }
		catch (e) { console.error('Scene failed', it.cfg.type, e); beam.reset(); }
	}

	function region() {
		const W = canvas.width, H = canvas.height, dpr = W / Math.max(1, innerWidth);
		if (st.mode === 'admin') {
			const r = panel.getBoundingClientRect();
			if (r.width < innerWidth * 0.75) return { x: 0, y: 0, w: Math.max(1, Math.round(r.left * dpr)), h: H };
			const top = Math.max(1, Math.round(r.top * dpr));
			return { x: 0, y: H - top, w: W, h: top };
		}
		return { x: 0, y: 0, w: W, h: H };
	}
	function fit() {
		const dpr = Math.min(devicePixelRatio || 1, 2);
		const w = Math.max(1, Math.round(innerWidth * dpr)), hh = Math.max(1, Math.round(innerHeight * dpr));
		if (canvas.width !== w || canvas.height !== hh) { canvas.width = w; canvas.height = hh; }
		renderer.resize(w, hh);
	}

	let last = performance.now() / 1000;
	function frame(ms) {
		const now = ms / 1000, dt = clamp(now - last, 0, 0.1);
		last = now; st.now = now;
		fit();
		audio.update(dt, now);
		if (!st.cur) show(st.sel, 0);
		if (st.mode === 'play' && !st.hold && !st.next && config.scenes.length > 1 && now - st.cur.start >= tuningOf(st.cur.cfg).duration)
			show(nextIndex(), config.playback.transition);
		if (st.next && now - st.transStart >= st.transDur) { st.cur = st.next; st.next = null; }

		const reg = region(), ext = Renderer.extents(reg);
		const ctx = { dt, audio, xmax: ext.xmax, ymax: ext.ymax };
		const tA = tuningOf(st.cur.cfg);
		beamA.corner = Math.round(tA.cornerDwell);
		renderScene(st.cur, beamA, ctx);
		let out = beamA, T = tA;
		if (st.next) {
			const tB = tuningOf(st.next.cfg), u = easeInOut(clamp((now - st.transStart) / st.transDur, 0, 1));
			beamB.corner = Math.round(tB.cornerDwell);
			renderScene(st.next, beamB, ctx);
			morph(beamM, beamA, beamB, u);
			out = beamM; T = blendTuning(tA, tB, u); // settings melt across too
		}
		st.cyclePhase += dt / Math.max(1, config.look.cycleSeconds);
		const cyc = config.look.colorCycle && cycleRgb(st.cyclePhase);
		if (cyc) T = { ...T, rgb: cyc };
		if (config.audio.reactive && audio.active) applyAudio(out, now, T.sensitivity, config.audio);
		st.master = lerp(st.master, st.blackout ? 0 : 1, 1 - Math.exp(-dt * 4));
		renderer.draw(scanner.process(out, T, dt), T, reg, dt, st.master);
		if (st.mode === 'admin') updateMeters();
		requestAnimationFrame(frame);
	}

	// ───────────────────────── play / admin modes ─────────────────────────
	let wakeLock = null, idleTimer = 0;
	async function enterPlay() {
		if (st.mode === 'play') return;
		st.mode = 'play'; st.hold = false; st.blackout = false;
		document.body.classList.replace('admin', 'playing');
		show(st.sel, 0);
		try { await document.documentElement.requestFullscreen({ navigationUI: 'hide' }); } catch { /* not allowed here: play in the window */ }
		try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* optional */ }
		if (config.audio.reactive && !audio.active) startMic();
		bumpIdle();
		toast('Esc to return to the controls');
	}
	function exitPlay() {
		if (st.mode !== 'play') return;
		st.mode = 'admin'; st.blackout = false;
		document.body.classList.remove('playing', 'idle');
		document.body.classList.add('admin');
		if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
		wakeLock?.release().catch(() => {}); wakeLock = null;
		st.sel = Math.min(st.index, config.scenes.length - 1);
		renderPlaylist(); renderEditor();
	}
	function bumpIdle() {
		document.body.classList.remove('idle');
		clearTimeout(idleTimer);
		if (st.mode === 'play') idleTimer = setTimeout(() => document.body.classList.add('idle'), 1500);
	}
	document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && st.mode === 'play') exitPlay(); });
	document.addEventListener('visibilitychange', async () => {
		if (document.visibilityState === 'visible' && st.mode === 'play' && !wakeLock) try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* optional */ }
	});
	addEventListener('mousemove', bumpIdle);
	addEventListener('keydown', (e) => {
		if (st.mode !== 'play') return;
		if (e.key === 'Escape') { exitPlay(); }
		else if (e.key === 'ArrowRight') { show(nextIndex(1), Math.min(1.2, config.playback.transition)); }
		else if (e.key === 'ArrowLeft') { show(nextIndex(-1), Math.min(1.2, config.playback.transition)); }
		else if (e.key === ' ') { st.hold = !st.hold; if (!st.hold && st.cur) st.cur.start = st.now - Math.min(st.now - st.cur.start, tuningOf(st.cur.cfg).duration - 3); toast(st.hold ? 'Holding this scene' : 'Playlist resumed'); }
		else if (e.key === 'b' || e.key === 'B') { st.blackout = !st.blackout; }
		else return;
		e.preventDefault();
	});

	let toastTimer = 0;
	function toast(msg) {
		const t = $('#toast');
		t.textContent = msg; t.classList.add('show');
		clearTimeout(toastTimer);
		toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
	}

	// ───────────────────────── admin UI ─────────────────────────
	const fmt = (v) => (typeof v === 'number' ? (Number.isInteger(v) ? String(v) : v.toFixed(Math.abs(v) < 0.1 ? 3 : 2)) : String(v));
	function field(def, obj, onChange) {
		const id = 'f' + uid();
		let input, out = null;
		const v = obj[def.k];
		if (def.type === 'bool') {
			input = h('input', { type: 'checkbox', id });
			input.checked = !!v;
			input.addEventListener('change', () => { obj[def.k] = input.checked; onChange(def); });
			return h('div', { class: 'field check' }, h('label', { for: id }, def.label), input, def.help && h('div', { class: 'help' }, def.help));
		}
		if (def.type === 'range' || def.type === 'int') {
			input = h('input', { type: 'range', id, min: def.min, max: def.max, step: def.type === 'int' ? 1 : def.step });
			input.value = v;
			const show = def.fmt || fmt;
			out = h('output', { for: id }, show(v));
			input.addEventListener('input', () => { const n = def.type === 'int' ? parseInt(input.value, 10) : parseFloat(input.value); obj[def.k] = n; out.textContent = show(n); onChange(def); });
		} else if (def.type === 'select') {
			input = h('select', { id });
			const opts = typeof def.options === 'function' ? def.options() : def.options;
			for (const o of opts) { const [val, label] = Array.isArray(o) ? o : [o, o]; input.append(h('option', { value: val }, label)); }
			input.value = v;
			input.addEventListener('change', () => { obj[def.k] = input.value; onChange(def); });
		} else if (def.type === 'text') {
			input = h('textarea', { id, rows: 2, spellcheck: 'false' });
			input.value = v;
			input.addEventListener('input', () => { obj[def.k] = input.value; onChange(def); });
			return h('div', { class: 'field wide' }, h('label', { for: id }, def.label), input, def.help && h('div', { class: 'help' }, def.help));
		}
		return h('div', { class: 'field' }, h('label', { for: id }, def.label), input, out, def.help && h('div', { class: 'help' }, def.help));
	}

	function select(i, trans = 0.8) {
		st.sel = clamp(i, 0, Math.max(0, config.scenes.length - 1));
		renderPlaylist(); renderEditor();
		show(st.sel, trans);
	}

	function summaryOf(s) {
		const def = SCENES[s.type], n = Object.keys(s.tune || {}).length;
		return (def.summary ? def.summary(s.params) : '') + (n ? ` · ${n} tuned` : '');
	}
	function renderPlaylist() {
		const ol = $('#scenes');
		ol.replaceChildren();
		const btn = (label, title, fn) => h('button', { title, 'aria-label': title, onclick: (e) => { e.stopPropagation(); fn(); } }, label);
		config.scenes.forEach((s, i) => {
			const def = SCENES[s.type], own = s.tune && s.tune.duration !== undefined;
			const li = h('li', { class: 'scene' + (i === st.sel ? ' sel' : ''), tabindex: 0, 'data-id': s.id, 'aria-label': `${i + 1}. ${def.label}. Drag, or Alt with the arrow keys, to move it.` },
				h('span', { class: 'grip', title: 'Drag to reorder', 'aria-hidden': 'true' }, '⠿'),
				h('span', { class: 'num' }, String(i + 1).padStart(2, '0')),
				h('span', { class: 'name' }, def.label, h('small', {}, summaryOf(s))),
				h('span', { class: 'secs', title: own ? 'Set for this scene' : 'Seconds per scene (Playback)' }, own ? `${Math.round(s.tune.duration)}s` : ''),
				h('span', { class: 'btns' },
					btn('⧉', 'Duplicate', () => { config.scenes.splice(i + 1, 0, normScene({ ...structuredClone(s), id: uid() })); save(); select(i + 1); }),
					btn('✕', 'Remove', () => { config.scenes.splice(i, 1); save(); select(Math.min(i, config.scenes.length - 1)); }))
			);
			li.addEventListener('click', () => { if (!dragJustEnded) select(i); });
			li.addEventListener('keydown', (e) => {
				if (e.target !== li) return;
				if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(i); }
				else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); move(i, e.key === 'ArrowUp' ? -1 : 1); $('#scenes').children[clamp(i + (e.key === 'ArrowUp' ? -1 : 1), 0, config.scenes.length - 1)]?.focus(); }
			});
			li.addEventListener('pointerdown', (e) => startDrag(e, li));
			ol.append(li);
		});
		if (!config.scenes.length) ol.append(h('li', { class: 'dim small' }, 'The playlist is empty: add a scene below.'));
	}
	let drag = null, dragJustEnded = false;
	function startDrag(e, li) {
		if (e.button !== 0 || e.target.closest('button')) return;
		if (e.pointerType !== 'mouse' && !e.target.closest('.grip')) return;
		drag = { li, id: li.dataset.id, y0: e.clientY, active: false, pointer: e.pointerId };
		li.setPointerCapture(e.pointerId);
	}
	function dragMove(e) {
		if (!drag || e.pointerId !== drag.pointer) return;
		if (!drag.active) {
			if (Math.abs(e.clientY - drag.y0) < 5) return;
			drag.active = true;
			drag.li.classList.add('dragging');
			document.body.classList.add('reordering');
		}
		e.preventDefault();
		const ol = $('#scenes'), rows = [...ol.children].filter((r) => r !== drag.li);
		const before = rows.find((r) => { const b = r.getBoundingClientRect(); return e.clientY < b.top + b.height / 2; });
		if (before) { if (drag.li.nextSibling !== before) ol.insertBefore(drag.li, before); }
		else if (ol.lastChild !== drag.li) ol.append(drag.li);
		// scroll the panel when dragging near its top or bottom edge
		const pr = panel.getBoundingClientRect();
		if (e.clientY < pr.top + 90) panel.scrollTop -= 12;
		else if (e.clientY > pr.bottom - 50) panel.scrollTop += 12;
	}
	function dragEnd(e) {
		if (!drag || e.pointerId !== drag.pointer) return;
		const { active, li } = drag;
		drag = null;
		li.classList.remove('dragging');
		document.body.classList.remove('reordering');
		if (!active) return;
		dragJustEnded = true;
		setTimeout(() => { dragJustEnded = false; }, 0);
		const selId = config.scenes[st.sel]?.id, byId = new Map(config.scenes.map((s) => [s.id, s]));
		config.scenes = [...$('#scenes').children].map((r) => byId.get(r.dataset.id)).filter(Boolean);
		st.sel = Math.max(0, config.scenes.findIndex((s) => s.id === selId));
		save(); renderPlaylist();
	}
	addEventListener('pointermove', dragMove, { passive: false });
	addEventListener('pointerup', dragEnd);
	addEventListener('pointercancel', dragEnd);

	function move(i, d) {
		const j = i + d;
		if (j < 0 || j >= config.scenes.length) return;
		const [s] = config.scenes.splice(i, 1);
		config.scenes.splice(j, 0, s);
		if (st.sel === i) st.sel = j; else if (st.sel === j) st.sel = i;
		save(); renderPlaylist();
	}

	function renderEditor() {
		const s = config.scenes[st.sel], box = $('#edFields');
		box.replaceChildren();
		$('#edName').textContent = s ? SCENES[s.type].label : '';
		$('#editor').hidden = !s;
		if (!s) return;
		for (const d of SCENES[s.type].params)
			box.append(field(d, s.params, () => {
				save();
				const li = $('#scenes').children[st.sel];
				const sm = li && li.querySelector('.name small');
				if (sm) sm.textContent = summaryOf(s);
				if (st.cur && st.cur.cfg !== s && !st.next) show(st.sel, 0.5);
			}));
		box.append(tuningPanel(s));
	}

	// "Tune this scene": every phosphor and beam setting, following the global one until you change it here.
	let tuneOpen = false;
	function tuningPanel(s) {
		s.tune = s.tune || {};
		const count = () => Object.keys(s.tune).length;
		const badge = h('span', { class: 'badge' });
		const setBadge = () => { const n = count(); badge.textContent = n ? `${n} set for this scene` : 'all from the defaults'; };
		setBadge();
		const det = h('details', { class: 'tune' }, h('summary', {}, 'Tune this scene ', badge));
		det.open = tuneOpen;
		det.addEventListener('toggle', () => { tuneOpen = det.open; });
		const refreshList = () => { setBadge(); renderPlaylist(); save(); };
		for (const d of TUNE_FIELDS) {
			const own = s.tune[d.k] !== undefined;
			const temp = { [d.k]: own ? s.tune[d.k] : config[d.from][d.k] };
			const cb = h('input', { type: 'checkbox', title: 'Use a setting of its own for this scene', 'aria-label': `${d.label}: set for this scene only` });
			cb.checked = own;
			const row = h('div', { class: 'tunerow' + (own ? ' on' : '') });
			const f = field({ ...d, help: undefined }, temp, () => {
				s.tune[d.k] = temp[d.k];
				cb.checked = true; row.classList.add('on');
				refreshList();
			});
			cb.addEventListener('change', () => {
				if (cb.checked) { s.tune[d.k] = temp[d.k]; row.classList.add('on'); }
				else { delete s.tune[d.k]; refreshList(); renderEditor(); return; }
				refreshList();
			});
			row.append(cb, f);
			det.append(row);
		}
		det.append(h('p', { class: 'small dim' }, 'Ticked settings belong to this scene; the rest follow Phosphor & beam below. Change one and it is ticked for you.'));
		return det;
	}

	function renderSettings() {
		const mount = (sel, fields, obj) => { const box = $(sel); box.replaceChildren(...fields.map((d) => field(d, obj, save))); };
		mount('#lookFields', LOOK_FIELDS, config.look);
		mount('#cycleFields', CYCLE_FIELDS, config.look);
		renderColors();
		mount('#audioFields', AUDIO_FIELDS, config.audio);
		mount('#playFields', PLAY_FIELDS, config.playback);
	}

	// the colour list: every preset and custom colour, ticked if the cycle uses it
	function renderColors() {
		const ul = $('#colorList');
		ul.replaceChildren();
		for (const k of allColors()) {
			const preset = PHOSPHOR_NAMES.find(([p]) => p === k);
			const cb = h('input', { type: 'checkbox', 'aria-label': `Use ${preset ? preset[1] : k} in the colour cycle` });
			cb.checked = config.look.cycleColors.includes(k);
			cb.addEventListener('change', () => {
				const on = new Set(config.look.cycleColors);
				cb.checked ? on.add(k) : on.delete(k);
				config.look.cycleColors = allColors().filter((c) => on.has(c));
				save();
			});
			ul.append(h('li', {},
				h('label', {}, cb, h('i', { class: 'swatch', style: `background:${cssOf(k)}` }), h('span', {}, preset ? preset[1] : k)),
				preset ? h('small', {}, 'built in') : h('button', { class: 'danger', onclick: () => removeColor(k) }, 'Remove')));
		}
	}
	function addColor(hex) {
		hex = hex.toLowerCase();
		if (!isHex(hex)) return;
		if (config.colors.includes(hex)) { toast(hex + ' is already in the list'); return; }
		config.colors.push(hex);
		config.look.cycleColors = allColors().filter((c) => c === hex || config.look.cycleColors.includes(c));
		save(); renderSettings(); renderEditor();
	}
	function removeColor(hex) {
		config.colors = config.colors.filter((c) => c !== hex);
		config.look.cycleColors = config.look.cycleColors.filter((c) => c !== hex);
		if (config.look.color === hex) config.look.color = 'p31';
		for (const s of config.scenes) if (s.tune && s.tune.color === hex) delete s.tune.color;
		save(); renderSettings(); renderPlaylist(); renderEditor();
	}
	$('#colorAdd').addEventListener('click', () => addColor($('#colorPick').value));

	function renderLogos() {
		const ul = $('#logoList');
		ul.replaceChildren();
		for (const l of BUILTIN_LOGOS) ul.append(h('li', {}, h('span', {}, l.name), h('small', {}, 'built in')));
		for (const l of config.logos) ul.append(h('li', {}, h('span', {}, l.name), h('button', { class: 'danger', onclick: () => removeLogo(l.id) }, 'Remove')));
	}
	function removeLogo(id) {
		config.logos = config.logos.filter((l) => l.id !== id);
		logoCache.delete(id);
		for (const s of config.scenes) if (s.type === 'logo' && s.params.logo === id) s.params.logo = 'newspeak';
		save(); renderLogos(); renderPlaylist(); renderEditor();
	}

	const meterEls = { bass: $('#mBass'), mid: $('#mMid'), high: $('#mHigh'), beat: $('#mBeat') };
	function updateMeters() {
		for (const k in meterEls) meterEls[k].style.transform = `scaleX(${clamp(audio[k], 0, 1).toFixed(3)})`;
	}
	async function startMic() {
		const status = $('#micStatus');
		try {
			status.textContent = 'asking…';
			await audio.start();
			status.textContent = 'listening';
			$('#micBtn').textContent = 'Microphone on';
			$('#micBtn').classList.add('on');
		} catch (e) {
			status.textContent = 'not available: ' + (e.message || e.name);
		}
	}

	// controls
	const addType = $('#addType');
	for (const [k, d] of Object.entries(SCENES)) addType.append(h('option', { value: k }, d.label));
	$('#addBtn').addEventListener('click', () => {
		const s = normScene({ type: addType.value, params: {} });
		const at = config.scenes.length ? st.sel + 1 : 0;
		config.scenes.splice(at, 0, s);
		save(); select(at);
	});
	$('#play').addEventListener('click', enterPlay);
	$('#micBtn').addEventListener('click', startMic);
	$('#logoUpload').addEventListener('change', async (e) => {
		const file = e.target.files[0];
		e.target.value = '';
		if (!file) return;
		try {
			toast('Tracing ' + file.name + '…');
			const isSvg = /svg/i.test(file.type) || /\.svg$/i.test(file.name);
			const paths = isSvg ? await traceSvg(await file.text()) : await traceImage(file);
			const logo = { id: 'u-' + uid(), name: file.name.replace(/\.[^.]+$/, '').slice(0, 40), paths };
			config.logos.push(logo);
			const s = normScene({ type: 'logo', params: { logo: logo.id } });
			const at = config.scenes.length ? st.sel + 1 : 0;
			config.scenes.splice(at, 0, s);
			save(); renderLogos(); select(at);
			toast(`Traced ${paths.length} strokes`);
		} catch (err) {
			toast(err.message || 'Could not trace that file');
		}
	});
	$('#exportBtn').addEventListener('click', () => {
		const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(config, null, 1)], { type: 'application/json' })), download: 'newspeak-vj.json' });
		a.click();
		setTimeout(() => URL.revokeObjectURL(a.href), 1000);
	});
	$('#importFile').addEventListener('change', async (e) => {
		const file = e.target.files[0];
		e.target.value = '';
		if (!file) return;
		try {
			const raw = JSON.parse(await file.text());
			if (!raw || raw.version !== 1) throw new Error('Not a Newspeak VJ export');
			config = sanitize(raw);
			logoCache.clear();
			save(); renderAll(); select(0);
			toast('Imported');
		} catch (err) { toast(err.message || 'Could not import that file'); }
	});
	let resetArmed = 0;
	$('#resetBtn').addEventListener('click', (e) => {
		const b = e.currentTarget;
		if (!resetArmed) { // click twice: no browser dialogs, which some embeds block
			b.textContent = 'Really reset?';
			resetArmed = setTimeout(() => { resetArmed = 0; b.textContent = 'Reset'; }, 3000);
			return;
		}
		clearTimeout(resetArmed); resetArmed = 0; b.textContent = 'Reset';
		config = defaultConfig(config.logos);
		save(); renderAll(); select(0);
		toast('Playlist and settings reset (uploaded logos kept)');
	});

	function renderAll() { renderPlaylist(); renderEditor(); renderSettings(); renderLogos(); }
	renderAll();
	requestAnimationFrame(frame);
	if (location.hash === '#play') enterPlay();

	// small hook for automated checks
	window.__vj = { st, config, select, enterPlay, exitPlay };
})();
