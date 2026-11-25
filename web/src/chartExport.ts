/**
 * Saves an on-screen SVG chart as a standalone SVG or PNG image.
 *
 * Charts are styled with CSS custom properties (colors follow the light/dark
 * theme), which a standalone file can't see. The exporter copies each element's
 * computed presentation styles onto a clone, then adds the title, legend and axis
 * labels, which live in HTML around the chart on the page.
 */

export interface ExportLegendItem {
  label: string;
  /** CSS custom property holding the color, e.g. "--series-1". */
  colorVar: string;
  dash?: string;
}

export interface ExportInfo {
  title: string;
  xLabel?: string;
  yLabel?: string;
  legend?: ExportLegendItem[];
}

const STYLE_PROPS = [
  'fill',
  'fill-opacity',
  'stroke',
  'stroke-width',
  'stroke-dasharray',
  'stroke-opacity',
  'stroke-linecap',
  'stroke-linejoin',
  'opacity',
  'font-family',
  'font-size',
  'font-weight',
  'text-anchor',
  'dominant-baseline',
  'visibility',
  'display',
];

const SVG_NS = 'http://www.w3.org/2000/svg';

function inlineStyles(source: Element, target: Element) {
  const cs = getComputedStyle(source);
  const style = STYLE_PROPS.map((p) => `${p}:${cs.getPropertyValue(p)}`).join(';');
  // A CSS transform (react-charts places axis groups with translate3d) becomes
  // an SVG transform attribute; the computed matrix(...) is valid SVG syntax.
  if (source instanceof SVGElement && source.style.transform && cs.transform !== 'none') {
    target.setAttribute('transform', cs.transform);
  }
  target.setAttribute('style', style);
  target.removeAttribute('class');
  for (let i = 0; i < source.children.length; i++) inlineStyles(source.children[i], target.children[i]);
}

function el(name: string, attrs: Record<string, string | number>, text?: string): SVGElement {
  const e = document.createElementNS(SVG_NS, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e;
}

/** Slug for file names: "Where ions stop (% per nm)" → "where-ions-stop-per-nm". */
export function fileSlug(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'chart';
}

/** Builds the standalone SVG markup for `svg` with title, legend and axis labels. */
export function standaloneSvg(svg: SVGSVGElement, info: ExportInfo): { markup: string; width: number; height: number } {
  // Charts draw tick labels outside the SVG box (overflow: visible), so measure
  // everything that is drawn and widen the view to fit it.
  const box = svg.getBoundingClientRect();
  let x0 = 0, y0 = 0, x1 = box.width, y1 = box.height;
  for (const node of svg.querySelectorAll('text, path, line, rect, circle')) {
    let hidden = false;
    for (let e: Element | null = node; e && e !== svg.parentElement; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) hidden = true;
    }
    if (hidden) continue;
    const r = node.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    x0 = Math.min(x0, r.left - box.left);
    y0 = Math.min(y0, r.top - box.top);
    x1 = Math.max(x1, r.right - box.left);
    y1 = Math.max(y1, r.bottom - box.top);
  }
  x0 = Math.floor(x0) - 2;
  y0 = Math.floor(y0) - 2;
  const w = Math.max(200, Math.ceil(x1) + 2 - x0);
  const h = Math.max(100, Math.ceil(y1) + 2 - y0);
  const root = getComputedStyle(document.documentElement);
  const color = (v: string) => root.getPropertyValue(v).trim() || '#000';
  const body = getComputedStyle(document.body);
  const bg = effectiveBackground(svg);
  const fg = body.color || '#000';
  const font = body.fontFamily || 'sans-serif';

  const legend = info.legend ?? [];
  const pad = 16;
  const top = pad + 22 + (legend.length > 1 ? 22 : 0) + (info.yLabel ? 20 : 4);
  const bottom = info.xLabel ? 34 : 12;
  const W = w + 2 * pad;
  const H = top + h + bottom;

  const out = el('svg', { xmlns: SVG_NS, width: W, height: H, viewBox: `0 0 ${W} ${H}`, 'font-family': font });
  out.appendChild(el('rect', { x: 0, y: 0, width: W, height: H, fill: bg }));
  out.appendChild(el('text', { x: pad, y: pad + 15, fill: fg, 'font-size': 16, 'font-weight': 600 }, info.title));
  if (legend.length > 1) {
    let x = pad;
    const y = pad + 22 + 14;
    for (const item of legend) {
      out.appendChild(el('line', { x1: x, x2: x + 22, y1: y - 4, y2: y - 4, stroke: color(item.colorVar), 'stroke-width': 2.5, ...(item.dash ? { 'stroke-dasharray': item.dash } : {}) }));
      const t = el('text', { x: x + 28, y, fill: fg, 'font-size': 13 }, item.label);
      out.appendChild(t);
      x += 28 + item.label.length * 7.5 + 18;
    }
  }
  if (info.yLabel) out.appendChild(el('text', { x: pad, y: top - 6, fill: fg, 'font-size': 13 }, info.yLabel));

  const clone = svg.cloneNode(true) as SVGSVGElement;
  inlineStyles(svg, clone);
  clone.setAttribute('x', String(pad));
  clone.setAttribute('y', String(top));
  clone.setAttribute('width', String(w));
  clone.setAttribute('height', String(h));
  clone.setAttribute('viewBox', `${x0} ${y0} ${w} ${h}`);
  out.appendChild(clone);

  if (info.xLabel) out.appendChild(el('text', { x: pad + w / 2, y: top + h + 26, fill: fg, 'font-size': 13, 'text-anchor': 'middle' }, info.xLabel));

  return { markup: '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(out), width: W, height: H };
}

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Downloads the chart as `<slug>.svg` or `<slug>.png` (PNG at 2× for sharp text). */
export async function exportChart(svg: SVGSVGElement, info: ExportInfo, format: 'svg' | 'png'): Promise<void> {
  const { markup, width, height } = standaloneSvg(svg, info);
  const name = `${fileSlug(info.title)}.${format}`;
  const svgBlob = new Blob([markup], { type: 'image/svg+xml' });
  if (format === 'svg') return save(svgBlob, name);

  const url = URL.createObjectURL(svgBlob);
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('The chart image could not be drawn.'));
      img.src = url;
    });
    const scale = 2;
    const canvas = document.createElement('canvas');
    canvas.width = width * scale;
    canvas.height = height * scale;
    const ctx = canvas.getContext('2d')!;
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0, width, height);
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!png) throw new Error('The browser could not make a PNG.');
    save(png, name);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Downloads a canvas drawing as `<slug>.png`. */
export async function exportCanvas(canvas: HTMLCanvasElement, title: string): Promise<void> {
  const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!png) throw new Error('The browser could not make a PNG.');
  save(png, `${fileSlug(title)}.png`);
}

/** Background color actually showing behind `el` (first opaque ancestor). */
export function effectiveBackground(el: Element | null): string {
  for (let e = el; e; e = e.parentElement) {
    const bg = getComputedStyle(e).backgroundColor;
    if (bg && bg !== 'transparent' && !/rgba\(.*,\s*0\)$/.test(bg)) return bg;
  }
  return '#fff';
}
