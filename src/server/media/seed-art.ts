/**
 * AI Үлгэр — өөрсдийн бүтээсэн процедур постер/backdrop урлат (SVG).
 * Гуравдагч этгээдийн copyrighted зураг ашиглаагүй. Seed демо контентод зориулав.
 */
export type Motif = "moon" | "rays" | "steppe" | "city" | "ocean" | "forest" | "portal" | "dunes" | "rain" | "orbit" | "peaks" | "grid";

export type Palette = { a: string; b: string; accent: string; soft: string };
export type ArtSpec = { title: string; motif: Motif; palette: Palette; seed: number };

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function defs(W: number, H: number, p: Palette, glowX = 0.68, glowY = 0.32): string {
  return `
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0.35" y2="1">
      <stop offset="0" stop-color="${p.a}"/><stop offset="0.55" stop-color="${p.b}"/><stop offset="1" stop-color="#050505"/>
    </linearGradient>
    <radialGradient id="glow" cx="${glowX}" cy="${glowY}" r="0.6">
      <stop offset="0" stop-color="${p.accent}" stop-opacity="0.55"/>
      <stop offset="0.45" stop-color="${p.accent}" stop-opacity="0.16"/>
      <stop offset="1" stop-color="${p.accent}" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="soft" cx="0.2" cy="0.75" r="0.55">
      <stop offset="0" stop-color="${p.soft}" stop-opacity="0.35"/><stop offset="1" stop-color="${p.soft}" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0.45" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.88"/>
    </linearGradient>
    <filter id="grain" x="0" y="0" width="100%" height="100%">
      <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="${seedOf(p)}" stitchTiles="stitch"/>
      <feColorMatrix type="saturate" values="0"/>
      <feComponentTransfer><feFuncA type="linear" slope="0.11"/></feComponentTransfer>
    </filter>
    <filter id="blur"><feGaussianBlur stdDeviation="26"/></filter>
  </defs>`;
}

function seedOf(p: Palette): number {
  return Array.from(p.accent).reduce((a, c) => a + c.charCodeAt(0), 0) % 97;
}

