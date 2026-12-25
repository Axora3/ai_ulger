/**
 * PWA icon PNG файлуудыг (192, 512, maskable 512) гадаад хамааралгүйгээр үүсгэнэ.
 * Ажиллуулах: npx tsx scripts/generate-icons.ts
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

function crc32(buf: Buffer): number {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

function png(width: number, height: number, rgba: Uint8Array): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  }
  return Buffer.concat([sig, chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

type Pt = [number, number];

function inPoly(x: number, y: number, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function distSeg(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function roundedRectSdf(x: number, y: number, cx: number, cy: number, hw: number, hh: number, r: number): number {
  const qx = Math.abs(x - cx) - hw + r;
  const qy = Math.abs(y - cy) - hh + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function render(size: number, maskable: boolean): Buffer {
  const rgba = new Uint8Array(size * size * 4);
  const s = size / 64;
  const SS = 3; // supersampling
  // Play triangle (same proportions as icon.svg)
  const tri: Pt[] = [[25 * s, 19.5 * s], [47.3 * s, 30 * s], [25 * s, 44 * s]];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const px = x + (sx + 0.5) / SS;
          const py = y + (sy + 0.5) / SS;
          const u = px / size;
          const v = py / size;
          // background full bleed
          let cr = 8, cg = 8, cb = 8, ca = 1;
          if (maskable) {
            // maskable: full-bleed gradient, no rounded corners
            const t = Math.min(1, Math.max(0, (u * 0.6 + v * 0.8) / 1.4));
            cr = Math.round(255 - 255 * (0.25 + 0.6 * t) + 70 * t);
            cg = Math.round(42 * (1 - t));
            cb = Math.round(52 * (1 - t) + 12 * t);
          } else {
            const d = roundedRectSdf(px, py, size / 2, size / 2, size / 2, size / 2, 14 * s);
            if (d < 0) {
              const t = Math.min(1, Math.max(0, (u * 0.6 + v * 0.8) / 1.4));
              cr = Math.round(255 - 255 * (0.25 + 0.6 * t) + 70 * t);
              cg = Math.round(42 * (1 - t));
              cb = Math.round(52 * (1 - t) + 12 * t);
            } else {
              cr = 8; cg = 8; cb = 8; ca = d < 0.7 ? 0.5 : 0;
            }
          }
          if (ca > 0) {
            // scale triangle inward for maskable safe zone
            const shrink = maskable ? 0.78 : 1;
            const cx = 31 * s, cy = 32 * s;
            const tx = (px - cx) / shrink + cx;
            const ty = (py - cy) / shrink + cy;
            if (inPoly(tx, ty, tri)) {
              cr = 255; cg = 255; cb = 255; ca = 1;
            } else if (!maskable) {
              const dots: Pt[] = [[19 * s, 18 * s], [19 * s, 32 * s], [19 * s, 46 * s]];
              for (const [dx, dy] of dots) {
                if (Math.hypot(px - dx, py - dy) < 2.4 * s) { cr = 255; cg = 255; cb = 255; ca = 0.9; }
              }
            }
          }
          r += cr * ca; g += cg * ca; b += cb * ca; a += ca;
        }
      }
      const n = SS * SS;
      const alpha = a / n;
      const idx = (y * size + x) * 4;
      rgba[idx] = alpha > 0 ? Math.round(r / a) : 0;
      rgba[idx + 1] = alpha > 0 ? Math.round(g / a) : 0;
      rgba[idx + 2] = alpha > 0 ? Math.round(b / a) : 0;
      rgba[idx + 3] = Math.round(alpha * 255);
    }
  }
  return png(size, size, rgba);
}

const outDir = path.resolve(process.cwd(), "public/icons");
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, "icon-192.png"), render(192, false));
fs.writeFileSync(path.join(outDir, "icon-512.png"), render(512, false));
fs.writeFileSync(path.join(outDir, "icon-maskable-512.png"), render(512, true));
console.log("Generated icons in", outDir);
