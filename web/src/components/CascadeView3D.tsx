import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import type { Tally } from '../engine/protocol';
import { effectiveBackground } from '../chartExport';
import { formatNumber } from '../units';

interface Props {
  trajectories: Tally['trajectories'];
  /** Target thickness (nm), for the outline box. */
  thicknessNm: number;
  showRecoils: boolean;
  /** Text alternative for screen readers. */
  description: string;
  /** Receives the canvas, for PNG export. */
  canvasRef?: RefObject<HTMLCanvasElement | null>;
}

const HEIGHT = 380;
const VIEWS = {
  oblique: { yaw: -0.6, pitch: 0.4 },
  side: { yaw: 0, pitch: 0 },
  top: { yaw: 0, pitch: Math.PI / 2 },
  beam: { yaw: Math.PI / 2, pitch: 0 },
};
type View = { yaw: number; pitch: number };

/**
 * 3D view of ion paths and recoil cascades, drawn on a canvas with an
 * orthographic projection. Drag or use the arrow keys to turn it; +/− zoom.
 */
export default function CascadeView3D({ trajectories, thicknessNm, showRecoils, description, canvasRef: externalRef }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const ownRef = useRef<HTMLCanvasElement>(null);
  const canvasRef = externalRef ?? ownRef;
  const helpId = useId();
  const [width, setWidth] = useState(640);
  const [scheme, setScheme] = useState(0);
  const [view, setView] = useState<View>(VIEWS.oblique);
  const [zoom, setZoom] = useState(1);
  // null = all recorded ions; otherwise an index into `trajectories`.
  const [only, setOnly] = useState<number | null>(null);
  const drag = useRef<{ x: number; y: number; view: View } | null>(null);

  const shown = only !== null && only < trajectories.length ? [trajectories[only]] : trajectories;

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.max(260, entry.contentRect.width)));
    ro.observe(el);
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const onScheme = () => setScheme((s) => s + 1);
    mq.addEventListener('change', onScheme);
    return () => {
      ro.disconnect();
      mq.removeEventListener('change', onScheme);
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(HEIGHT * dpr);
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const css = getComputedStyle(document.documentElement);
    const color = (name: string) => css.getPropertyValue(name).trim();
    // Opaque background so a saved PNG matches the screen.
    ctx.fillStyle = effectiveBackground(canvas);
    ctx.fillRect(0, 0, width, HEIGHT);

    // Extent of what is drawn.
    let maxX = 0;
    let maxL = 0;
    const visit = (p: [number, number, number]) => {
      maxX = Math.max(maxX, p[0]);
      maxL = Math.max(maxL, Math.abs(p[1]), Math.abs(p[2]));
    };
    for (const t of shown) {
      t.ion.forEach(visit);
      if (showRecoils) t.recoils.forEach((r) => r.forEach(visit));
    }
    const x1 = Math.min(thicknessNm, Math.max(maxX * 1.1, thicknessNm * 0.02)) || 1;
    const l1 = Math.max(maxL * 1.1, x1 * 0.05) || 1;

    const cy = Math.cos(view.yaw), syw = Math.sin(view.yaw);
    const cp = Math.cos(view.pitch), sp = Math.sin(view.pitch);
    const diag = Math.hypot(x1, 2 * l1, 2 * l1);
    const scale = (Math.min(width - 40, HEIGHT - 60) / diag) * zoom;
    const ox = width / 2;
    const oy = HEIGHT / 2 + 8;
    const project = (x: number, y: number, z: number): [number, number] => {
      const a = x - x1 / 2;
      const a2 = a * cy + z * syw;
      const c2 = -a * syw + z * cy;
      const b2 = y * cp - c2 * sp;
      return [ox + a2 * scale, oy + b2 * scale];
    };

    // Target outline: surface face solid, the rest dashed.
    const corners = (x: number) => [
      project(x, -l1, -l1),
      project(x, l1, -l1),
      project(x, l1, l1),
      project(x, -l1, l1),
    ];
    const front = corners(0);
    const back = corners(x1);
    ctx.lineWidth = 1;
    ctx.strokeStyle = color('--grid');
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
      ctx.moveTo(...back[i]);
      ctx.lineTo(...back[(i + 1) % 4]);
      ctx.moveTo(...front[i]);
      ctx.lineTo(...back[i]);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = color('--axis');
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    front.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p)));
    ctx.closePath();
    ctx.stroke();
    ctx.font = '12px system-ui, sans-serif';
    ctx.fillStyle = color('--text-muted');
    ctx.textAlign = 'left';
    // Label the surface under its lowest corner on screen, clear of the paths.
    const low = front.reduce((a, b) => (b[1] > a[1] ? b : a));
    ctx.textAlign = 'center';
    ctx.fillText('Surface', Math.min(width - 30, Math.max(30, low[0])), Math.min(HEIGHT - 22, low[1] + 15));

    // Paths.
    const drawPath = (pts: [number, number, number][]) => {
      ctx.beginPath();
      pts.forEach((p, i) => {
        const [sx, sy] = project(p[0], p[1], p[2]);
        if (i) ctx.lineTo(sx, sy);
        else ctx.moveTo(sx, sy);
      });
      ctx.stroke();
    };
    if (showRecoils) {
      ctx.strokeStyle = color('--series-2');
      ctx.globalAlpha = 0.6;
      ctx.lineWidth = 1;
      for (const t of shown) t.recoils.forEach(drawPath);
    }
    ctx.globalAlpha = 0.9;
    ctx.strokeStyle = color('--series-1');
    ctx.lineWidth = 1.4;
    for (const t of shown) drawPath(t.ion);
    ctx.globalAlpha = 1;

    // Axis key in the corner: depth, Y and Z directions.
    const key = (dx: number, dy: number, dz: number): [number, number] => {
      const a2 = dx * cy + dz * syw;
      const c2 = -dx * syw + dz * cy;
      return [a2, dy * cp - c2 * sp];
    };
    const kx = 40, ky = HEIGHT - 34, len = 22;
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = color('--text-muted');
    ctx.fillStyle = color('--text-muted');
    ctx.textAlign = 'center';
    for (const [name, d] of [['Depth', key(1, 0, 0)], ['Y', key(0, 1, 0)], ['Z', key(0, 0, 1)]] as const) {
      const ex = kx + d[0] * len, ey = ky + d[1] * len;
      ctx.beginPath();
      ctx.moveTo(kx, ky);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      if (Math.hypot(d[0], d[1]) > 0.2) ctx.fillText(name, kx + d[0] * (len + 12), ky + d[1] * (len + 12) + 4);
    }
    ctx.textAlign = 'right';
    ctx.fillText(`Box: ${formatNumber(x1)} nm deep × ${formatNumber(2 * l1)} nm wide`, width - 8, HEIGHT - 8);
  }, [shown, thicknessNm, showRecoils, width, scheme, view, zoom, canvasRef]);

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    drag.current = { x: e.clientX, y: e.clientY, view };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d) return;
    setView({
      yaw: d.view.yaw + (e.clientX - d.x) * 0.01,
      pitch: Math.max(-Math.PI / 2, Math.min(Math.PI / 2, d.view.pitch + (e.clientY - d.y) * 0.01)),
    });
  }
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const step = e.shiftKey ? 0.3 : 0.1;
    const turn: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (turn[e.key]) {
      e.preventDefault();
      const [dy, dp] = turn[e.key];
      setView((v) => ({ yaw: v.yaw + dy, pitch: Math.max(-Math.PI / 2, Math.min(Math.PI / 2, v.pitch + dp)) }));
    } else if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      setZoom((z) => Math.min(8, z * 1.25));
    } else if (e.key === '-' || e.key === '_') {
      e.preventDefault();
      setZoom((z) => Math.max(0.25, z / 1.25));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setView(VIEWS.oblique);
      setZoom(1);
    }
  }

  const ionLabel = only === null ? `All ${trajectories.length} ions` : `Ion ${trajectories[only]?.ionIndex + 1}`;

  return (
    <div className="cascade-3d">
      <div className="cascade-controls">
        <div className="cascade-group" role="group" aria-label="Viewpoint">
          <button type="button" className="button-secondary" onClick={() => setView(VIEWS.oblique)}>Angled</button>
          <button type="button" className="button-secondary" onClick={() => setView(VIEWS.side)}>Side</button>
          <button type="button" className="button-secondary" onClick={() => setView(VIEWS.top)}>Top</button>
          <button type="button" className="button-secondary" onClick={() => setView(VIEWS.beam)}>Along beam</button>
          <button type="button" className="button-secondary" onClick={() => setZoom((z) => Math.min(8, z * 1.25))} aria-label="Zoom in">+</button>
          <button type="button" className="button-secondary" onClick={() => setZoom((z) => Math.max(0.25, z / 1.25))} aria-label="Zoom out">−</button>
        </div>
        <div className="cascade-group" role="group" aria-label="Which ions">
          <button
            type="button"
            className="button-secondary"
            onClick={() => setOnly((o) => (o === null ? trajectories.length - 1 : o === 0 ? null : o - 1))}
            aria-label="Previous ion"
          >
            ‹
          </button>
          <span className="cascade-ion" aria-live="polite">{ionLabel}</span>
          <button
            type="button"
            className="button-secondary"
            onClick={() => setOnly((o) => (o === null ? 0 : o >= trajectories.length - 1 ? null : o + 1))}
            aria-label="Next ion"
          >
            ›
          </button>
        </div>
      </div>
      <div
        ref={wrapRef}
        className="cascade-canvas"
        tabIndex={0}
        role="group"
        aria-label="3D view of ion paths"
        aria-describedby={helpId}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        onKeyDown={onKeyDown}
      >
        <canvas ref={canvasRef} style={{ width, height: HEIGHT }} role="img" aria-label={`${description} Showing ${ionLabel.toLowerCase()}.`} />
      </div>
      <p id={helpId} className="hint">
        Drag, or focus the view and use the arrow keys, to turn it (Shift for bigger steps); + and − zoom; Home resets. The ion enters at the
        center of the surface face.
      </p>
    </div>
  );
}
