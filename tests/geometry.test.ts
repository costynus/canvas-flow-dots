import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isReversed } from '../src/edge-data.ts';
import { geometryFromD, positionAt, type EdgeGeometry, type Point } from '../src/geometry.ts';

// The same path Obsidian 1.16 builds in CanvasEdge.updatePath(): a 7px stub from the
// node side to the curve start, the bezier (control points pushed out by half the
// distance, clamped to 70..150), and a stub on each end that has no arrow.
type Side = 'top' | 'bottom' | 'left' | 'right';

function offset(p: Point, side: Side, by: number): Point {
	switch (side) {
		case 'top': return { x: p.x, y: p.y - by };
		case 'bottom': return { x: p.x, y: p.y + by };
		case 'left': return { x: p.x - by, y: p.y };
		case 'right': return { x: p.x + by, y: p.y };
	}
}

interface ObsidianEdge {
	d: string;
	a: Point;
	s: Point;
	cp1: Point;
	cp2: Point;
	c: Point;
	b: Point;
}

function obsidianEdge(a: Point, fromSide: Side, b: Point, toSide: Side, fromArrow: boolean, toArrow: boolean): ObsidianEdge {
	const s = offset(a, fromSide, 7);
	const c = offset(b, toSide, 7);
	const k = Math.min(150, Math.max(70, Math.hypot(c.x - s.x, c.y - s.y) / 2));
	const cp1 = offset(s, fromSide, k);
	const cp2 = offset(c, toSide, k);
	let d = `M${s.x},${s.y} C${cp1.x},${cp1.y} ${cp2.x},${cp2.y} ${c.x},${c.y}`;
	if (!fromArrow) d = `M${a.x} ${a.y} L${s.x} ${s.y} ${d}`;
	if (!toArrow) d = `${d} M${c.x} ${c.y} L${b.x} ${b.y}`;
	return { d, a, s, cp1, cp2, c, b };
}

function bezier(t: number, p0: Point, p1: Point, p2: Point, p3: Point): Point {
	const u = 1 - t;
	return {
		x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
		y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
	};
}

/** A very fine polyline of the same edge, to measure against. */
function reference(edge: ObsidianEdge, fromArrow: boolean, toArrow: boolean): { pts: Point[]; cum: number[] } {
	const pts: Point[] = [];
	if (!fromArrow) pts.push(edge.a);
	const steps = 20000;
	for (let i = 0; i <= steps; i++) pts.push(bezier(i / steps, edge.s, edge.cp1, edge.cp2, edge.c));
	if (!toArrow) pts.push(edge.b);
	const cum = [0];
	for (let i = 1; i < pts.length; i++) {
		const p = pts[i - 1]!;
		const q = pts[i]!;
		cum.push(cum[i - 1]! + Math.hypot(q.x - p.x, q.y - p.y));
	}
	return { pts, cum };
}

function at(geom: EdgeGeometry, distance: number): Point {
	const out = { x: NaN, y: NaN };
	positionAt(geom, distance, out);
	return out;
}

function parse(d: string): EdgeGeometry {
	const geom = geometryFromD(d);
	assert.ok(geom, `expected ${d} to parse`);
	return geom;
}

function close(actual: Point, expected: Point, tolerance: number): void {
	const error = Math.hypot(actual.x - expected.x, actual.y - expected.y);
	assert.ok(error <= tolerance, `(${actual.x}, ${actual.y}) is ${error.toFixed(3)}px from (${expected.x}, ${expected.y})`);
}

const ends = [
	{ name: 'default arrow at the end (M L M C)', fromArrow: false, toArrow: true, commands: 'MLMC' },
	{ name: 'arrows on both ends (M C)', fromArrow: true, toArrow: true, commands: 'MC' },
	{ name: 'arrow only at the start (M C M L)', fromArrow: true, toArrow: false, commands: 'MCML' },
	{ name: 'no arrows (M L M C M L)', fromArrow: false, toArrow: false, commands: 'MLMCML' },
];

