const { Plugin, setIcon, setTooltip } = require('obsidian');

const SPEED = 90;
const RADIUS = 4.5;
const SVGNS = 'http://www.w3.org/2000/svg';

const PRESETS = {
  blue:   '#3d8bff',
  cyan:   '#19d3f0',
  green:  '#2ee59d',
  yellow: '#ffd60a',
  orange: '#ff8a1f',
  pink:   '#ff3d7f',
  violet: '#b066ff',
  white:  '#ffffff',
};
const LEGACY = { 1: 'pink', 2: 'orange', 3: 'yellow', 4: 'green', 5: 'cyan', 6: 'violet' };
function resolveColor(color) {
  if (typeof color !== 'string' && typeof color !== 'number') return null;
  if (Object.hasOwn(PRESETS, color)) return PRESETS[color];
  if (Object.hasOwn(LEGACY, color)) return PRESETS[LEGACY[color]];
  return typeof color === 'string' && /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(color)
    ? color
    : null;
}

const isEdge = (item) => item && item.from && item.to && typeof item.getData === 'function';

function getPathEl(edge) {
  return (edge.path && edge.path.display)
    || (edge.lineGroupEl && edge.lineGroupEl.querySelector('path.canvas-display-path'))
    || null;
}

function setFlowDot(edge, color) {
  const data = { ...edge.getData() };
  if (color) data.flowDot = { color };
  else delete data.flowDot;
  edge.setData(data);
  edge.canvas.requestSave();
}

