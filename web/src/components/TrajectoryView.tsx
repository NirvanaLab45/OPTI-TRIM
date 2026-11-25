import { useEffect, useRef, useState, type RefObject } from 'react';
import type { Tally } from '../engine/protocol';
import { effectiveBackground } from '../chartExport';
import { formatNumber } from '../units';
import { linearTicks } from './ticks';

interface Props {
  trajectories: Tally['trajectories'];
  /** Layer interfaces (depth in nm) and names, for boundary lines. */
  layers: { endNm: number; name: string }[];
  showRecoils: boolean;
  /** Text alternative for screen readers. */
  description: string;
  /** Receives the canvas, for PNG export. */
  canvasRef?: RefObject<HTMLCanvasElement | null>;
}

const HEIGHT = 340;
const M = { top: 14, right: 16, bottom: 42, left: 60 };

/** Side view of ion paths: depth across, lateral position (y) down. */
export default function TrajectoryView({ trajectories, layers, showRecoils, description, canvasRef: externalRef }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const ownRef = useRef<HTMLCanvasElement>(null);
  const canvasRef = externalRef ?? ownRef;
  const [width, setWidth] = useState(640);
  const [scheme, setScheme] = useState(0);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.max(280, entry.contentRect.width)));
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
    // Opaque background so a saved PNG matches the screen.
    ctx.fillStyle = effectiveBackground(canvas);
    ctx.fillRect(0, 0, width, HEIGHT);
    const css = getComputedStyle(document.documentElement);
    const color = (name: string) => css.getPropertyValue(name).trim();

    // Extent: deepest point reached (capped at the target), widest lateral spread.
    let maxX = 0;
    let maxY = 0;
    for (const t of trajectories) {
      for (const p of t.ion) {
        maxX = Math.max(maxX, p[0]);
        maxY = Math.max(maxY, Math.abs(p[1]));
      }
      if (showRecoils) for (const r of t.recoils) for (const p of r) {
        maxX = Math.max(maxX, p[0]);
        maxY = Math.max(maxY, Math.abs(p[1]));
      }
    }
    const thickness = layers.length ? layers[layers.length - 1].endNm : maxX;
    const x1 = Math.min(thickness, Math.max(maxX * 1.1, thickness * 0.02)) || 1;
    const y1 = Math.max(maxY * 1.1, x1 * 0.05) || 1;
    const pw = width - M.left - M.right;
    const ph = HEIGHT - M.top - M.bottom;
    const sx = (v: number) => M.left + (v / x1) * pw;
    const sy = (v: number) => M.top + ph / 2 + (v / y1) * (ph / 2);

    // Grid, axes and tick labels.
    ctx.font = '12px system-ui, sans-serif';
    ctx.lineWidth = 1;
    ctx.strokeStyle = color('--grid');
    ctx.fillStyle = color('--tick');
    ctx.textAlign = 'center';
    for (const v of linearTicks(0, x1)) {
      ctx.beginPath();
      ctx.moveTo(sx(v), M.top);
      ctx.lineTo(sx(v), M.top + ph);
      ctx.stroke();
      ctx.fillText(formatNumber(v), sx(v), M.top + ph + 16);
    }
    ctx.textAlign = 'right';
    for (const v of linearTicks(-y1, y1, 4)) {
      ctx.beginPath();
      ctx.moveTo(M.left, sy(v));
      ctx.lineTo(M.left + pw, sy(v));
      ctx.stroke();
      ctx.fillText(formatNumber(v), M.left - 6, sy(v) + 4);
    }
    ctx.fillStyle = color('--text-muted');
    ctx.textAlign = 'center';
    ctx.fillText('Depth (nm)', M.left + pw / 2, HEIGHT - 6);
    ctx.save();
    ctx.translate(14, M.top + ph / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText('Lateral position (nm)', 0, 0);
    ctx.restore();

    // Surface and layer interfaces.
    ctx.strokeStyle = color('--axis');
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(sx(0), M.top);
    ctx.lineTo(sx(0), M.top + ph);
    ctx.stroke();
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = 1;
    ctx.textAlign = 'left';
    ctx.fillStyle = color('--text-muted');
    let start = 0;
    for (const l of layers) {
      if (start < x1) ctx.fillText(l.name, sx(start) + 4, M.top + 12);
      if (l.endNm < x1) {
        ctx.beginPath();
        ctx.moveTo(sx(l.endNm), M.top);
        ctx.lineTo(sx(l.endNm), M.top + ph);
        ctx.stroke();
      }
      start = l.endNm;
    }
    ctx.setLineDash([]);

    // Clip paths to the plot.
    ctx.save();
    ctx.beginPath();
    ctx.rect(M.left, M.top, pw, ph);
    ctx.clip();
    const drawPath = (pts: [number, number, number][]) => {
      ctx.beginPath();
      pts.forEach((p, i) => (i ? ctx.lineTo(sx(p[0]), sy(p[1])) : ctx.moveTo(sx(p[0]), sy(p[1]))));
      ctx.stroke();
    };
    if (showRecoils) {
      ctx.strokeStyle = color('--series-2');
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 1;
      for (const t of trajectories) t.recoils.forEach(drawPath);
    }
    ctx.globalAlpha = 0.85;
    ctx.strokeStyle = color('--series-1');
    ctx.lineWidth = 1.25;
    for (const t of trajectories) drawPath(t.ion);
    ctx.restore();
    ctx.globalAlpha = 1;
  }, [trajectories, layers, showRecoils, width, scheme, canvasRef]);

  return (
    <div ref={wrapRef} className="trajectory-view">
      <canvas ref={canvasRef} style={{ width, height: HEIGHT }} role="img" aria-label={description} />
    </div>
  );
}
