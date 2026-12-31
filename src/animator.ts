import { setIcon, setTooltip, View } from 'obsidian';
import { resolveColor } from './colors';
import { isReversed } from './edge-data';
import { geometryFromPath, positionAt, type EdgeGeometry } from './geometry';
import type { BBox, Canvas, CanvasEdge } from './types/canvas';

const SPEED = 90;
const RADIUS = 4.5;
const SVGNS = 'http://www.w3.org/2000/svg';
const SLOW_MS = 250;
const MIN_MOVE = 0.05;
// Dots never shrink below this radius on screen. Zoomed far out, they grow in canvas
// units instead of disappearing, so a whole diagram still shows its flow.
const MIN_SCREEN_RADIUS = 1.5;
// After user input on a canvas, keep frames coming this long, so zoom and pan
// animations are drawn even when the loop would otherwise sleep.
const WAKE_MS = 600;

export function getCanvas(view: View | undefined): Canvas | undefined {
	if (view?.getViewType() !== 'canvas') return undefined;
	return (view as View & { canvas?: Canvas }).canvas;
}

function getPathEl(edge: CanvasEdge): SVGPathElement | null {
	return edge.path?.display
		?? edge.lineGroupEl?.querySelector<SVGPathElement>('path.canvas-display-path')
		?? null;
}

interface EdgeState {
	edge: CanvasEdge;
	color: string;
	reversed: boolean;
	dot: SVGCircleElement;
	radius: number;
	geometry: EdgeGeometry;
	visible: boolean;
	placed: boolean;
	painted: number;
	lastX: number;
	lastY: number;
}

interface CanvasRuntime {
	root: HTMLElement;
	edges: Map<CanvasEdge, EdgeState>;
	visible: EdgeState[];
	viewport: BBox | null;
	cull: boolean;
	radius: number;
	reduced: boolean;
	/** Whether the slow pass last saw this canvas on screen. */
	shown: boolean;
	geometryDirty: boolean;
	/** Something changed that the next frame must draw. */
	dirty: boolean;
	wakeUntil: number;
	unlisten: () => void;
}

export class Animator {
	private readonly point = { x: 0, y: 0 };
	private readonly paused = new WeakSet<Canvas>();
	private readonly runtimes = new Map<Canvas, CanvasRuntime>();
	private readonly controls = new Map<Canvas, HTMLElement>();
	private readonly controlObservers = new Map<Canvas, MutationObserver>();
	private readonly frames = new Map<Window, number>();
	private readonly loopGen = new Map<Window, number>();
	private readonly motion = new WeakMap<Window, MediaQueryList>();
	private readonly watchedDocs = new Map<Document, () => void>();
	private slowTimer = 0;
	private tick = 0;

	constructor() {
		this.slowTimer = window.setInterval(() => this.slowPass(), SLOW_MS);
	}

	setCanvases(next: Map<Canvas, HTMLElement>): void {
		for (const canvas of [...this.runtimes.keys()]) {
			const runtime = this.runtimes.get(canvas);
			if (runtime && next.get(canvas) === runtime.root) continue;
			this.dropCanvas(canvas);
		}
		for (const [canvas, root] of next) {
			if (!this.runtimes.has(canvas)) this.runtimes.set(canvas, this.createRuntime(canvas, root));
			this.ensureControlButton(root, canvas);
			this.watchDoc(root.doc);
		}
		this.pruneDocs();
		this.slowPass();
	}

	refresh(): void {
		this.slowPass();
	}

	stop(): void {
		if (this.slowTimer) {
			window.clearInterval(this.slowTimer);
			this.slowTimer = 0;
		}
		for (const win of [...this.frames.keys()]) this.stopLoop(win);
		this.loopGen.clear();
		for (const canvas of [...this.runtimes.keys()]) this.dropCanvas(canvas);
		for (const [doc, onChange] of this.watchedDocs) doc.removeEventListener('visibilitychange', onChange);
		this.watchedDocs.clear();
	}