function scene(motif: Motif, W: number, H: number, p: Palette, seed: number): string {
  const r = rng(seed);
  const parts: string[] = [];
  const horizon = H * 0.7;

  // Одод (ихэнх motif-д)
  if (["moon", "orbit", "portal", "peaks", "dunes", "steppe", "ocean", "forest"].includes(motif)) {
    for (let i = 0; i < 70; i++) {
      const x = r() * W, y = r() * H * 0.55, rad = r() * 1.7 + 0.4;
      parts.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${rad.toFixed(2)}" fill="#fff" opacity="${(0.25 + r() * 0.6).toFixed(2)}"/>`);
    }
  }

  switch (motif) {
    case "moon": {
      const cx = W * 0.64, cy = H * 0.3, rad = Math.min(W, H) * 0.2;
      parts.push(`<circle cx="${cx}" cy="${cy}" r="${rad * 1.9}" fill="${p.accent}" opacity="0.16" filter="url(#blur)"/>`);
      parts.push(`<circle cx="${cx}" cy="${cy}" r="${rad}" fill="${p.soft}"/>`);
      parts.push(`<circle cx="${cx - rad * 0.3}" cy="${cy - rad * 0.2}" r="${rad * 0.16}" fill="${p.b}" opacity="0.25"/>`);
      parts.push(`<circle cx="${cx + rad * 0.25}" cy="${cy + rad * 0.3}" r="${rad * 0.1}" fill="${p.b}" opacity="0.2"/>`);
      const ridge = H * 0.62;
      parts.push(`<path d="M0 ${H} L0 ${ridge + H * 0.1} L${W * 0.18} ${ridge - H * 0.02} L${W * 0.34} ${ridge + H * 0.09} L${W * 0.52} ${ridge - H * 0.06} L${W * 0.72} ${ridge + H * 0.08} L${W * 0.88} ${ridge - H * 0.03} L${W} ${ridge + H * 0.07} L${W} ${H} Z" fill="#0a0a0c"/>`);
      parts.push(`<path d="M0 ${H} L0 ${H * 0.82} L${W * 0.2} ${H * 0.75} L${W * 0.42} ${H * 0.84} L${W * 0.66} ${H * 0.76} L${W * 0.86} ${H * 0.85} L${W} ${H * 0.78} L${W} ${H} Z" fill="#050506"/>`);
      break;
    }
    case "rays": {
      const cx = W * 0.5, cy = H * 0.58, rad = Math.min(W, H) * 0.24;
      for (let i = 0; i < 22; i++) {
        const ang = (Math.PI * 2 * i) / 22 + r() * 0.08;
        const len = Math.max(W, H) * 1.2;
        parts.push(`<line x1="${cx}" y1="${cy}" x2="${cx + Math.cos(ang) * len}" y2="${cy + Math.sin(ang) * len}" stroke="${p.accent}" stroke-width="${(2 + r() * 7).toFixed(1)}" opacity="${(0.12 + r() * 0.22).toFixed(2)}"/>`);
      }
      parts.push(`<circle cx="${cx}" cy="${cy}" r="${rad * 1.8}" fill="${p.accent}" opacity="0.25" filter="url(#blur)"/>`);
      parts.push(`<circle cx="${cx}" cy="${cy}" r="${rad}" fill="${p.accent}"/>`);
      parts.push(`<rect x="0" y="${H * 0.76}" width="${W}" height="${H * 0.24}" fill="#070506"/>`);
      for (let i = 0; i < 9; i++) {
        const bw = W * (0.05 + r() * 0.08), bx = r() * W, bh = H * (0.04 + r() * 0.16);
        parts.push(`<rect x="${bx.toFixed(0)}" y="${(H * 0.78 - bh).toFixed(0)}" width="${bw.toFixed(0)}" height="${bh.toFixed(0)}" fill="#0b0708"/>`);
      }
      break;
    }
    case "steppe": {
      const sunY = H * 0.52, sunR = Math.min(W, H) * 0.11;
      parts.push(`<circle cx="${W * 0.5}" cy="${sunY}" r="${sunR * 2.4}" fill="${p.accent}" opacity="0.22" filter="url(#blur)"/>`);
      parts.push(`<circle cx="${W * 0.5}" cy="${sunY}" r="${sunR}" fill="${p.accent}"/>`);
      for (let k = 0; k < 4; k++) {
        const y0 = H * (0.62 + k * 0.085);
        parts.push(`<path d="M0 ${H} L0 ${y0 + H * 0.04} Q ${W * 0.25} ${y0 - H * 0.04} ${W * 0.5} ${y0 + H * 0.015} T ${W} ${y0 + H * 0.01} L${W} ${H} Z" fill="${k % 2 === 0 ? p.b : "#070707"}" opacity="${0.75 + k * 0.06}"/>`);
      }
      parts.push(`<path d="M${W * 0.1} ${H * 0.9} q ${W * 0.08} -${H * 0.11} ${W * 0.16} 0 Z" fill="#050505"/><rect x="${W * 0.175}" y="${H * 0.895}" width="${W * 0.012}" height="${H * 0.05}" fill="#050505"/>`);
      break;
    }
    case "city": {
      const base = H * 0.86;
      for (let i = 0; i < 26; i++) {
        const bw = W * (0.035 + r() * 0.06), bx = (i / 26) * W + r() * W * 0.02, bh = H * (0.14 + r() * 0.36);
        parts.push(`<rect x="${bx.toFixed(0)}" y="${(base - bh).toFixed(0)}" width="${bw.toFixed(0)}" height="${(bh + H * 0.14).toFixed(0)}" fill="${i % 3 === 0 ? "#0d0d12" : "#08080c"}"/>`);
        const cols = Math.max(1, Math.floor(bw / (W * 0.014)));
        for (let c = 0; c < cols; c++) {
          for (let rr = 0; rr < 7; rr++) {
            if (r() > 0.42) {
              parts.push(`<rect x="${(bx + 4 + c * (bw / cols)).toFixed(0)}" y="${(base - bh + 10 + rr * H * 0.028).toFixed(0)}" width="${(W * 0.006).toFixed(1)}" height="${(H * 0.012).toFixed(1)}" fill="${r() > 0.3 ? p.accent : p.soft}" opacity="${(0.35 + r() * 0.55).toFixed(2)}"/>`);
            }
          }
        }
      }
      parts.push(`<rect x="0" y="${H * 0.86}" width="${W}" height="${H * 0.14}" fill="#040406"/>`);
      parts.push(`<rect x="${W * 0.47}" y="${H * 0.86}" width="${W * 0.06}" height="${H * 0.14}" fill="${p.accent}" opacity="0.25"/>`);
      break;
    }
    case "ocean": {
      const cx = W * 0.5, cy = horizon - H * 0.05;
      parts.push(`<circle cx="${cx}" cy="${cy}" r="${Math.min(W, H) * 0.13}" fill="${p.accent}"/>`);
      parts.push(`<circle cx="${cx}" cy="${cy}" r="${Math.min(W, H) * 0.32}" fill="${p.accent}" opacity="0.2" filter="url(#blur)"/>`);
      for (let k = 0; k < 6; k++) {
        const y = horizon + k * H * 0.05;
        parts.push(`<path d="M0 ${y} Q ${W * 0.25} ${y - H * 0.025} ${W * 0.5} ${y} T ${W} ${y} L${W} ${H} L0 ${H} Z" fill="${k % 2 === 0 ? "#071019" : "#04080d"}" opacity="0.92"/>`);
        parts.push(`<ellipse cx="${cx}" cy="${y + H * 0.008}" rx="${W * (0.16 - k * 0.02)}" ry="${H * 0.006}" fill="${p.accent}" opacity="${0.35 - k * 0.04}"/>`);
      }
      break;
    }
    case "forest": {
      for (let layer = 0; layer < 3; layer++) {
        const yBase = H * (0.66 + layer * 0.1);
        const sc = 1 + layer * 0.35;
        for (let i = 0; i < 16; i++) {
          const x = (i / 15) * W + (r() - 0.5) * W * 0.05;
          const th = H * 0.14 * sc * (0.7 + r() * 0.6), tw = W * 0.09 * sc;
          parts.push(`<path d="M${x} ${yBase - th} L${x + tw / 2} ${yBase} L${x - tw / 2} ${yBase} Z" fill="${layer === 2 ? "#030706" : layer === 1 ? "#07110d" : "#0c1b15"}"/>`);
        }
      }
      parts.push(`<rect x="${W * 0.48}" y="${H * 0.8}" width="${W * 0.04}" height="${H * 0.2}" fill="#030706"/>`);
      for (let i = 0; i < 14; i++) parts.push(`<circle cx="${(r() * W).toFixed(0)}" cy="${(H * (0.55 + r() * 0.25)).toFixed(0)}" r="${(2 + r() * 3).toFixed(1)}" fill="${p.accent}" opacity="${(0.25 + r() * 0.5).toFixed(2)}"/>`);
      break;
    }
    case "portal": {
      const cx = W * 0.5, cy = H * 0.44;
      for (let i = 0; i < 9; i++) {
        const rx = W * (0.1 + i * 0.055), ry = rx * 1.25;
        parts.push(`<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="none" stroke="${i % 2 ? p.accent : p.soft}" stroke-width="${(1.2 + (i === 4 ? 3 : 0)).toFixed(1)}" opacity="${(0.25 + i * 0.07).toFixed(2)}" transform="rotate(${-12 + i * 2} ${cx} ${cy})"/>`);
      }
      parts.push(`<ellipse cx="${cx}" cy="${cy}" rx="${W * 0.07}" ry="${H * 0.055}" fill="${p.accent}" filter="url(#blur)"/>`);
      parts.push(`<ellipse cx="${cx}" cy="${cy}" rx="${W * 0.045}" ry="${H * 0.036}" fill="${p.soft}"/>`);
      parts.push(`<path d="M0 ${H} L0 ${H * 0.78} L${W * 0.3} ${H * 0.72} L${W * 0.5} ${H * 0.8} L${W * 0.7} ${H * 0.72} L${W} ${H * 0.79} L${W} ${H} Z" fill="#060608"/>`);
      parts.push(`<path d="M${W * 0.44} ${H} L${W * 0.5} ${H * 0.78} L${W * 0.56} ${H} Z" fill="${p.soft}" opacity="0.25"/>`);
      break;
    }
    case "dunes": {
      const cx = W * 0.7, cy = H * 0.3;
      parts.push(`<circle cx="${cx}" cy="${cy}" r="${Math.min(W, H) * 0.1}" fill="${p.accent}"/>`);
      for (let k = 0; k < 5; k++) {
        const y = H * (0.56 + k * 0.09);
        parts.push(`<path d="M0 ${y + H * 0.08} C ${W * 0.25} ${y - H * 0.1}, ${W * 0.55} ${y + H * 0.12}, ${W} ${y - H * 0.03} L${W} ${H} L0 ${H} Z" fill="${k % 2 === 0 ? p.b : "#0a0806"}" opacity="${0.85 + k * 0.03}"/>`);
        parts.push(`<path d="M0 ${y + H * 0.08} C ${W * 0.25} ${y - H * 0.1}, ${W * 0.55} ${y + H * 0.12}, ${W} ${y - H * 0.03}" fill="none" stroke="${p.accent}" stroke-width="1.5" opacity="0.3"/>`);
      }
      break;
    }
    case "rain": {
      for (let i = 0; i < 160; i++) {
        const x = r() * W, y = r() * H * 0.85, len = H * (0.025 + r() * 0.05);
        parts.push(`<line x1="${x.toFixed(0)}" y1="${y.toFixed(0)}" x2="${(x - len * 0.25).toFixed(0)}" y2="${(y + len).toFixed(0)}" stroke="${p.soft}" stroke-width="${(0.6 + r() * 1.2).toFixed(1)}" opacity="${(0.1 + r() * 0.3).toFixed(2)}"/>`);
      }
      const cx = W * 0.5, cy = H * 0.5;
      parts.push(`<ellipse cx="${cx}" cy="${cy}" rx="${W * 0.16}" ry="${H * 0.2}" fill="${p.accent}" opacity="0.35" filter="url(#blur)"/>`);
      parts.push(`<path d="M${cx - W * 0.05} ${cy - H * 0.1} L${cx + W * 0.05} ${cy - H * 0.1} L${cx + W * 0.03} ${cy + H * 0.12} L${cx - W * 0.03} ${cy + H * 0.12} Z" fill="#050506"/>`);
      parts.push(`<circle cx="${cx}" cy="${cy - H * 0.12}" r="${W * 0.032}" fill="#050506"/>`);
      parts.push(`<rect x="0" y="${H * 0.82}" width="${W}" height="${H * 0.18}" fill="#040405"/>`);
      parts.push(`<ellipse cx="${cx}" cy="${H * 0.86}" rx="${W * 0.2}" ry="${H * 0.025}" fill="${p.accent}" opacity="0.2"/>`);
      break;
    }
    case "orbit": {
      const cx = W * 0.52, cy = H * 0.4, rad = Math.min(W, H) * 0.19;
      parts.push(`<circle cx="${cx}" cy="${cy}" r="${rad * 1.6}" fill="${p.accent}" opacity="0.22" filter="url(#blur)"/>`);
      parts.push(`<circle cx="${cx}" cy="${cy}" r="${rad}" fill="${p.b}"/>`);
      parts.push(`<circle cx="${cx + rad * 0.3}" cy="${cy + rad * 0.25}" r="${rad * 0.85}" fill="${p.accent}" opacity="0.55"/>`);
      parts.push(`<circle cx="${cx}" cy="${cy}" r="${rad}" fill="none" stroke="${p.soft}" stroke-width="2" opacity="0.6"/>`);
      parts.push(`<ellipse cx="${cx}" cy="${cy}" rx="${W * 0.42}" ry="${H * 0.11}" fill="none" stroke="${p.soft}" stroke-width="2" opacity="0.55" transform="rotate(-16 ${cx} ${cy})"/>`);
      parts.push(`<ellipse cx="${cx}" cy="${cy}" rx="${W * 0.56}" ry="${H * 0.16}" fill="none" stroke="${p.accent}" stroke-width="1.5" opacity="0.35" transform="rotate(-16 ${cx} ${cy})"/>`);
      parts.push(`<circle cx="${cx + W * 0.36}" cy="${cy - H * 0.1}" r="${W * 0.022}" fill="${p.soft}"/>`);
      parts.push(`<rect x="0" y="${H * 0.84}" width="${W}" height="${H * 0.16}" fill="#040405"/>`);
      break;
    }
    case "peaks": {
      parts.push(`<circle cx="${W * 0.3}" cy="${H * 0.28}" r="${Math.min(W, H) * 0.08}" fill="${p.soft}" opacity="0.9"/>`);
      parts.push(`<path d="M0 ${H} L${W * 0.2} ${H * 0.5} L${W * 0.34} ${H * 0.66} L${W * 0.56} ${H * 0.3} L${W * 0.74} ${H * 0.6} L${W * 0.88} ${H * 0.44} L${W} ${H * 0.7} L${W} ${H} Z" fill="#0a0c12"/>`);
      parts.push(`<path d="M${W * 0.56} ${H * 0.3} L${W * 0.61} ${H * 0.39} L${W * 0.57} ${H * 0.42} L${W * 0.54} ${H * 0.38} L${W * 0.5} ${H * 0.42} Z" fill="${p.soft}" opacity="0.85"/>`);
      parts.push(`<path d="M${W * 0.2} ${H * 0.5} L${W * 0.25} ${H * 0.58} L${W * 0.21} ${H * 0.61} L${W * 0.17} ${H * 0.57} Z" fill="${p.soft}" opacity="0.6"/>`);
      parts.push(`<path d="M0 ${H} L0 ${H * 0.86} L${W * 0.3} ${H * 0.76} L${W * 0.6} ${H * 0.88} L${W * 0.85} ${H * 0.78} L${W} ${H * 0.87} L${W} ${H} Z" fill="#040507"/>`);
      break;
    }
    case "grid": {
      parts.push(`<g opacity="0.5">`);
      for (let i = 0; i <= 12; i++) {
        const x = (i / 12) * W;
        parts.push(`<line x1="${x}" y1="${H * 0.5}" x2="${W * 0.5 + (x - W * 0.5) * 2.6}" y2="${H}" stroke="${p.soft}" stroke-width="1"/>`);
      }
      for (let i = 0; i < 9; i++) {
        const t = i / 9, y = H * 0.5 + (H * 0.5) * t * t;
        parts.push(`<line x1="0" y1="${y}" x2="${W}" y2="${y}" stroke="${p.soft}" stroke-width="1"/>`);
      }
      parts.push(`</g>`);
      parts.push(`<circle cx="${W * 0.5}" cy="${H * 0.5}" r="${Math.min(W, H) * 0.17}" fill="${p.accent}" opacity="0.3" filter="url(#blur)"/>`);
      parts.push(`<circle cx="${W * 0.5}" cy="${H * 0.5}" r="${Math.min(W, H) * 0.11}" fill="none" stroke="${p.accent}" stroke-width="3"/>`);
      parts.push(`<circle cx="${W * 0.5}" cy="${H * 0.5}" r="${Math.min(W, H) * 0.05}" fill="${p.accent}"/>`);
      for (let i = 0; i < 5; i++) parts.push(`<rect x="${W * (0.08 + i * 0.19)}" y="${H * (0.12 + (i % 2) * 0.05)}" width="${W * 0.05}" height="${H * 0.22}" fill="#0a0a0f" opacity="0.9"/>`);
      break;
    }
  }
  return parts.join("");
}

