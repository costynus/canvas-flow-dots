import type { CanvasEdge, CanvasEdgeData, FlowDotData } from './types/canvas';

export function getFlowDot(edge: CanvasEdge): FlowDotData | undefined {
	return edge.getData().flowDot;
}

/**
 * Dots follow the arrow. Only an edge with an arrow at its start and none at its end
 * runs backwards (to → from); no arrows or arrows on both ends keep from → to.
 */
export function isReversed(data: CanvasEdgeData): boolean {
	return data.fromEnd === 'arrow' && data.toEnd === 'none';
}

export function setFlowDots(edges: CanvasEdge[], color: string | null): void {
	const canvas = edges[0]?.canvas;
	if (!canvas || canvas.readonly) return;
	let changed = false;
	for (const edge of edges) {
		if (edge.canvas !== canvas || (getFlowDot(edge)?.color ?? null) === color) continue;
		const data = { ...edge.getData() };
		if (color) data.flowDot = { color };
		else delete data.flowDot;
		edge.setData(data);
		changed = true;
	}
	// Obsidian records the history entry itself; an explicit pushHistory here made undo take two steps.
	if (changed) canvas.requestSave();
}