	togglePaused(canvas: Canvas): void {
		const runtime = this.runtimes.get(canvas);
		if (this.paused.has(canvas)) {
			this.paused.delete(canvas);
			this.slowPass();
		} else {
			this.paused.add(canvas);
			if (runtime) this.clearEdges(runtime);
			this.syncLoops();
		}
		if (runtime) this.ensureControlButton(runtime.root, canvas);
	}

	private createRuntime(canvas: Canvas, root: HTMLElement): CanvasRuntime {
		const runtime: CanvasRuntime = {
			root,
			edges: new Map(),
			visible: [],
			viewport: null,
			cull: false,
			radius: RADIUS,
			reduced: false,
			shown: false,
			geometryDirty: true,
			dirty: true,
			wakeUntil: 0,
			unlisten: () => {},
		};
		const wake = (): void => this.wake(canvas, runtime);
		const onPointerMove = (event: PointerEvent): void => {
			if (event.buttons !== 0) wake();
		};
		const passive = { capture: true, passive: true };
		root.addEventListener('wheel', wake, passive);
		root.addEventListener('pointerdown', wake, passive);
		root.addEventListener('pointermove', onPointerMove, passive);
		root.addEventListener('touchmove', wake, passive);
		root.addEventListener('keydown', wake, true);
		// A resize changes what is in view without any input on the canvas.
		const resizeObserver = new (root.win as Window & { ResizeObserver: typeof ResizeObserver }).ResizeObserver(wake);
		resizeObserver.observe(root);
		runtime.unlisten = () => {
			resizeObserver.disconnect();
			root.removeEventListener('wheel', wake, passive);
			root.removeEventListener('pointerdown', wake, passive);
			root.removeEventListener('pointermove', onPointerMove, passive);
			root.removeEventListener('touchmove', wake, passive);
			root.removeEventListener('keydown', wake, true);
		};
		return runtime;
	}

	/** Draw on the next frame and keep frames coming for a moment. */
	private wake(canvas: Canvas, runtime: CanvasRuntime): void {
		runtime.dirty = true;
		runtime.wakeUntil = runtime.root.win.performance.now() + WAKE_MS;
		if (this.canvasAwake(canvas, runtime)) this.requestLoop(runtime.root.win);
	}

	private frame(win: Window): boolean {
		const now = win.performance.now();
		if (!this.windowNeedsFrames(win, now)) return false;
		const reduced = this.reducedMotion(win);
		this.tick++;
		for (const [canvas, runtime] of this.runtimes) {
			if (runtime.root.win !== win || !this.canvasAwake(canvas, runtime)) continue;
			this.drawCanvas(canvas, runtime, now, reduced);
		}
		return this.windowNeedsFrames(win, now);
	}

	private drawCanvas(canvas: Canvas, runtime: CanvasRuntime, now: number, reduced: boolean): void {
		const viewChanged = this.readViewport(canvas, runtime);
		const radius = radiusFor(canvas);
		const radiusChanged = Math.abs(radius - runtime.radius) > runtime.radius * 0.02;
		if (radiusChanged) runtime.radius = radius;
		if (viewChanged || runtime.geometryDirty || radiusChanged) {
			this.rebuildVisible(runtime);
			runtime.geometryDirty = false;
		}

		let bboxChanged = false;
		for (const state of runtime.visible) {
			if (this.refreshGeometry(state)) bboxChanged = true;
			this.place(runtime, state, now, reduced);
		}
		if (bboxChanged) {
			this.rebuildVisible(runtime);
			for (const state of runtime.visible) {
				if (state.painted === this.tick) continue;
				this.refreshGeometry(state);
				this.place(runtime, state, now, reduced);
			}
		}
		runtime.dirty = false;
	}

	private readViewport(canvas: Canvas, runtime: CanvasRuntime): boolean {
		const reading = viewportOf(canvas);
		if (reading === undefined) {
			if (!runtime.cull && runtime.viewport === null) return false;
			runtime.cull = false;
			runtime.viewport = null;
			return true;
		}
		if (!reading) return false;
		if (runtime.cull && sameBBox(runtime.viewport, reading)) return false;
		runtime.cull = true;
		runtime.viewport = copyBBox(reading);
		return true;
	}

