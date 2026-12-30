import { ItemView, Plugin } from 'obsidian';
import { Animator, getCanvas } from './animator';
import { Picker } from './picker';
import type { Canvas } from './types/canvas';

export default class CanvasFlowDots extends Plugin {
	private animator: Animator | null = null;
	private picker: Picker | null = null;

	onload(): void {
		this.animator = new Animator();
		this.picker = new Picker(() => this.animator?.refresh());
		this.registerEvent(this.app.workspace.on('layout-change', () => this.syncCanvases()));
		this.registerEvent(this.app.workspace.on('active-leaf-change', () => this.picker?.close()));
		this.app.workspace.onLayoutReady(() => this.syncCanvases());

		this.addCommand({
			id: 'toggle',
			name: 'Toggle flow dots in current canvas',
			checkCallback: (checking) => {
				const canvas = getCanvas(this.app.workspace.getActiveViewOfType(ItemView) ?? undefined);
				if (!canvas) return false;
				if (!checking) this.animator?.togglePaused(canvas);
				return true;
			},
		});
	}

	onunload(): void {
		this.animator?.stop();
		this.picker?.destroy();
		this.animator = null;
		this.picker = null;
	}

	private syncCanvases(): void {
		if (!this.picker || !this.animator) return;
		const next = new Map<Canvas, HTMLElement>();
		for (const leaf of this.app.workspace.getLeavesOfType('canvas')) {
			const canvas = getCanvas(leaf.view);
			if (!canvas) continue;
			next.set(canvas, leaf.view.containerEl);
		}
		this.picker.sync(next.keys());
		this.animator.setCanvases(next);
	}
}
