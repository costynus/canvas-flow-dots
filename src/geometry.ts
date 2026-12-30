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
const MAX_SAMPLES = 256;
const SAMPLE_SPACING = 6;
const NUMBER_RE = /[+-]?(?:\d+\.\d+|\d+\.|\.\d+|\d+)(?:[eE][+-]?\d+)?/g;

export function geometryFromPath(path: SVGPathElement, previous: EdgeGeometry | null): EdgeGeometry | null {
	const d = path.getAttribute('d');
	if (!d) return null;
	if (previous && previous.d === d) return previous;
	return geometryFromD(d) ?? geometryFromDom(path, d);
}

export function geometryFromD(d: string): EdgeGeometry | null {
	const commands = d.replace(/[^a-zA-Z]/g, '');
	const nums = parseNumbers(d);
	if (commands === 'MC' && nums.length === 8) {
		const [x0, y0, x1, y1, x2, y2, x3, y3] = nums;
		if (x0 === undefined || y0 === undefined || x1 === undefined || y1 === undefined
			|| x2 === undefined || y2 === undefined || x3 === undefined || y3 === undefined) return null;
		return buildCubic(d, x0, y0, x1, y1, x2, y2, x3, y3);
	}
	if (commands === 'ML' && nums.length === 4) {
		const [x0, y0, x1, y1] = nums;
		if (x0 === undefined || y0 === undefined || x1 === undefined || y1 === undefined) return null;
		return buildLine(d, x0, y0, x1, y1);
	}
	return null;
}

export function positionAt(geom: EdgeGeometry, distance: number, out: Point): void {
	const n = geom.xs.length;
	const x0 = geom.xs[0];
	const y0 = geom.ys[0];
	if (n === 0 || x0 === undefined || y0 === undefined) return;
	if (geom.length <= 0) {
		out.x = x0;
		out.y = y0;
		return;
	}
	let dist = distance % geom.length;
	if (dist < 0) dist += geom.length;
	writeAt(geom.xs, geom.ys, geom.cum, geom.length, dist, out);
}

function parseNumbers(d: string): number[] {
	const out: number[] = [];
	for (const match of d.matchAll(NUMBER_RE)) {
		const raw = match[0];
		if (raw === undefined) continue;
		out.push(Number(raw));
	}
	return out;
}

function sampleCount(length: number): number {
	if (length <= 0) return 1;
	return Math.min(MAX_SAMPLES, Math.max(MIN_SAMPLES, Math.round(length / SAMPLE_SPACING)));
}

function buildLine(d: string, x0: number, y0: number, x1: number, y1: number): EdgeGeometry {
	const length = Math.hypot(x1 - x0, y1 - y0);
	const n = sampleCount(length);
	const xs = new Float64Array(n);
	const ys = new Float64Array(n);
	const cum = new Float64Array(n);
	for (let i = 0; i < n; i++) {
		const t = n === 1 ? 0 : i / (n - 1);
		xs[i] = x0 + (x1 - x0) * t;
		ys[i] = y0 + (y1 - y0) * t;
		cum[i] = length * t;
	}
	return {
		d,
		length,
		xs,
		ys,
		cum,
		minX: Math.min(x0, x1),
		minY: Math.min(y0, y1),
		maxX: Math.max(x0, x1),
		maxY: Math.max(y0, y1),
	};
}

function buildCubic(
	d: string,
	x0: number,
	y0: number,
	x1: number,
	y1: number,
	x2: number,
	y2: number,
	x3: number,
	y3: number,
): EdgeGeometry {
	const rough = Math.hypot(x1 - x0, y1 - y0) + Math.hypot(x2 - x1, y2 - y1) + Math.hypot(x3 - x2, y3 - y2);
	const denseN = Math.min(1024, Math.max(64, Math.ceil(rough / 2) || 64));
	const dx = new Float64Array(denseN);
	const dy = new Float64Array(denseN);
	const dc = new Float64Array(denseN);
	dx[0] = x0;
	dy[0] = y0;
	dc[0] = 0;
	let px = x0;
	let py = y0;
	let length = 0;
	const scratch: Point = { x: 0, y: 0 };
	for (let i = 1; i < denseN; i++) {
		cubicAt(i / (denseN - 1), x0, y0, x1, y1, x2, y2, x3, y3, scratch);
		length += Math.hypot(scratch.x - px, scratch.y - py);
		dx[i] = scratch.x;
		dy[i] = scratch.y;
		dc[i] = length;
		px = scratch.x;
		py = scratch.y;
	}
	const n = sampleCount(length);
	const xs = new Float64Array(n);
	const ys = new Float64Array(n);
	const cum = new Float64Array(n);
	for (let i = 0; i < n; i++) {
		const dist = n === 1 ? 0 : (length * i) / (n - 1);
		writeAt(dx, dy, dc, length, dist, scratch);
		xs[i] = scratch.x;
		ys[i] = scratch.y;
		cum[i] = dist;
	}
	xs[0] = x0;
	ys[0] = y0;
	cum[0] = 0;
	xs[n - 1] = x3;
	ys[n - 1] = y3;
	cum[n - 1] = length;
	return {
		d,
		length,
		xs,
		ys,
		cum,
		minX: Math.min(x0, x1, x2, x3),
		minY: Math.min(y0, y1, y2, y3),
		maxX: Math.max(x0, x1, x2, x3),
		maxY: Math.max(y0, y1, y2, y3),
	};
}

function cubicAt(
	t: number,
	x0: number,
	y0: number,
	x1: number,
	y1: number,
	x2: number,
	y2: number,
	x3: number,
	y3: number,
	out: Point,
): void {
	const u = 1 - t;
	const uu = u * u;
	const tt = t * t;
	const uuu = uu * u;
	const ttt = tt * t;
	const a = 3 * uu * t;
	const b = 3 * u * tt;
	out.x = uuu * x0 + a * x1 + b * x2 + ttt * x3;
	out.y = uuu * y0 + a * y1 + b * y2 + ttt * y3;
}

function writeAt(
	xs: Float64Array,
	ys: Float64Array,
	cum: Float64Array,
	length: number,
	dist: number,
	out: Point,
): void {
	const x0 = xs[0];
	const y0 = ys[0];
	if (x0 === undefined || y0 === undefined || length <= 0) {
		out.x = x0 ?? 0;
		out.y = y0 ?? 0;
		return;
	}
	const i = lowerBound(cum, dist);
	if (i <= 0) {
		out.x = x0;
		out.y = y0;
		return;
	}
	const i0 = i - 1;
	const c0 = cum[i0];
	const c1 = cum[i];
	const ax = xs[i0];
	const ay = ys[i0];
	const bx = xs[i];
	const by = ys[i];
	if (c0 === undefined || c1 === undefined || ax === undefined || ay === undefined || bx === undefined || by === undefined) {
		out.x = x0;
		out.y = y0;
		return;
	}
	const span = c1 - c0;
	const t = span > 0 ? (dist - c0) / span : 0;
	out.x = ax + (bx - ax) * t;
	out.y = ay + (by - ay) * t;
}

function lowerBound(cum: Float64Array, dist: number): number {
	let lo = 0;
	let hi = cum.length - 1;
	while (lo < hi) {
		const mid = (lo + hi) >>> 1;
		const value = cum[mid];
		if (value === undefined || value < dist) lo = mid + 1;
		else hi = mid;
	}
	return lo;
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
	const pad = 8;
	return {
		d,
		length,
		xs,
		ys,
		cum,
		minX: minX - pad,
		minY: minY - pad,
		maxX: maxX + pad,
		maxY: maxY + pad,
	};
}