	private rebuildVisible(runtime: CanvasRuntime): void {
		const view = runtime.viewport;
		const cull = runtime.cull && view !== null;
		const next: EdgeState[] = [];
		for (const state of runtime.edges.values()) {
			const on = !cull || hits(state.geometry, view, runtime.radius);
			this.setVisible(state, on);
			if (on) next.push(state);
		}
		runtime.visible = next;
	}

	private setVisible(state: EdgeState, visible: boolean): void {
		if (state.visible === visible) return;
		state.visible = visible;
		state.dot.classList.toggle('cfd-hidden', !visible);
		if (visible) state.placed = false;
	}

	private refreshGeometry(state: EdgeState): boolean {
		const path = getPathEl(state.edge);
		if (!path?.parentNode) return false;
		if (state.dot.parentNode !== path.parentNode) path.parentNode.appendChild(state.dot);
		const next = geometryFromPath(path, state.geometry);
		if (!next || next === state.geometry) return false;
		state.geometry = next;
		state.placed = false;
		return true;
	}

	private place(runtime: CanvasRuntime, state: EdgeState, now: number, reduced: boolean): void {
		const geom = state.geometry;
		const travelled = (now / 1000) * SPEED;
		positionAt(geom, reduced ? geom.length / 2 : state.reversed ? -travelled : travelled, this.point);
		const x = this.point.x;
		const y = this.point.y;
		state.painted = this.tick;
		if (state.radius !== runtime.radius) {
			state.radius = runtime.radius;
			state.dot.setAttribute('r', String(Math.round(runtime.radius * 100) / 100));
		}
		if (state.placed && Math.abs(x - state.lastX) < MIN_MOVE && Math.abs(y - state.lastY) < MIN_MOVE) return;
		state.dot.setAttribute('transform', `translate(${x},${y})`);
		state.lastX = x;
		state.lastY = y;
		state.placed = true;
	}

	private slowPass(): void {
		for (const [canvas, runtime] of this.runtimes) {
			if (this.paused.has(canvas)) continue;
			// Canvases nobody can see are left alone until they come back.
			if (!runtime.root.isShown() || runtime.root.doc.hidden) {
				runtime.shown = false;
				continue;
			}
			if (!runtime.shown) {
				// Back on screen: its size and view may be new, so redraw.
				runtime.shown = true;
				this.wake(canvas, runtime);
			}
			// The view can move without input on the canvas: window resize, zoom to fit,
			// a command. Catch that here, so a sleeping loop still notices.
			const view = viewportOf(canvas);
			const radius = radiusFor(canvas);
			if ((view && !sameBBox(runtime.viewport, view)) || Math.abs(radius - runtime.radius) > runtime.radius * 0.02) {
				this.wake(canvas, runtime);
			}
			const reduced = this.reducedMotion(runtime.root.win);
			let changed = false;
			if (runtime.reduced !== reduced) {
				runtime.reduced = reduced;
				for (const state of runtime.edges.values()) state.placed = false;
				runtime.dirty = true;
			}
			const seen = new Set<CanvasEdge>();
			for (const edge of canvas.edges.values()) {
				const data = edge.getData();
				const fill = resolveColor(data.flowDot?.color);
				if (!fill) continue;
				const path = getPathEl(edge);
				if (!path?.parentNode) continue;
				const geometry = geometryFromPath(path, runtime.edges.get(edge)?.geometry ?? null);
				if (!geometry) continue;
				seen.add(edge);
				const reversed = isReversed(data);
				const state = runtime.edges.get(edge);
				if (!state) {
					runtime.edges.set(edge, {
						edge,
						color: fill,
						reversed,
						dot: createDot(path, fill),
						radius: RADIUS,
						geometry,
						visible: false,
						placed: false,
						painted: 0,
						lastX: 0,
						lastY: 0,
					});
					changed = true;
					continue;
				}
				if (state.color !== fill) {
					state.color = fill;
					state.dot.dataset.fill = fill;
					state.dot.setCssProps({ '--cfd-color': fill });
					runtime.dirty = true;
				}
				if (state.reversed !== reversed) {
					state.reversed = reversed;
					state.placed = false;
					runtime.dirty = true;
				}
				if (state.geometry !== geometry) {
					state.geometry = geometry;
					state.placed = false;
					changed = true;
				}
				if (state.dot.parentNode !== path.parentNode) path.parentNode.appendChild(state.dot);
			}
			for (const [edge, state] of runtime.edges) {
				if (seen.has(edge)) continue;
				state.dot.remove();
				runtime.edges.delete(edge);
				changed = true;
			}
			if (changed) {
				runtime.geometryDirty = true;
				runtime.dirty = true;
			}
		}
		this.syncLoops();
	}