function posterTypography(spec: ArtSpec, W: number, H: number): string {
  const words = spec.title.split(" ");
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if ((cur + " " + w).trim().length > 11 && cur) {
      lines.push(cur);
      cur = w;
    } else cur = (cur + " " + w).trim();
  }
  if (cur) lines.push(cur);
  const longest = Math.max(...lines.map((l) => l.length), 1);
  const fontSize = Math.max(40, Math.min(76, Math.round(700 / longest)));
  const startY = H - 92 - (lines.length - 1) * (fontSize + 8);
  const tspans = lines
    .map((l, i) => `<tspan x="52" y="${startY + i * (fontSize + 8)}">${escapeXml(l)}</tspan>`)
    .join("");
  return `
    <text x="52" y="76" font-family="Manrope, Inter, 'Segoe UI', Arial, sans-serif" font-size="20" font-weight="800" letter-spacing="7" fill="#ffffff" opacity="0.92">AI ҮЛГЭР</text>
    <text font-family="Manrope, Inter, 'Segoe UI', Arial, sans-serif" font-size="${fontSize}" font-weight="800" fill="#ffffff" letter-spacing="-1">${tspans}</text>
    <rect x="52" y="${startY - fontSize - 10}" width="64" height="5" fill="${spec.palette.accent}"/>`;
}

