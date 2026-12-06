import type { CanvasEdge } from './types/canvas';

export function isEdge(x: unknown): x is CanvasEdge {
	return typeof x === 'object'
		&& x !== null
		&& 'from' in x && Boolean(x.from)
		&& 'to' in x && Boolean(x.to)
		&& 'getData' in x && typeof x.getData === 'function';
}