	private canvasAwake(canvas: Canvas, runtime: CanvasRuntime): boolean {
		return !this.paused.has(canvas)
			&& runtime.edges.size > 0
			&& runtime.root.isShown()
			&& !runtime.root.doc.hidden;
	}

	/**
	 * A canvas wants frames only while something on it moves or may have moved:
	 * dots in view that are animating, a change still to draw, or recent input.
	 * Otherwise the loop sleeps, and input or the slow pass wakes it.
	 */
	private canvasNeedsFrames(canvas: Canvas, runtime: CanvasRuntime, now: number): boolean {
		if (!this.canvasAwake(canvas, runtime)) return false;
		if (runtime.dirty || now < runtime.wakeUntil) return true;
		return runtime.visible.length > 0 && !this.reducedMotion(runtime.root.win);
	}

	private windowNeedsFrames(win: Window, now: number): boolean {
		for (const [canvas, runtime] of this.runtimes) {
			if (runtime.root.win === win && this.canvasNeedsFrames(canvas, runtime, now)) return true;
		}
		return false;
	}

	private syncLoops(): void {
		const needed = new Set<Window>();
		for (const [canvas, runtime] of this.runtimes) {
			const win = runtime.root.win;
			if (this.canvasNeedsFrames(canvas, runtime, win.performance.now())) needed.add(win);
		}
		for (const win of [...this.frames.keys()]) {
			if (!needed.has(win)) this.stopLoop(win);
		}
		for (const win of needed) this.requestLoop(win);
		for (const win of [...this.loopGen.keys()]) {
			if (win.closed) this.loopGen.delete(win);
		}
	}

	private requestLoop(win: Window): void {
		if (this.frames.has(win)) return;
		const gen = (this.loopGen.get(win) ?? 0) + 1;
		this.loopGen.set(win, gen);
		const loop = (): void => {
			if (this.loopGen.get(win) !== gen) return;
			if (!this.frame(win) || this.loopGen.get(win) !== gen) {
				if (this.loopGen.get(win) === gen) this.frames.delete(win);
				return;
			}
			this.frames.set(win, win.requestAnimationFrame(loop));
		};
		this.frames.set(win, win.requestAnimationFrame(loop));
	}

	private stopLoop(win: Window): void {
		const id = this.frames.get(win);
		if (id !== undefined) win.cancelAnimationFrame(id);
		this.frames.delete(win);
		this.loopGen.set(win, (this.loopGen.get(win) ?? 0) + 1);
	}

	private reducedMotion(win: Window): boolean {
		let query = this.motion.get(win);
		if (!query) {
			query = win.matchMedia('(prefers-reduced-motion: reduce)');
			this.motion.set(win, query);
		}
		return query.matches;
	}

	private watchDoc(doc: Document): void {
		if (this.watchedDocs.has(doc)) return;
		const onChange = (): void => this.syncLoops();
		doc.addEventListener('visibilitychange', onChange);
		this.watchedDocs.set(doc, onChange);
	}

	private pruneDocs(): void {
		const live = new Set<Document>();
		for (const runtime of this.runtimes.values()) live.add(runtime.root.doc);
		for (const [doc, onChange] of this.watchedDocs) {
			if (live.has(doc)) continue;
			doc.removeEventListener('visibilitychange', onChange);
			this.watchedDocs.delete(doc);
		}
	}

	private clearEdges(runtime: CanvasRuntime): void {
		for (const state of runtime.edges.values()) state.dot.remove();
		runtime.edges.clear();
		runtime.visible = [];
		runtime.geometryDirty = true;
		runtime.dirty = true;
	}

