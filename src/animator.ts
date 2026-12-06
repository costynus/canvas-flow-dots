import { setIcon, setTooltip, View } from 'obsidian';
import { resolveColor } from './colors';
import { getFlowDot } from './edge-data';
import type { Canvas, CanvasEdge } from './types/canvas';

const SPEED = 90;
const RADIUS = 4.5;
const SVGNS = 'http://www.w3.org/2000/svg';

export function getCanvas(view: View | undefined): Canvas | undefined {
	if (view?.getViewType() !== 'canvas') return undefined;
	return (view as View & { canvas?: Canvas }).canvas;
}

function getPathEl(edge: CanvasEdge): SVGPathElement | null {
	return edge.path?.display
		?? edge.lineGroupEl?.querySelector<SVGPathElement>('path.canvas-display-path')
		?? null;
}

export class Animator {
	private readonly startTime = performance.now();
	private readonly dots = new WeakMap<CanvasEdge, SVGCircleElement>();
	private readonly renderedDots = new Set<SVGCircleElement>();
	private readonly paused = new WeakSet<Canvas>();
	private readonly canvases = new Map<Canvas, HTMLElement>();
	private readonly controls = new Map<Canvas, HTMLElement>();
	private readonly controlObservers = new Map<Canvas, MutationObserver>();
	private frameId: number | null = null;

	setCanvases(next: Map<Canvas, HTMLElement>): void {
		for (const [canvas, root] of this.canvases) {
			if (next.get(canvas) === root) continue;
			this.removeDots(canvas);
			this.controls.get(canvas)?.remove();
			this.controls.delete(canvas);
			this.controlObservers.get(canvas)?.disconnect();
			this.controlObservers.delete(canvas);
		}
		this.canvases.clear();
		for (const [canvas, root] of next) {
			this.canvases.set(canvas, root);
			this.ensureControlButton(root, canvas);
		}
		if (this.canvases.size) this.start();
		else {
			this.stopFrames();
			for (const dot of this.renderedDots) dot.remove();
			this.renderedDots.clear();
		}
	}

	private start(): void {
		if (this.frameId !== null) return;
		this.frameId = window.requestAnimationFrame(this.tick);
	}

	stop(): void {
		this.stopFrames();
		for (const observer of this.controlObservers.values()) observer.disconnect();
		this.controlObservers.clear();
		for (const control of this.controls.values()) control.remove();
		this.controls.clear();
		this.canvases.clear();
		for (const dot of this.renderedDots) dot.remove();
		this.renderedDots.clear();
	}

	private stopFrames(): void {
		if (this.frameId !== null) window.cancelAnimationFrame(this.frameId);
		this.frameId = null;
	}

	togglePaused(canvas: Canvas): void {
		if (this.paused.has(canvas)) this.paused.delete(canvas);
		else this.paused.add(canvas);
		const root = this.canvases.get(canvas);
		if (root) this.ensureControlButton(root, canvas);
	}

	private readonly tick = (now: number): void => {
		this.frame(now);
		this.frameId = window.requestAnimationFrame(this.tick);
	};

	private frame(now: number): void {
		for (const dot of this.renderedDots) {
			if (!dot.isConnected) this.renderedDots.delete(dot);
		}
		const time = (now - this.startTime) / 1000;
		for (const [canvas, root] of this.canvases) {
			if (root.doc.hidden) continue;
			if (this.paused.has(canvas)) {
				this.removeDots(canvas);
				continue;
			}

			for (const edge of canvas.edges.values()) {
				const config = getFlowDot(edge);
				let dot = this.dots.get(edge);
				const fill = config && resolveColor(config.color);
				if (!fill) {
					if (dot) {
						dot.remove();
						this.renderedDots.delete(dot);
						this.dots.delete(edge);
					}
					continue;
				}

				const path = getPathEl(edge);
				if (!path?.parentNode) continue;
				if (!dot || dot.parentNode !== path.parentNode) {
					if (dot) {
						dot.remove();
						this.renderedDots.delete(dot);
					}
					dot = path.doc.createElementNS(SVGNS, 'circle');
					dot.classList.add('cfd-dot');
					dot.setAttribute('r', String(RADIUS));
					path.parentNode.appendChild(dot);
					this.dots.set(edge, dot);
					this.renderedDots.add(dot);
				}
				if (dot.dataset.fill !== fill) {
					dot.dataset.fill = fill;
					dot.setCssProps({ '--cfd-color': fill });
				}

				const length = path.getTotalLength();
				if (!length) continue;
				const point = path.getPointAtLength((time * SPEED) % length);
				dot.setAttribute('cx', String(point.x));
				dot.setAttribute('cy', String(point.y));
			}
		}
	}

	private removeDots(canvas: Canvas): void {
		for (const edge of canvas.edges.values()) {
			const dot = this.dots.get(edge);
			if (dot) {
				dot.remove();
				this.renderedDots.delete(dot);
				this.dots.delete(edge);
			}
		}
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
