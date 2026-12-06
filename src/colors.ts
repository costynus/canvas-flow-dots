export const PRESETS: Record<string, string> = {
	1: 'var(--color-red)',
	2: 'var(--color-orange)',
	3: 'var(--color-yellow)',
	4: 'var(--color-green)',
	5: 'var(--color-cyan)',
	6: 'var(--color-purple)',
};

export function resolveColor(color: unknown): string | null {
	if (typeof color !== 'string') return null;
	if (Object.prototype.hasOwnProperty.call(PRESETS, color)) return PRESETS[color] ?? null;
	return /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(color) ? color : null;
}