	private dropCanvas(canvas: Canvas): void {
		const runtime = this.runtimes.get(canvas);
		if (runtime) {
			this.clearEdges(runtime);
			runtime.unlisten();
		}
		this.controls.get(canvas)?.remove();
		this.controls.delete(canvas);
		this.controlObservers.get(canvas)?.disconnect();
		this.controlObservers.delete(canvas);
		this.runtimes.delete(canvas);
	}

	private ensureControlButton(root: HTMLElement, canvas: Canvas): void {
		const controls = root.querySelector<HTMLElement>('.canvas-controls');
		let group = this.controls.get(canvas);
		if (group && !root.contains(group)) {
			group.remove();
			this.controls.delete(canvas);
			group = undefined;
		}
		if (!group) {
			group = (controls ?? root).createDiv({ cls: 'canvas-control-group cfd-control' });
			const button = group.createDiv({ cls: 'canvas-control-item clickable-icon' });
			button.addEventListener('click', () => this.togglePaused(canvas));
			button.dataset.state = '';
			this.controls.set(canvas, group);
		}
		if (controls) {
			if (group.parentElement !== controls) controls.appendChild(group);
			group.removeClass('cfd-control-floating');
			this.controlObservers.get(canvas)?.disconnect();
			this.controlObservers.delete(canvas);
		} else {
			group.addClass('cfd-control-floating');
			if (!this.controlObservers.has(canvas)) {
				const observer = new MutationObserver(() => {
					if (root.querySelector('.canvas-controls')) this.ensureControlButton(root, canvas);
				});
				observer.observe(root, { childList: true, subtree: true });
				this.controlObservers.set(canvas, observer);
			}
		}
		const button = group.querySelector<HTMLElement>('.canvas-control-item');
		if (!button) return;
		const state = this.paused.has(canvas) ? 'paused' : 'running';
		if (button.dataset.state !== state) {
			button.dataset.state = state;
			setIcon(button, state === 'paused' ? 'play' : 'pause');
			setTooltip(button, state === 'paused' ? 'Play flow dots' : 'Pause flow dots', { placement: 'left' });
		}
	}
}

function createDot(path: SVGPathElement, fill: string): SVGCircleElement {
	const dot = path.doc.createElementNS(SVGNS, 'circle');
	dot.classList.add('cfd-dot', 'cfd-hidden');
	dot.setAttribute('r', String(RADIUS));
	dot.dataset.fill = fill;
	dot.setCssProps({ '--cfd-color': fill });
	path.parentNode?.appendChild(dot);
	return dot;
}

function viewportOf(canvas: Canvas): BBox | null | undefined {
	if (typeof canvas.getViewportBBox !== 'function') return undefined;
	const box = canvas.getViewportBBox();
	if (!box || !Number.isFinite(box.minX) || !Number.isFinite(box.minY) || !Number.isFinite(box.maxX) || !Number.isFinite(box.maxY)) {
		return null;
	}
	// An empty box means the canvas has no size yet (just shown, or hidden): no reading.
	if (box.maxX <= box.minX || box.maxY <= box.minY) return null;
	return box;
}

function radiusFor(canvas: Canvas): number {
	return Math.max(RADIUS, MIN_SCREEN_RADIUS / scaleOf(canvas));
}

function scaleOf(canvas: Canvas): number {
	if (typeof canvas.scale === 'number' && Number.isFinite(canvas.scale) && canvas.scale > 0) return canvas.scale;
	if (typeof canvas.zoom === 'number' && Number.isFinite(canvas.zoom)) {
		const scale = 2 ** canvas.zoom;
		if (Number.isFinite(scale) && scale > 0) return scale;
	}
	return 1;
}

function copyBBox(box: BBox): BBox {
	return { minX: box.minX, minY: box.minY, maxX: box.maxX, maxY: box.maxY };
}

function sameBBox(a: BBox | null, b: BBox): boolean {
	return a !== null && a.minX === b.minX && a.minY === b.minY && a.maxX === b.maxX && a.maxY === b.maxY;
}

function hits(geom: EdgeGeometry, view: BBox, margin: number): boolean {
	return geom.maxX + margin >= view.minX
		&& geom.minX - margin <= view.maxX
		&& geom.maxY + margin >= view.minY
		&& geom.minY - margin <= view.maxY;
}
