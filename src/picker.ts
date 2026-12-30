import { setIcon, setTooltip } from 'obsidian';
import { PRESETS, resolveColor } from './colors';
import { getFlowDot, setFlowDots } from './edge-data';
import { isEdge } from './is-edge';
import type { Canvas, CanvasEdge } from './types/canvas';

// <input type="color"> only accepts #rrggbb.
function toInputColor(hex: string): string {
	const digits = hex.slice(1);
	if (digits.length <= 4) return '#' + [...digits.slice(0, 3)].map((d) => d + d).join('');
	return '#' + digits.slice(0, 6);
}

interface OpenPicker {
	el: HTMLElement;
	canvas: Canvas;
	anchor: HTMLElement;
	input: HTMLInputElement;
}

export class Picker {
	constructor(private readonly onApply: () => void = () => {}) {}

	private current: OpenPicker | null = null;
	private readonly buttons = new Map<Canvas, HTMLElement>();
	private readonly observers = new Map<Canvas, { menuEl: HTMLElement; observer: MutationObserver }>();

	sync(canvases: Iterable<Canvas>): void {
		const next = new Set(canvases);
		for (const canvas of this.observers.keys()) {
			if (!next.has(canvas)) this.detach(canvas);
		}
		for (const canvas of next) {
			const menuEl = canvas.menu?.menuEl;
			if (!menuEl) {
				this.detach(canvas);
				continue;
			}
			const previous = this.observers.get(canvas);
			if (previous?.menuEl !== menuEl) {
				previous?.observer.disconnect();
				const observer = new MutationObserver(() => this.render(canvas));
				observer.observe(menuEl, { childList: true, subtree: true });
				this.observers.set(canvas, { menuEl, observer });
			}
			this.render(canvas);
		}
	}

	detach(canvas: Canvas): void {
		if (this.current?.canvas === canvas) this.close();
		this.observers.get(canvas)?.observer.disconnect();
		this.observers.delete(canvas);
		this.buttons.get(canvas)?.remove();
		this.buttons.delete(canvas);
	}

	private render(canvas: Canvas): void {
		const edges = [...canvas.selection].filter(isEdge);
		const menuEl = canvas.menu?.menuEl;
		if (!menuEl) {
			this.detach(canvas);
			return;
		}
		const previousButton = this.buttons.get(canvas);
		if (previousButton && !menuEl.contains(previousButton)) {
			previousButton.remove();
			this.buttons.delete(canvas);
		}
		if (!edges.length || canvas.readonly) {
			if (this.current?.canvas === canvas) this.close();
			this.buttons.get(canvas)?.remove();
			this.buttons.delete(canvas);
			return;
		}

		let button = menuEl.querySelector<HTMLElement>('.cfd-menu-btn');
		if (!button) {
			const newButton = menuEl.createEl('button', { cls: 'clickable-icon cfd-menu-btn' });
			setIcon(newButton, 'circle-dot');
			setTooltip(newButton, 'Flow dot', { placement: 'top' });
			newButton.addEventListener('click', () => {
				if (this.current?.anchor === newButton) this.close();
				else this.open(canvas, newButton, menuEl);
			});
			this.buttons.set(canvas, newButton);
			button = newButton;
		}
		button.toggleClass('is-active', this.current?.canvas === canvas);
		if (this.current?.canvas === canvas) {
			this.current.anchor = button;
			this.renderState(edges);
		}
	}

	open(canvas: Canvas, anchor: HTMLElement, menuEl: HTMLElement): void {
		this.close();
		const doc = menuEl.doc;
		const el = doc.body.createDiv({ cls: 'cfd-picker' });
		const apply = (color: string | null): void => {
			if (canvas.readonly) {
				this.close();
				return;
			}
			const edges = [...canvas.selection].filter(isEdge);
			setFlowDots(edges, color);
			this.onApply();
			this.renderState(edges);
		};

		const off = el.createDiv({ cls: 'cfd-swatch cfd-off', attr: { 'data-color': '' } });
		setIcon(off, 'circle-off');
		setTooltip(off, 'Off', { placement: 'top' });
		off.addEventListener('click', () => apply(null));

		for (const key of Object.keys(PRESETS)) {
			const swatch = el.createDiv({ cls: 'cfd-swatch', attr: { 'data-color': key } });
			const color = PRESETS[key];
			if (color) swatch.setCssProps({ '--cfd-color': color });
			swatch.addEventListener('click', () => apply(key));
		}

		const custom = el.createDiv({ cls: 'cfd-swatch cfd-custom', attr: { 'data-color': 'custom' } });
		const input = custom.createEl('input', { type: 'color' });
		input.addEventListener('change', () => apply(input.value));
		custom.addEventListener('click', (event) => {
			if (event.target !== input) input.click();
		});

		const rect = menuEl.getBoundingClientRect();
		el.setCssProps({ '--cfd-left': `${rect.left + 48}px`, '--cfd-top': `${rect.bottom + 8}px` });
		this.current = { el, canvas, anchor, input };
		anchor.addClass('is-active');
		doc.addEventListener('pointerdown', this.onPointerDown, true);
		doc.addEventListener('keydown', this.onKeyDown);
		this.renderState([...canvas.selection].filter(isEdge));
	}

	close(): void {
		const doc = this.current?.el.doc;
		doc?.removeEventListener('pointerdown', this.onPointerDown, true);
		doc?.removeEventListener('keydown', this.onKeyDown);
		this.current?.anchor.removeClass('is-active');
		this.current?.el.remove();
		this.current = null;
	}

	destroy(): void {
		this.close();
		for (const canvas of this.observers.keys()) this.detach(canvas);
	}

	private renderState(edges: CanvasEdge[]): void {
		if (!this.current || !edges.length) return;
		const edge = edges.find((item) => getFlowDot(item)) ?? edges[0];
		if (!edge) return;
		const color = getFlowDot(edge)?.color ?? '';
		const isPreset = color === '' || Object.prototype.hasOwnProperty.call(PRESETS, color);
		this.current.el.querySelectorAll<HTMLElement>('.cfd-swatch').forEach((swatch) => {
			const key = swatch.getAttribute('data-color');
			swatch.toggleClass('cfd-active', isPreset ? key === color : key === 'custom');
		});
		if (!isPreset && resolveColor(color) && this.current.el.doc.activeElement !== this.current.input) {
			this.current.input.value = toInputColor(color);
		}
	}

	private readonly onPointerDown = (event: PointerEvent): void => {
		if (!this.current) return;
		if (!event.target) return;
		const target = event.target as Node;
		if (this.current.el.contains(target) || this.current.anchor.contains(target)) return;
		this.close();
	};

	private readonly onKeyDown = (event: KeyboardEvent): void => {
		if (event.key === 'Escape') this.close();
	};
}
