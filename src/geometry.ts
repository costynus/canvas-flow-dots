export interface Point {
	x: number;
	y: number;
}

export interface EdgeGeometry {
	d: string;
	length: number;
	xs: Float64Array;
	ys: Float64Array;
	cum: Float64Array;
	minX: number;
	minY: number;
	maxX: number;
	maxY: number;
}

const MIN_SAMPLES = 16;
const MAX_SAMPLES = 512;
const SAMPLE_SPACING = 4; // DOM fallback only
// Curves are cut into chords of about this length in parameter steps; tight bends get
// shorter chords on their own, because the curve moves slowly there.
const CURVE_CHORD = 8;
const MIN_CURVE_STEPS = 8;
const MAX_CURVE_STEPS = 512;
// Bounds are padded a little: the curve can bulge slightly past the sampled points.
const BOUNDS_PAD = 1;
// One token: a command letter or a number (exponents included, such as 1e-7).
const TOKEN_RE = /([MLCmlc])|([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)|([\s,]+)|(.)/g;

export function geometryFromPath(path: SVGPathElement, previous: EdgeGeometry | null): EdgeGeometry | null {
	const d = path.getAttribute('d');
	if (!d) return null;
	if (previous && previous.d === d) return previous;
	return geometryFromD(d) ?? geometryFromDom(path, d);
}

/**
 * Builds geometry from a path made of absolute M, L and C commands, which is what
 * Obsidian writes for canvas edges: `M a L s M s C … c` plus an optional `M c L b`
 * stub on the end without an arrow. Returns null for anything else.
 */
export function geometryFromD(d: string): EdgeGeometry | null {
	const tokens = tokenize(d);
	if (!tokens) return null;

	const dense = new DenseBuilder();
	let i = 0;
	let command = '';
	let started = false;
	let cx = 0;
	let cy = 0;
	while (i < tokens.length) {
		const token = tokens[i];
		if (typeof token === 'string') {
			command = token;
			i++;
			continue;
		}
		if (command === 'M') {
			const x = tokens[i];
			const y = tokens[i + 1];
			if (typeof x !== 'number' || typeof y !== 'number') return null;
			dense.moveTo(x, y);
			cx = x;
			cy = y;
			started = true;
			i += 2;
			// Further pairs after M are implicit L commands.
			command = 'L';
		} else if (command === 'L') {
			const x = tokens[i];
			const y = tokens[i + 1];
			if (!started || typeof x !== 'number' || typeof y !== 'number') return null;
			dense.lineTo(x, y);
			cx = x;
			cy = y;
			i += 2;
		} else if (command === 'C') {
			const c = tokens.slice(i, i + 6);
			if (!started || c.length < 6 || c.some((v) => typeof v !== 'number')) return null;
			const [x1, y1, x2, y2, x, y] = c as number[];
			if (x1 === undefined || y1 === undefined || x2 === undefined || y2 === undefined || x === undefined || y === undefined) return null;
			dense.cubicTo(cx, cy, x1, y1, x2, y2, x, y);
			cx = x;
			cy = y;
			i += 6;
		} else {
			return null;
		}
	}
	if (!started) return null;
	return dense.finish(d);
}

export function positionAt(geom: EdgeGeometry, distance: number, out: Point): void {
	const x0 = geom.xs[0];
	const y0 = geom.ys[0];
	if (x0 === undefined || y0 === undefined) return;
	if (geom.length <= 0) {
		out.x = x0;
		out.y = y0;
		return;
	}
	let dist = distance % geom.length;
	if (dist < 0) dist += geom.length;
	writeAt(geom.xs, geom.ys, geom.cum, geom.cum.length, geom.length, dist, out);
}

type Token = string | number;

function tokenize(d: string): Token[] | null {
	const out: Token[] = [];
	for (const match of d.matchAll(TOKEN_RE)) {
		if (match[1] !== undefined) {
			// Relative commands are rare here; leave them to the DOM fallback.
			if (match[1] !== match[1].toUpperCase()) return null;
			out.push(match[1]);
		} else if (match[2] !== undefined) {
			const value = Number(match[2]);
			if (!Number.isFinite(value)) return null;
			out.push(value);
		} else if (match[4] !== undefined) {
			return null;
		}
	}
	return out;
}

/** Collects the path as a polyline with the cumulative length at each point. */
class DenseBuilder {
	private xs: number[] = [];
	private ys: number[] = [];
	private cum: number[] = [];
	private length = 0;

	moveTo(x: number, y: number): void {
		// A move to the current point (as Obsidian writes between stub and curve) adds nothing.
		// A real jump keeps the same cumulative length, so the dot skips the gap.
		const n = this.xs.length;
		if (n > 0 && this.xs[n - 1] === x && this.ys[n - 1] === y) return;
		this.push(x, y);
	}

	lineTo(x: number, y: number): void {
		const n = this.xs.length;
		const px = this.xs[n - 1] ?? x;
		const py = this.ys[n - 1] ?? y;
		this.length += Math.hypot(x - px, y - py);
		this.push(x, y);
	}

	cubicTo(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number): void {
		const rough = Math.hypot(x1 - x0, y1 - y0) + Math.hypot(x2 - x1, y2 - y1) + Math.hypot(x3 - x2, y3 - y2);
		const steps = Math.min(MAX_CURVE_STEPS, Math.max(MIN_CURVE_STEPS, Math.ceil(rough / CURVE_CHORD)));
		let px = x0;
		let py = y0;
		for (let i = 1; i <= steps; i++) {
			const t = i / steps;
			const u = 1 - t;
			const a = u * u * u;
			const b = 3 * u * u * t;
			const c = 3 * u * t * t;
			const e = t * t * t;
			const x = a * x0 + b * x1 + c * x2 + e * x3;
			const y = a * y0 + b * y1 + c * y2 + e * y3;
			this.length += Math.hypot(x - px, y - py);
			this.push(x, y);
			px = x;
			py = y;
		}
	}

	finish(d: string): EdgeGeometry {
		const xs = Float64Array.from(this.xs);
		const ys = Float64Array.from(this.ys);
		const cum = Float64Array.from(this.cum);
		let minX = Infinity;
		let minY = Infinity;
		let maxX = -Infinity;
		let maxY = -Infinity;
		for (let i = 0; i < xs.length; i++) {
			const x = xs[i] ?? 0;
			const y = ys[i] ?? 0;
			if (x < minX) minX = x;
			if (y < minY) minY = y;
			if (x > maxX) maxX = x;
			if (y > maxY) maxY = y;
		}
		return { d, length: this.length, xs, ys, cum, ...padded(minX, minY, maxX, maxY) };
	}

	private push(x: number, y: number): void {
		this.xs.push(x);
		this.ys.push(y);
		this.cum.push(this.length);
	}
}

function padded(minX: number, minY: number, maxX: number, maxY: number): Pick<EdgeGeometry, 'minX' | 'minY' | 'maxX' | 'maxY'> {
	return { minX: minX - BOUNDS_PAD, minY: minY - BOUNDS_PAD, maxX: maxX + BOUNDS_PAD, maxY: maxY + BOUNDS_PAD };
}

function sampleCount(length: number): number {
	if (length <= 0) return 1;
	return Math.min(MAX_SAMPLES, Math.max(MIN_SAMPLES, Math.round(length / SAMPLE_SPACING)));
}

function writeAt(
	xs: Float64Array,
	ys: Float64Array,
	cum: Float64Array,
	count: number,
	length: number,
	dist: number,
	out: Point,
): void {
	const x0 = xs[0] ?? 0;
	const y0 = ys[0] ?? 0;
	if (count <= 1 || length <= 0) {
		out.x = x0;
		out.y = y0;
		return;
	}
	if (dist >= length) {
		out.x = xs[count - 1] ?? x0;
		out.y = ys[count - 1] ?? y0;
		return;
	}
	// First index whose cumulative length is greater than dist.
	let lo = 0;
	let hi = count - 1;
	while (lo < hi) {
		const mid = (lo + hi) >>> 1;
		if ((cum[mid] ?? 0) <= dist) lo = mid + 1;
		else hi = mid;
	}
	if (lo <= 0) {
		out.x = x0;
		out.y = y0;
		return;
	}
	const i0 = lo - 1;
	const c0 = cum[i0] ?? 0;
	const c1 = cum[lo] ?? c0;
	const ax = xs[i0] ?? x0;
	const ay = ys[i0] ?? y0;
	const bx = xs[lo] ?? ax;
	const by = ys[lo] ?? ay;
	const span = c1 - c0;
	const t = span > 0 ? (dist - c0) / span : 0;
	out.x = ax + (bx - ax) * t;
	out.y = ay + (by - ay) * t;
}

function geometryFromDom(path: SVGPathElement, d: string): EdgeGeometry | null {
	const length = path.getTotalLength();
	if (!Number.isFinite(length) || length < 0) return null;
	const n = sampleCount(length);
	const xs = new Float64Array(n);
	const ys = new Float64Array(n);
	const cum = new Float64Array(n);
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (let i = 0; i < n; i++) {
		const dist = n === 1 ? 0 : (length * i) / (n - 1);
		const point = path.getPointAtLength(dist);
		const x = point.x;
		const y = point.y;
		xs[i] = x;
		ys[i] = y;
		cum[i] = dist;
		if (x < minX) minX = x;
		if (y < minY) minY = y;
		if (x > maxX) maxX = x;
		if (y > maxY) maxY = y;
	}
	if (!Number.isFinite(minX)) return null;
	return { d, length, xs, ys, cum, ...padded(minX, minY, maxX, maxY) };
}
