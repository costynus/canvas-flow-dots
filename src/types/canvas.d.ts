export interface FlowDotData {
	color: string;
}

export interface CanvasEdgeData {
	id: string;
	flowDot?: FlowDotData;
	[k: string]: unknown;
}

export interface CanvasEdge {
	from: unknown;
	to: unknown;
	canvas: Canvas;
	path?: { display?: SVGPathElement };
	lineGroupEl?: SVGGElement;
	getData(): CanvasEdgeData;
	setData(data: CanvasEdgeData): void;
}

export interface Canvas {
	edges: Map<string, CanvasEdge>;
	selection: Set<unknown>;
	menu: CanvasMenu;
	readonly: boolean;
	requestSave(): void;
}

export interface CanvasMenu {
	menuEl: HTMLElement;
}
