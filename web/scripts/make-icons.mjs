// Draws public/icon-192.png and public/icon-512.png to match public/icon.svg
// (same shapes on a 512-unit grid), with 4×4 supersampling. No dependencies.
// Run: node scripts/make-icons.mjs
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const BLUE = [0x1f, 0x5f, 0xbf], WHITE = [255, 255, 255], GOLD = [0xff, 0xd1, 0x66];
const track = [[64, 256], [300, 256], [328, 238], [350, 268], [376, 228], [394, 254]];

function roundRect(x, y, x0, y0, x1, y1, r) {
  const dx = Math.max(x0 + r - x, 0, x - (x1 - r)), dy = Math.max(y0 + r - y, 0, y - (y1 - r));
  return x >= x0 && x <= x1 && y >= y0 && y <= y1 && dx * dx + dy * dy <= r * r;
}
function segDist(px, py, [ax, ay], [bx, by]) {
  const vx = bx - ax, vy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy)));
  return Math.hypot(px - ax - t * vx, py - ay - t * vy);
}
/** Color (RGBA 0–255) of the icon at a point on the 512 grid. */
function sample(x, y) {
  if (!roundRect(x, y, 0, 0, 512, 512, 96)) return [0, 0, 0, 0];
  let c = BLUE;
  if (roundRect(x, y, 300, 64, 448, 448, 12)) c = c.map((v, i) => v * 0.82 + WHITE[i] * 0.18);
  for (let i = 0; i + 1 < track.length; i++) if (segDist(x, y, track[i], track[i + 1]) <= 11) c = WHITE;
  if (Math.hypot(x - 394, y - 254) <= 22) c = GOLD;
  return [...c, 255];
}

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

for (const size of [192, 512]) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  const S = 4, scale = 512 / size;
  for (let py = 0; py < size; py++) {
    raw[py * (size * 4 + 1)] = 0; // filter: none
    for (let px = 0; px < size; px++) {
      const acc = [0, 0, 0, 0];
      for (let sy = 0; sy < S; sy++)
        for (let sx = 0; sx < S; sx++) {
          const c = sample((px + (sx + 0.5) / S) * scale, (py + (sy + 0.5) / S) * scale);
          // Premultiplied average so transparent corners don't darken the edge.
          for (let i = 0; i < 3; i++) acc[i] += c[i] * c[3];
          acc[3] += c[3];
        }
      const o = py * (size * 4 + 1) + 1 + px * 4;
      for (let i = 0; i < 3; i++) raw[o + i] = acc[3] ? Math.round(acc[i] / acc[3]) : 0;
      raw[o + 3] = Math.round(acc[3] / (S * S));
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, 6, 0, 0, 0], 8); // 8-bit RGBA
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  writeFileSync(new URL(`../public/icon-${size}.png`, import.meta.url), png);
  console.log(`icon-${size}.png: ${png.length} bytes`);
}