describe('geometryFromD on Obsidian edge paths', () => {
	for (const end of ends) {
		it(`parses ${end.name}`, () => {
			const edge = obsidianEdge({ x: 100, y: 200 }, 'right', { x: 520, y: 380 }, 'left', end.fromArrow, end.toArrow);
			assert.equal(edge.d.replace(/[^A-Z]/g, ''), end.commands);
			const geom = parse(edge.d);
			const ref = reference(edge, end.fromArrow, end.toArrow);
			const refLength = ref.cum[ref.cum.length - 1]!;
			assert.ok(Math.abs(geom.length - refLength) < 0.01, `length ${geom.length} vs ${refLength}`);
			close(at(geom, 0), ref.pts[0]!, 1e-9);
			close(at(geom, geom.length - 1e-9), ref.pts[ref.pts.length - 1]!, 0.01);
		});
	}

	it('stays within half a pixel of the real curve on 300 random edges', () => {
		const sides: Side[] = ['top', 'bottom', 'left', 'right'];
		let seed = 12345;
		const random = (): number => {
			seed = (seed * 1103515245 + 12345) % 2147483648;
			return seed / 2147483648;
		};
		let worst = 0;
		for (let n = 0; n < 300; n++) {
			const end = ends[n % ends.length]!;
			const a = { x: random() * 3000, y: random() * 3000 };
			const b = { x: random() * 3000, y: random() * 3000 };
			const edge = obsidianEdge(a, sides[Math.floor(random() * 4)]!, b, sides[Math.floor(random() * 4)]!, end.fromArrow, end.toArrow);
			const geom = parse(edge.d);
			const ref = reference(edge, end.fromArrow, end.toArrow);
			let j = 0;
			for (let k = 0; k < 100; k++) {
				const dist = (geom.length * k) / 100;
				while (j < ref.cum.length - 2 && ref.cum[j + 1]! < dist) j++;
				const p = at(geom, dist);
				const p0 = ref.pts[j]!;
				const p1 = ref.pts[j + 1]!;
				const span = ref.cum[j + 1]! - ref.cum[j]!;
				const t = span > 0 ? Math.min(1, Math.max(0, (dist - ref.cum[j]!) / span)) : 0;
				const q = { x: p0.x + (p1.x - p0.x) * t, y: p0.y + (p1.y - p0.y) * t };
				worst = Math.max(worst, Math.hypot(p.x - q.x, p.y - q.y));
			}
			for (const q of ref.pts) {
				assert.ok(q.x >= geom.minX - 1e-6 && q.x <= geom.maxX + 1e-6 && q.y >= geom.minY - 1e-6 && q.y <= geom.maxY + 1e-6, 'bounds miss a point');
			}
		}
		assert.ok(worst < 0.5, `worst error ${worst.toFixed(3)}px`);
	});

	it('reads numbers with exponents', () => {
		const geom = parse('M1e2,2e2 C1.5e2,200 150,3E2 2e+2,3e2');
		close(at(geom, 0), { x: 100, y: 200 }, 1e-9);
		close(at(geom, geom.length - 1e-9), { x: 200, y: 300 }, 0.01);
	});

	it('treats extra pairs after M as lines', () => {
		const geom = parse('M0 0 100 0');
		assert.equal(geom.length, 100);
	});

	it('handles a zero-length edge', () => {
		const geom = parse('M5,5 C5,5 5,5 5,5');
		assert.equal(geom.length, 0);
		close(at(geom, 42), { x: 5, y: 5 }, 0);
	});

	it('leaves unknown paths to the DOM fallback', () => {
		assert.equal(geometryFromD('m0,0 c10,0 10,10 20,10'), null);
		assert.equal(geometryFromD('M0,0 Q10,0 20,10'), null);
		assert.equal(geometryFromD('M0,0 A5,5 0 0 1 10,10'), null);
		assert.equal(geometryFromD('L10,10'), null);
		assert.equal(geometryFromD(''), null);
	});
});

describe('positionAt', () => {
	const line = parse('M0,0 L100,0');

	it('wraps around the edge', () => {
		close(at(line, 25), { x: 25, y: 0 }, 1e-9);
		close(at(line, 125), { x: 25, y: 0 }, 1e-9);
	});

	it('runs backwards for negative distances', () => {
		close(at(line, -25), { x: 75, y: 0 }, 1e-9);
		close(at(line, -125), { x: 75, y: 0 }, 1e-9);
	});
});

describe('isReversed', () => {
	// getData() leaves out defaults: fromEnd 'none' and toEnd 'arrow'.
	it('reverses only an edge with an arrow at the start and none at the end', () => {
		assert.equal(isReversed({ id: 'e', fromEnd: 'arrow', toEnd: 'none' }), true);
	});

	it('keeps from → to otherwise', () => {
		assert.equal(isReversed({ id: 'e' }), false);
		assert.equal(isReversed({ id: 'e', fromEnd: 'arrow' }), false);
		assert.equal(isReversed({ id: 'e', toEnd: 'none' }), false);
		assert.equal(isReversed({ id: 'e', fromEnd: 'none', toEnd: 'arrow' }), false);
	});
});