function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function posterSvg(spec: ArtSpec): string {
  const W = 800, H = 1200;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
${defs(W, H, spec.palette)}
<rect width="${W}" height="${H}" fill="url(#bg)"/>
<rect width="${W}" height="${H}" fill="url(#glow)"/>
<rect width="${W}" height="${H}" fill="url(#soft)"/>
${scene(spec.motif, W, H, spec.palette, spec.seed)}
<rect width="${W}" height="${H}" fill="url(#fade)"/>
<rect width="${W}" height="${H}" filter="url(#grain)" opacity="0.7" style="mix-blend-mode:overlay"/>
${posterTypography(spec, W, H)}
</svg>`;
}

export function backdropSvg(spec: ArtSpec): string {
  const W = 1600, H = 900;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
${defs(W, H, spec.palette, 0.72, 0.36)}
<rect width="${W}" height="${H}" fill="url(#bg)"/>
<rect width="${W}" height="${H}" fill="url(#glow)"/>
<rect width="${W}" height="${H}" fill="url(#soft)"/>
${scene(spec.motif, W, H, spec.palette, spec.seed + 7)}
<rect width="${W}" height="${H}" fill="url(#fade)"/>
<rect width="${W}" height="${H}" filter="url(#grain)" opacity="0.55" style="mix-blend-mode:overlay"/>
</svg>`;
}