module.exports = class CanvasFlowDots extends Plugin {
  onload() {
    this.start = performance.now();
    this.dots = new WeakMap();
    this.paused = new WeakSet();
    this.picker = null;

    this.addCommand({
      id: 'toggle',
      name: 'Toggle flow dots in current canvas',
      checkCallback: (checking) => {
        const view = this.app.workspace.activeLeaf && this.app.workspace.activeLeaf.view;
        const canvas = view && view.getViewType && view.getViewType() === 'canvas' && view.canvas;
        if (!canvas) return false;
        if (!checking) this.togglePaused(canvas);
        return true;
      },
    });

    this.registerDomEvent(document, 'pointerdown', (evt) => {
      if (!this.picker) return;
      if (this.picker.el.contains(evt.target) || this.picker.anchor.contains(evt.target)) return;
      this.closePicker();
    }, true);
    this.registerDomEvent(document, 'keydown', (evt) => {
      if (evt.key === 'Escape') this.closePicker();
    });

    const tick = (now) => {
      if (!document.hidden) this.frame(now);
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  onunload() {
    cancelAnimationFrame(this.raf);
    this.closePicker();
    document.querySelectorAll('circle.flow-dot, .flow-dot-control, .flow-dot-menu-btn')
      .forEach((el) => el.remove());
  }

  togglePaused(canvas) {
    if (this.paused.has(canvas)) this.paused.delete(canvas);
    else this.paused.add(canvas);
  }

  ensureControlButton(leaf, canvas) {
    const root = leaf.view.containerEl;
    let btn = root.querySelector('.flow-dot-control .canvas-control-item');
    if (!btn) {
      const controls = root.querySelector('.canvas-controls');
      const group = createDiv({ cls: 'canvas-control-group flow-dot-control' });
      if (!controls) group.addClass('flow-dot-control-floating');
      btn = group.createDiv({ cls: 'canvas-control-item clickable-icon' });
      btn.addEventListener('click', () => this.togglePaused(canvas));
      (controls || leaf.view.contentEl || root).appendChild(group);
      btn.dataset.state = '';
    }
    const state = this.paused.has(canvas) ? 'paused' : 'running';
    if (btn.dataset.state !== state) {
      btn.dataset.state = state;
      setIcon(btn, state === 'paused' ? 'play' : 'pause');
      setTooltip(btn, state === 'paused' ? 'Play flow dots' : 'Pause flow dots', { placement: 'left' });
    }
  }

  ensureMenuButton(leaf, canvas) {
    const edges = [...canvas.selection].filter(isEdge);
    const menuEl = leaf.view.containerEl.querySelector('.canvas-menu');
    if (!edges.length || !menuEl) {
      if (this.picker && this.picker.canvas === canvas) this.closePicker();
      return;
    }

    let btn = menuEl.querySelector('.flow-dot-menu-btn');
    if (!btn) {
      btn = menuEl.createEl('button', { cls: 'clickable-icon flow-dot-menu-btn' });
      setIcon(btn, 'circle-dot');
      setTooltip(btn, 'Flow dot', { placement: 'top' });
      btn.addEventListener('click', () => {
        if (this.picker) this.closePicker();
        else this.openPicker(canvas, btn, menuEl);
      });
    }
    btn.toggleClass('is-active', !!this.picker && this.picker.canvas === canvas);
    if (this.picker && this.picker.canvas === canvas) this.renderPickerState(edges);
  }

  openPicker(canvas, anchor, menuEl) {
    const el = document.body.createDiv({ cls: 'flow-dot-picker' });
    const apply = (color) => [...canvas.selection].filter(isEdge).forEach((e) => setFlowDot(e, color));

    const off = el.createDiv({ cls: 'flow-dot-swatch mod-off', attr: { 'data-color': '' } });
    setIcon(off, 'circle-off');
    setTooltip(off, 'Off', { placement: 'top' });
    off.addEventListener('click', () => apply(null));

    for (const key of Object.keys(PRESETS)) {
      const sw = el.createDiv({ cls: 'flow-dot-swatch', attr: { 'data-color': key } });
      sw.style.backgroundColor = PRESETS[key];
      sw.addEventListener('click', () => apply(key));
    }

    const custom = el.createDiv({ cls: 'flow-dot-swatch mod-custom', attr: { 'data-color': 'custom' } });
    const input = custom.createEl('input', { type: 'color' });
    input.addEventListener('input', () => apply(input.value));
    custom.addEventListener('click', (evt) => { if (evt.target !== input) input.click(); });

    const r = menuEl.getBoundingClientRect();
    el.style.left = `${r.left + 48}px`;
    el.style.top = `${r.bottom + 8}px`;

    this.picker = { el, canvas, anchor, input };
  }

  renderPickerState(edges) {
    const cfg = (edges.find((e) => e.getData().flowDot) || edges[0]).getData().flowDot;
    let color = cfg ? cfg.color : '';
    if ((typeof color === 'string' || typeof color === 'number') && Object.hasOwn(LEGACY, color)) {
      color = LEGACY[color];
    }
    const isPreset = color === '' || (typeof color === 'string' && Object.hasOwn(PRESETS, color));
    this.picker.el.querySelectorAll('.flow-dot-swatch').forEach((sw) => {
      const key = sw.getAttribute('data-color');
      sw.toggleClass('is-active', isPreset ? key === color : key === 'custom');
    });
    if (!isPreset && typeof color === 'string' && resolveColor(color)
      && document.activeElement !== this.picker.input) this.picker.input.value = color;
  }

  closePicker() {
    if (!this.picker) return;
    this.picker.el.remove();
    this.picker = null;
  }

  removeDots(canvas) {
    for (const edge of canvas.edges.values()) {
      const dot = this.dots.get(edge);
      if (dot) { dot.remove(); this.dots.delete(edge); }
    }
  }

  frame(now) {
    const t = (now - this.start) / 1000;
    for (const leaf of this.app.workspace.getLeavesOfType('canvas')) {
      const canvas = leaf.view && leaf.view.canvas;
      if (!canvas || !canvas.edges) continue;

      this.ensureControlButton(leaf, canvas);
      this.ensureMenuButton(leaf, canvas);
      if (this.paused.has(canvas)) { this.removeDots(canvas); continue; }

      for (const edge of canvas.edges.values()) {
        const cfg = edge.getData().flowDot;
        let dot = this.dots.get(edge);

        if (!cfg) {
          if (dot) { dot.remove(); this.dots.delete(edge); }
          continue;
        }

        const fill = resolveColor(cfg.color);
        if (!fill) {
          if (dot) { dot.remove(); this.dots.delete(edge); }
          continue;
        }

        const path = getPathEl(edge);
        if (!path) continue;

        if (!dot || dot.parentNode !== path.parentNode) {
          if (dot) dot.remove();
          dot = document.createElementNS(SVGNS, 'circle');
          dot.classList.add('flow-dot');
          dot.setAttribute('r', String(RADIUS));
          path.parentNode.appendChild(dot);
          this.dots.set(edge, dot);
        }
        if (dot.dataset.fill !== fill) {
          dot.dataset.fill = fill;
          dot.style.fill = fill;
          dot.style.color = fill;
        }

        const len = path.getTotalLength();
        if (!len) continue;
        const p = path.getPointAtLength((t * SPEED) % len);
        dot.setAttribute('cx', p.x);
        dot.setAttribute('cy', p.y);
      }
    }
  }
};
