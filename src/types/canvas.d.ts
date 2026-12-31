export interface FlowDotData {
	color: string;
}

export interface CanvasEdgeData {
	id: string;
	flowDot?: FlowDotData;
	/** Missing means 'none'. */
	fromEnd?: string;
	/** Missing means 'arrow'. */
	toEnd?: string;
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

export interface BBox {
	minX: number;
	minY: number;
	maxX: number;
	maxY: number;
}

export interface Canvas {
	edges: Map<string, CanvasEdge>;
	selection: Set<unknown>;
	menu: CanvasMenu;
	readonly: boolean;
	requestSave(): void;
	getViewportBBox?(): BBox;
	scale?: number;
	zoom?: number;
}

export interface CanvasMenu {
	menuEl: HTMLElement;
}
