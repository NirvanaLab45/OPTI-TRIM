// Checks the theme colors in src/styles.css:
//  - text and UI colors against WCAG AA contrast (4.5:1 text, 3:1 UI/graphics),
//  - chart series colors at 3:1 against the surface,
//  - every pair of series colors distinct under simulated color-vision
//    deficiencies (Machado et al. 2009, full severity), CIELAB ΔE ≥ MIN_DE.
// Run: node scripts/check-colors.mjs   (exits 1 on failure)
import { readFileSync } from 'node:fs';

const MIN_DE = 4.5;
const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const block = (re) => Object.fromEntries([...css.match(re)[1].matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2]]));
const light = block(/:root\s*\{([^}]*)\}/);
const dark = { ...light, ...block(/prefers-color-scheme:\s*dark\)\s*\{\s*:root\s*\{([^}]*)\}/) };

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const lum = (rgb) => 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
const ratio = (a, b) => {
  const [x, y] = [lum(hex(a).map(lin)), lum(hex(b).map(lin))];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
const CVD = {
  protanopia: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deuteranopia: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  tritanopia: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
};
const lab = (c) => {
  const [r, g, b] = c;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const X = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047, Y = lum(c), Z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
  return [116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))];
};
const simulate = (h, m) => {
  const c = hex(h).map(lin);
  return m.map((row) => Math.min(1, Math.max(0, row[0] * c[0] + row[1] * c[1] + row[2] * c[2])));
};

let failed = false;
const check = (ok, msg) => {
  console.log(`${ok ? '  ok  ' : '  FAIL'} ${msg}`);
  if (!ok) failed = true;
};
for (const [name, t] of Object.entries({ light, dark })) {
  console.log(`${name} theme`);
  for (const [fg, min] of [['text', 4.5], ['text-muted', 4.5], ['accent', 4.5], ['error', 4.5], ['ok', 4.5], ['tick', 4.5], ['focus', 3], ['control-border', 3]]) {
    for (const bg of ['bg', 'surface']) {
      const r = ratio(t[fg], t[bg]);
      check(r >= min, `--${fg} on --${bg}: ${r.toFixed(2)} (needs ${min})`);
    }
  }
  check(ratio(t['accent-text'], t.accent) >= 4.5, `--accent-text on --accent: ${ratio(t['accent-text'], t.accent).toFixed(2)}`);
  const series = Object.keys(t).filter((k) => /^series-\d$/.test(k)).sort().map((k) => t[k]);
  series.forEach((c, i) => check(ratio(c, t.surface) >= 3, `--series-${i + 1} on --surface: ${ratio(c, t.surface).toFixed(2)}`));
  for (const [cvd, m] of Object.entries(CVD)) {
    let worst = [Infinity];
    for (let i = 0; i < series.length; i++)
      for (let j = i + 1; j < series.length; j++) {
        const a = lab(simulate(series[i], m)), b = lab(simulate(series[j], m));
        const d = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
        if (d < worst[0]) worst = [d, i + 1, j + 1];
      }
    check(worst[0] >= MIN_DE, `${cvd}: closest series pair ${worst[1]} & ${worst[2]}, ΔE ${worst[0].toFixed(1)}`);
  }
}
process.exit(failed ? 1 : 0);
