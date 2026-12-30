const count = Number(process.argv[2]);
if (!Number.isInteger(count) || count < 1) {
	console.error('Usage: node scripts/generate-canvas.mjs <edges>');
	process.exit(1);
}

const grid = gridFor(count);
const nodes = [];
const index = (row, col) => row * grid.cols + col;
for (let row = 0; row < grid.rows; row++) {
	for (let col = 0; col < grid.cols; col++) {
		nodes.push({
			id: `n${index(row, col)}`,
			type: 'text',
			text: '',
			x: col * 320,
			y: row * 180,
			width: 180,
			height: 48,
		});
	}
}

const edges = [];
const colors = ['1', '2', '3', '4', '5', '6'];
function pushEdge(from, to, fromSide, toSide) {
	if (edges.length >= count) return;
	edges.push({
		id: `e${edges.length + 1}`,
		fromNode: from,
		fromSide,
		toNode: to,
		toSide,
		toEnd: 'arrow',
		flowDot: { color: colors[edges.length % colors.length] },
	});
}

for (let row = 0; row < grid.rows && edges.length < count; row++) {
	for (let col = 0; col < grid.cols && edges.length < count; col++) {
		const id = `n${index(row, col)}`;
		if (col + 1 < grid.cols) pushEdge(id, `n${index(row, col + 1)}`, 'right', 'left');
		if (row + 1 < grid.rows) pushEdge(id, `n${index(row + 1, col)}`, 'bottom', 'top');
	}
}

process.stderr.write(`nodes ${nodes.length}, edges ${edges.length}\n`);
process.stdout.write(`${JSON.stringify({ nodes, edges }, null, '\t')}\n`);

function gridFor(edgeCount) {
	const side = Math.max(2, Math.ceil(Math.sqrt(edgeCount / 2)) + 2);
	let best = null;
	for (let rows = 1; rows <= side; rows++) {
		for (let cols = 1; cols <= side; cols++) {
			const horizontal = cols > 1 ? rows * (cols - 1) : 0;
			const vertical = rows > 1 ? cols * (rows - 1) : 0;
			const edges = horizontal + vertical;
			if (edges < edgeCount) continue;
			const nodes = rows * cols;
			if (!best || nodes < best.nodes || (nodes === best.nodes && edges < best.edges)) {
				best = { rows, cols, edges, nodes };
			}
		}
	}
	return best ?? { rows: 1, cols: edgeCount + 1, edges: edgeCount, nodes: edgeCount + 1 };
}
