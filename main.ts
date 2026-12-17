// SPDX-License-Identifier: MIT
// One Image: A Friendly Robot Trying to Bake Bread
// A tiny, earnest kitchen robot, dusted in flour, proudly hoisting a
// hilariously lopsided sourdough loaf like a trophy.
// Node standard library only. Draws a 1024x1024 scene at 2x supersampling,
// box-downsamples for anti-aliasing, and writes a hand-encoded PNG.

import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const OUT_W = 1024;
const SS = 2; // supersample factor
const W = OUT_W * SS;
const H = OUT_W * SS;

// ---------------------------------------------------------------- canvas
const px = new Float32Array(W * H * 4); // r,g,b,a in 0..255

function hex(c) {
  return [
    parseInt(c.slice(1, 3), 16),
    parseInt(c.slice(3, 5), 16),
    parseInt(c.slice(5, 7), 16),
  ];
}
function mix(a, b, t) {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

// A colour spec is a hex string, a [topHex, bottomHex] vertical gradient,
// or a function (x, y) -> [r, g, b] in design coordinates.
function resolve(spec, x, y, y0, y1) {
  if (typeof spec === "function") return spec(x, y);
  if (Array.isArray(spec)) {
    const t = y1 > y0 ? Math.min(1, Math.max(0, (y - y0) / (y1 - y0))) : 0;
    return mix(hex(spec[0]), hex(spec[1]), t);
  }
  return hex(spec);
}

function blend(ix, iy, rgb, alpha) {
  if (ix < 0 || iy < 0 || ix >= W || iy >= H || alpha <= 0) return;
  const i = (iy * W + ix) * 4;
  const a = Math.min(1, alpha);
  px[i] = rgb[0] * a + px[i] * (1 - a);
  px[i + 1] = rgb[1] * a + px[i + 1] * (1 - a);
  px[i + 2] = rgb[2] * a + px[i + 2] * (1 - a);
  px[i + 3] = 255;
}

// Fill every pixel in a design-space bbox whose centre satisfies inside(x, y).
function fill(x0, y0, x1, y1, inside, spec, alpha = 1) {
  const ix0 = Math.max(0, Math.floor(x0 * SS));
  const iy0 = Math.max(0, Math.floor(y0 * SS));
  const ix1 = Math.min(W - 1, Math.ceil(x1 * SS));
  const iy1 = Math.min(H - 1, Math.ceil(y1 * SS));
  for (let iy = iy0; iy <= iy1; iy++) {
    const y = (iy + 0.5) / SS;
    for (let ix = ix0; ix <= ix1; ix++) {
      const x = (ix + 0.5) / SS;
      if (inside(x, y)) blend(ix, iy, resolve(spec, x, y, y0, y1), alpha);
    }
  }
}

// ---------------------------------------------------------------- shapes
function ellipse(cx, cy, rx, ry, spec, alpha = 1, rot = 0) {
  const r = Math.max(rx, ry);
  const cos = Math.cos(rot), sin = Math.sin(rot);
  fill(cx - r, cy - r, cx + r, cy + r, (x, y) => {
    const dx = x - cx, dy = y - cy;
    const u = (dx * cos + dy * sin) / rx;
    const v = (-dx * sin + dy * cos) / ry;
    return u * u + v * v <= 1;
  }, spec, alpha);
}
function circle(cx, cy, r, spec, alpha = 1) {
  ellipse(cx, cy, r, r, spec, alpha);
}
function ellipseO(cx, cy, rx, ry, spec, outline, w = 6, alpha = 1, rot = 0) {
  ellipse(cx, cy, rx + w, ry + w, outline, alpha, rot);
  ellipse(cx, cy, rx, ry, spec, alpha, rot);
}

function rrect(cx, cy, w, h, rad, spec, alpha = 1, rot = 0) {
  const r = Math.hypot(w, h) / 2;
  const cos = Math.cos(rot), sin = Math.sin(rot);
  fill(cx - r, cy - r, cx + r, cy + r, (x, y) => {
    const dx = x - cx, dy = y - cy;
    const u = Math.abs(dx * cos + dy * sin) - (w / 2 - rad);
    const v = Math.abs(-dx * sin + dy * cos) - (h / 2 - rad);
    const ax = Math.max(u, 0), ay = Math.max(v, 0);
    return Math.hypot(ax, ay) + Math.min(Math.max(u, v), 0) <= rad;
  }, spec, alpha);
}
function rrectO(cx, cy, w, h, rad, spec, outline, ow = 6, alpha = 1, rot = 0) {
  rrect(cx, cy, w + ow * 2, h + ow * 2, rad + ow, outline, alpha, rot);
  rrect(cx, cy, w, h, rad, spec, alpha, rot);
}

function distSeg(x, y, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const len2 = dx * dx + dy * dy || 1;
  let t = ((x - x1) * dx + (y - y1) * dy) / len2;
  t = Math.min(1, Math.max(0, t));
  return Math.hypot(x - (x1 + dx * t), y - (y1 + dy * t));
}
function capsule(x1, y1, x2, y2, r, spec, alpha = 1) {
  fill(Math.min(x1, x2) - r, Math.min(y1, y2) - r,
       Math.max(x1, x2) + r, Math.max(y1, y2) + r,
       (x, y) => distSeg(x, y, x1, y1, x2, y2) <= r, spec, alpha);
}
function capsuleO(x1, y1, x2, y2, r, spec, outline, ow = 5, alpha = 1) {
  capsule(x1, y1, x2, y2, r + ow, outline, alpha);
  capsule(x1, y1, x2, y2, r, spec, alpha);
}

function polygon(points, spec, alpha = 1) {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const [x, y] of points) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y);
    x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  fill(x0, y0, x1, y1, (x, y) => {
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const [xi, yi] = points[i], [xj, yj] = points[j];
      if ((yi > y) !== (yj > y) &&
          x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }, spec, alpha);
}

// Thick stroked polyline through sampled points (smiles, steam, strings).
function stroke(points, r, spec, alpha = 1) {
  for (let i = 0; i + 1 < points.length; i++) {
    capsule(points[i][0], points[i][1], points[i + 1][0], points[i + 1][1],
            r, spec, alpha);
  }
}
function arc(cx, cy, r, a0, a1, w, spec, alpha = 1) {
  const pts = [];
  const steps = Math.max(8, Math.floor(Math.abs(a1 - a0) * 24));
  for (let i = 0; i <= steps; i++) {
    const a = a0 + ((a1 - a0) * i) / steps;
    pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  stroke(pts, w / 2, spec, alpha);
}
// Quadratic bezier sampled into points.
function bez(p0, p1, p2, n = 28) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    pts.push([
      u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0],
      u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1],
    ]);
  }
  return pts;
}
// Four-point sparkle star.
function sparkle(cx, cy, r, spec, alpha = 1) {
  const k = r * 0.22;
  polygon([
    [cx, cy - r], [cx + k, cy - k], [cx + r, cy], [cx + k, cy + k],
    [cx, cy + r], [cx - k, cy + k], [cx - r, cy], [cx - k, cy - k],
  ], spec, alpha);
}
// Heart centred at (cx, cy), roughly 2r wide.
function heart(cx, cy, r, spec, alpha = 1) {
  circle(cx - r * 0.48, cy - r * 0.32, r * 0.55, spec, alpha);
  circle(cx + r * 0.48, cy - r * 0.32, r * 0.55, spec, alpha);
  polygon([
    [cx - r * 0.98, cy - r * 0.08], [cx + r * 0.98, cy - r * 0.08],
    [cx, cy + r * 1.05],
  ], spec, alpha);
}

// Deterministic RNG so every run is byte-identical.
let seed = 0xB12EAD;
function rnd() {
  seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

// ---------------------------------------------------------------- palette
const INK = "#4a2c20";        // warm brown outline
const CREAM = "#fff6e6";
const FLOUR = "#fffdf6";

// ---------------------------------------------------------------- scene
function drawBackground() {
  // Warm kitchen wall.
  fill(0, 0, 1024, 1024, () => true, (x, y) => {
    const t = y / 1024;
    return mix(hex("#ffeecf"), hex("#f7c491"), Math.pow(t, 1.15));
  });
  // Faint polka dots on the wall.
  for (let gy = 46; gy < 760; gy += 92) {
    for (let gx = 46 + ((gy / 92) % 2) * 46; gx < 1024; gx += 92) {
      circle(gx, gy, 7, "#ffffff", 0.16);
    }
  }

  // Big arched window behind the robot: a warm halo of morning light.
  const arch = (inset) => (x, y) => {
    const cx = 512, top = 78 + inset, half = 318 - inset;
    if (y > 792) return false;
    if (y >= top + half) return Math.abs(x - cx) <= half;
    return Math.hypot(x - cx, y - (top + half)) <= half;
  };
  fill(170, 60, 854, 800, arch(0), "#c96f4a");            // terracotta frame
  fill(190, 78, 834, 800, arch(20), (x, y) => {           // glowing sky
    const t = Math.min(1, Math.max(0, (y - 98) / 680));
    return mix(hex("#fff3cf"), hex("#ffc98f"), t);
  });
  circle(512, 330, 150, "#ffe9ae", 0.85);                 // sun disc
  circle(512, 330, 205, "#ffe9ae", 0.30);                 // sun glow
  // Rolling hills low in the window.
  ellipse(330, 845, 300, 150, "#e8a56b", 0.75);
  ellipse(720, 860, 320, 165, "#d98d57", 0.75);
  // Window bars.
  capsule(512, 104, 512, 792, 9, "#c96f4a");
  capsule(212, 470, 812, 470, 9, "#c96f4a");
  capsule(240, 700, 784, 700, 7, "#c96f4a", 0.8);

  // String of warm bulbs across the top corners.
  for (const [x0, x1, sag] of [[-20, 470, 96], [554, 1044, 96]]) {
    const pts = bez([x0, 6], [(x0 + x1) / 2, sag * 2], [x1, 6], 40);
    stroke(pts, 3, "#8a5a3b", 0.85);
    for (let i = 3; i < pts.length - 2; i += 5) {
      const [bx, by] = pts[i];
      capsule(bx, by, bx, by + 16, 4, "#8a5a3b");
      circle(bx, by + 30, 21, "#ffd97a", 0.35);
      circle(bx, by + 30, 13, "#ffdf8e");
      circle(bx - 4, by + 25, 4.5, "#fff6d8");
    }
  }

  // Teal tile backsplash behind the counter.
  fill(0, 742, 1024, 812, () => true, ["#7fb8a8", "#679e8d"]);
  for (let x = 0; x <= 1024; x += 86) capsule(x, 742, x, 812, 3, "#57897a", 0.7);
  capsule(0, 777, 1024, 777, 3, "#57897a", 0.7);
  capsule(0, 742, 1024, 742, 5, "#57897a");

  // Wooden counter: top surface, then the front face.
  fill(0, 812, 1024, 884, () => true, ["#d99a5f", "#c07f45"]);
  fill(0, 884, 1024, 1024, () => true, ["#a96a38", "#8a5228"]);
  capsule(0, 884, 1024, 884, 6, "#7c4a22");
  capsule(0, 814, 1024, 814, 4, "#eec088");
  for (let x = 120; x < 1024; x += 170) {
    capsule(x, 820, x - 26, 880, 3, "#a96a38", 0.55);
    capsule(x, 892, x, 1024, 3, "#7c4a22", 0.5);
  }
  // Wood grain squiggles on the front.
  for (let i = 0; i < 26; i++) {
    const gx = 30 + rnd() * 960, gy = 910 + rnd() * 96;
    stroke(bez([gx, gy], [gx + 34, gy - 5], [gx + 74, gy + 2], 10),
           2.4, "#7c4a22", 0.35);
  }
}

function drawProps() {
  // Soft shadow the robot and loaf cast on the counter.
  ellipse(512, 866, 268, 34, "#6e3f1c", 0.34);
  ellipse(512, 860, 180, 24, "#6e3f1c", 0.30);

  // Flour sack, lower left.
  ellipse(158, 862, 96, 20, "#6e3f1c", 0.30);
  rrectO(158, 782, 142, 150, 30, ["#f3e2c2", "#e2c491"], INK, 6);
  rrectO(158, 716, 150, 42, 18, ["#e8d0a4", "#d3ae74"], INK, 6);
  ellipse(158, 706, 58, 20, FLOUR);                        // flour heaped on top
  ellipse(140, 698, 30, 14, FLOUR);
  // Wheat emblem on the sack.
  capsule(158, 838, 158, 768, 4, "#b3813f");
  for (let i = 0; i < 4; i++) {
    const gy = 780 + i * 15;
    ellipse(144, gy, 15, 7, "#c99a4e", 1, -0.7);
    ellipse(172, gy, 15, 7, "#c99a4e", 1, 0.7);
  }
  // Spilled flour beside the sack.
  ellipse(268, 856, 62, 14, FLOUR, 0.9);
  ellipse(300, 848, 30, 10, FLOUR, 0.9);

  // Mixing bowl with dough, lower right.
  ellipse(862, 864, 104, 20, "#6e3f1c", 0.30);
  capsuleO(908, 742, 962, 664, 11, ["#c98d54", "#a96a38"], INK, 5); // spoon
  ellipseO(862, 742, 62, 26, "#f0d9ae", INK, 5);          // dough mound
  ellipse(838, 732, 26, 12, "#f8ead0");
  fill(762, 756, 962, 872, (x, y) => {
    const u = (x - 862) / 100, v = (y - 756) / 112;
    return y >= 756 && u * u + v * v <= 1;
  }, ["#5da08e", "#43796a"]);
  arc(862, 756, 100, 0.06, Math.PI - 0.06, 12, INK);      // bowl outline
  ellipseO(862, 756, 100, 24, "#8fc4b2", INK, 6);          // rim
  ellipse(862, 756, 82, 16, "#e9d3a8");                    // dough surface
  ellipse(826, 806, 34, 16, "#ffffff", 0.20, -0.5);        // sheen
  // Two eggs keeping the bowl company.
  ellipseO(742, 840, 24, 30, ["#fff3da", "#ecd3a4"], INK, 5, 1, 0.18);
  ellipseO(788, 850, 22, 27, ["#ffe9c4", "#e6c48c"], INK, 5, 1, -0.14);

  // Rolling pin resting on the counter front.
  ellipse(330, 952, 150, 18, "#6e3f1c", 0.28);
  capsuleO(196, 946, 252, 930, 13, ["#b3813f", "#96682c"], INK, 5);
  capsuleO(408, 902, 464, 886, 13, ["#b3813f", "#96682c"], INK, 5);
  capsuleO(244, 932, 416, 904, 30, ["#eec088", "#d99a5f"], INK, 6);
  ellipse(300, 916, 52, 13, FLOUR, 0.75, -0.16);          // flour on the pin
}

// The lopsided loaf: a union of ellipses, one proud bubble on the left,
// the right side sagging and drooping like it is melting with pride too.
const LOAF = [
  [330, 330, 150, 118, -0.10],   // left shoulder
  [452, 282, 168, 132, -0.06],   // great bubble dome
  [596, 300, 150, 112, 0.10],    // middle
  [712, 352, 118, 88, 0.34],     // sagging right end
  [776, 428, 62, 84, 0.30],      // the droop itself
  [470, 372, 210, 92, 0.02],     // belly
  [640, 398, 140, 76, 0.16],
];
function drawLoaf() {
  // Outline pass, then crust.
  for (const [cx, cy, rx, ry, rot] of LOAF) {
    ellipse(cx, cy, rx + 8, ry + 8, "#6e3a17", 1, rot);
  }
  for (const [cx, cy, rx, ry, rot] of LOAF) {
    ellipse(cx, cy, rx, ry, ["#f0b45e", "#c97a30"], 1, rot);
  }
  // Toasted underside and side shading.
  ellipse(480, 438, 230, 46, "#9c551f", 0.55, 0.03);
  ellipse(716, 420, 86, 62, "#9c551f", 0.45, 0.35);
  ellipse(786, 470, 40, 52, "#8a4a1a", 0.5, 0.3);
  // Golden top light.
  ellipse(430, 232, 150, 56, "#ffd98c", 0.75, -0.08);
  ellipse(610, 258, 96, 40, "#ffd98c", 0.55, 0.12);
  ellipse(330, 272, 74, 38, "#ffcf7d", 0.6, -0.15);

  // Scoring slashes: flat pale lenses opened in the crust, each with a
  // thin toasted lip along its lower edge.
  const slashes = [
    [398, 266, 62, -0.52], [536, 238, 66, -0.46], [662, 276, 54, -0.42],
  ];
  for (const [cx, cy, rx, rot] of slashes) {
    ellipse(cx, cy + 7, rx, 15, "#8a4a1a", 0.85, rot);
    ellipse(cx, cy, rx, 14, "#f7e3b4", 1, rot);
    ellipse(cx - 6, cy - 3, rx * 0.72, 7, "#fff3d2", 1, rot);
  }
  // A comically small fourth slash on the droop, as if it tried.
  ellipse(768, 392, 30, 9, "#8a4a1a", 0.8, -0.45);
  ellipse(768, 388, 30, 8, "#f7e3b4", 1, -0.45);

  // Flour dusting across the crust.
  for (let i = 0; i < 90; i++) {
    const a = rnd() * Math.PI * 2, rr = Math.sqrt(rnd());
    const fx = 500 + Math.cos(a) * rr * 300;
    const fy = 300 + Math.sin(a) * rr * 118 - 26;
    circle(fx, fy, 2 + rnd() * 5, FLOUR, 0.25 + rnd() * 0.4);
  }
  ellipse(452, 206, 96, 22, FLOUR, 0.5, -0.06);
  ellipse(300, 258, 56, 16, FLOUR, 0.45, -0.2);

  // A dough drip stretching off the droopy end, about to fall.
  capsule(800, 486, 804, 522, 12, "#c97a30");
  ellipseO(805, 536, 16, 22, ["#e8a34c", "#c97a30"], "#6e3a17", 5);
  circle(799, 527, 5, "#ffd98c", 0.9);

  // Steam curls rising off the fresh crust.
  for (const [sx, sy, flip] of [[392, 168, 1], [560, 140, -1], [688, 196, 1]]) {
    const pts = [];
    for (let i = 0; i <= 30; i++) {
      const t = i / 30;
      pts.push([sx + Math.sin(t * Math.PI * 2.2) * 20 * flip, sy - t * 96]);
    }
    stroke(pts, 9, "#ffffff", 0.55);
    stroke(pts, 4.5, "#ffffff", 0.75);
  }
  // Pride sparkles around the loaf.
  sparkle(196, 238, 30, "#fff3c4");
  sparkle(842, 262, 26, "#fff3c4");
  sparkle(760, 150, 20, "#fff3c4", 0.9);
  sparkle(268, 128, 18, "#fff3c4", 0.9);
  // Wobble lines by the droop: it is heavy and it knows it.
  arc(868, 420, 44, -0.7, 0.7, 7, INK, 0.55);
  arc(868, 420, 72, -0.55, 0.55, 7, INK, 0.35);
}

function drawRobot() {
  const MINT = ["#d8efe2", "#a5cdb6"];
  const MINT_D = "#7fb098";

  // Legs: one planted, one up on tiptoe under the loaf's weight.
  capsuleO(462, 792, 452, 842, 24, MINT, INK, 6);
  capsuleO(566, 792, 592, 830, 24, MINT, INK, 6);
  // Shoes: coral, the right one barely touching down.
  ellipseO(446, 854, 46, 22, ["#f0856a", "#d95f43"], INK, 6, 1, -0.04);
  ellipseO(612, 848, 44, 20, ["#f0856a", "#d95f43"], INK, 6, 1, 0.42);
  ellipse(428, 844, 18, 8, "#ffc4ae", 0.8, -0.1);
  // Floury footprints on the counter.
  ellipse(388, 872, 26, 9, FLOUR, 0.55, 0.2);
  ellipse(656, 876, 24, 9, FLOUR, 0.5, -0.25);

  // Arms raised high, holding the loaf up like a trophy. Drawn before the
  // body so the shoulders tuck behind it; hands redrawn over the loaf later.
  capsuleO(408, 664, 322, 540, 27, MINT, INK, 6);          // left upper arm
  capsuleO(322, 540, 352, 442, 24, MINT, INK, 6);          // left forearm
  capsuleO(616, 664, 706, 560, 27, MINT, INK, 6);          // right upper arm
  capsuleO(706, 560, 700, 478, 24, MINT, INK, 6);          // right forearm
  circleO(322, 540, 30, MINT_D, INK, 6);                   // elbow joints
  circleO(706, 560, 30, MINT_D, INK, 6);
  circle(322, 540, 11, "#5d8a72");
  circle(706, 560, 11, "#5d8a72");

  // Body: a small rounded drum of a torso, leaning into the effort.
  rrectO(512, 726, 232, 196, 74, MINT, INK, 7, 1, -0.03);
  // Chest dial peeking above the apron: pressure at maximum pride.
  circleO(512, 656, 27, CREAM, INK, 5);
  arc(512, 656, 18, Math.PI * 0.95, Math.PI * 2.05, 5, "#d95f43");
  capsule(512, 656, 526, 642, 5, INK);
  circle(512, 656, 5, INK);

  // Apron: cream, coral trim, a heart, and a floury handprint.
  polygon([[448, 668], [576, 668], [606, 816], [418, 816]], INK);
  polygon([[456, 674], [568, 674], [596, 808], [428, 808]],
          ["#fff8ea", "#f2ddba"]);
  capsule(456, 674, 568, 674, 7, "#e06a4e");               // apron top trim
  capsule(452, 640, 462, 678, 9, "#e06a4e");               // straps
  capsule(572, 640, 562, 678, 9, "#e06a4e");
  heart(512, 724, 30, "#e06a4e");
  ellipse(502, 712, 10, 6, "#ffb59d", 0.9, -0.5);
  rrectO(512, 786, 92, 44, 14, "#f7e8cb", "#d9b983", 4);  // pocket
  for (let sx = 476; sx <= 548; sx += 12) {                // pocket stitching
    capsule(sx, 770, sx + 6, 770, 2.6, "#c99a4e");
    capsule(sx, 802, sx + 6, 802, 2.6, "#c99a4e");
  }
  // A measuring spoon tucked in the pocket, just in case.
  capsuleO(540, 776, 562, 736, 7, ["#c98d54", "#a96a38"], INK, 4);
  ellipseO(566, 728, 13, 17, ["#e0aa6e", "#c98d54"], INK, 4, 1, 0.4);
  // The handprint, pressed in flour mid-bake.
  ellipse(452, 756, 17, 20, FLOUR, 0.95, 0.2);
  for (let i = 0; i < 4; i++) {
    capsule(438 + i * 10, 742, 434 + i * 11, 722 - (i === 1 || i === 2 ? 6 : 0),
            5.5, FLOUR, 0.95);
  }
  ellipse(584, 692, 22, 12, FLOUR, 0.8, 0.4);              // flour smears
  ellipse(478, 802, 34, 12, FLOUR, 0.7, -0.1);

  // Neck and ear dials.
  rrectO(512, 632, 64, 40, 14, MINT_D, INK, 6);
  circleO(356, 566, 34, ["#f0856a", "#d95f43"], INK, 6);
  circleO(668, 566, 34, ["#f0856a", "#d95f43"], INK, 6);
  circle(356, 566, 15, "#b34a32");
  circle(668, 566, 15, "#b34a32");
  circle(356, 566, 6, "#ffd9c9");
  circle(668, 566, 6, "#ffd9c9");

  // Head: a big friendly dome, tilted up toward its masterpiece.
  ellipseO(512, 552, 158, 132, MINT, INK, 7, 1, -0.02);
  ellipse(512, 648, 128, 42, "#8ab89e", 0.5);              // chin shading
  ellipse(428, 468, 72, 34, "#ffffff", 0.55, -0.45);       // enamel shine
  // Face plate.
  ellipse(512, 566, 128, 104, ["#fffaf0", "#f6e3c2"]);

  // Eyes: huge, glossy, gazing up at the loaf.
  for (const ex of [458, 566]) {
    ellipseO(ex, 548, 34, 42, "#ffffff", INK, 5);
    ellipse(ex, 538, 19, 25, ["#3d6b5c", "#22453a"]);      // iris, looking up
    ellipse(ex, 536, 10, 14, "#17302a");                   // pupil
    circle(ex - 7, 526, 7, "#ffffff");                     // highlights
    circle(ex + 8, 546, 3.5, "#ffffff", 0.9);
    arc(ex, 540, 37, Math.PI * 1.12, Math.PI * 1.88, 8, INK); // upper lid line
  }
  // Raised, earnest eyebrows, clear of the hat band above them.
  stroke(bez([424, 506], [456, 490], [490, 504]), 8, INK);
  stroke(bez([534, 504], [568, 490], [600, 506]), 8, INK);

  // Rosy cheeks, one dusted with flour.
  ellipse(414, 606, 30, 19, "#f6a58c", 0.75, -0.15);
  ellipse(610, 606, 30, 19, "#f6a58c", 0.75, 0.15);
  ellipse(618, 598, 24, 14, FLOUR, 0.85, 0.3);
  ellipse(404, 560, 20, 30, FLOUR, 0.7, 0.3);              // flour on the dome

  // Open, delighted grin.
  fill(468, 600, 556, 662, (x, y) => {
    const u = (x - 512) / 44, v = (y - 602) / 56;
    return y >= 602 && u * u + v * v <= 1;
  }, "#7c3a2a");
  ellipse(512, 644, 26, 15, "#ef8b7d");                    // tongue
  arc(512, 602, 45, 0.12, Math.PI - 0.12, 8, INK);         // grin outline
  capsule(482, 605, 542, 605, 5, "#ffffff");               // top teeth
  // A tiny flour moustache it does not know about.
  ellipse(486, 588, 20, 6.5, FLOUR, 0.95, -0.22);
  ellipse(538, 588, 20, 6.5, FLOUR, 0.95, 0.22);

  // (The chef hat is drawn after the loaf: see drawHat. The loaf rests
  // right on it, and the squashed hat must stay visible in front.)

  // Flour dust hanging in the air around the robot.
  for (let i = 0; i < 130; i++) {
    const a = rnd() * Math.PI * 2, rr = 170 + rnd() * 260;
    const fx = 512 + Math.cos(a) * rr * 1.15;
    const fy = 580 + Math.sin(a) * rr * 0.95;
    if (fy > 856) continue;
    circle(fx, fy, 1.6 + rnd() * 4.2, FLOUR, 0.35 + rnd() * 0.5);
  }
  // Powder puffs kicked up beside its feet, clear of the shoes.
  for (const [cx, cy, r] of [[372, 838, 20], [404, 856, 14], [664, 842, 19],
                             [640, 860, 13]]) {
    circle(cx, cy, r, FLOUR, 0.5);
    circle(cx, cy - r * 0.4, r * 0.62, FLOUR, 0.6);
  }
}

// Chef hat, perched at a jaunty angle and squashed flat by the loaf
// resting on it. Drawn over the crust so the squash gag reads clearly.
function drawHat() {
  const hat = [
    [452, 434, 52, 38], [512, 418, 60, 44], [572, 434, 52, 38],
    [482, 410, 48, 36], [544, 410, 48, 36],
  ];
  for (const [cx, cy, rx, ry] of hat) ellipse(cx, cy, rx + 7, ry + 7, INK);
  for (const [cx, cy, rx, ry] of hat) {
    ellipse(cx, cy, rx, ry, ["#ffffff", "#e9dcc4"]);
  }
  // Pleat lines in the puffs and a soft top light.
  for (const px0 of [468, 512, 556]) {
    stroke(bez([px0, 448], [px0 - 6, 420], [px0, 392]), 4, "#d9c8a4", 0.9);
  }
  ellipse(486, 402, 40, 17, "#ffffff", 0.9, -0.2);
  ellipse(512, 452, 96, 16, "#e3d0aa", 0.8);               // squash shadow
  rrectO(512, 462, 196, 44, 20, ["#fffaf0", "#ecd9b4"], INK, 6, 1, -0.03);
  capsule(432, 476, 592, 470, 5, "#d9b983", 0.8);
  ellipse(560, 452, 34, 12, FLOUR, 0.9, 0.15);             // flour on the band
  ellipse(452, 466, 22, 9, FLOUR, 0.85, -0.1);
}

// Hands gripping the loaf from underneath, drawn over the crust.
function drawHands() {
  const MINT = ["#d8efe2", "#a5cdb6"];
  for (const [hx, hy, flip] of [[356, 450, 1], [696, 488, -1]]) {
    ellipseO(hx, hy, 44, 29, MINT, INK, 6, 1, flip * 0.25);
    for (let i = 0; i < 3; i++) {
      const fx = hx + flip * (i - 1) * 25;
      capsuleO(fx, hy - 12, fx + flip * 7, hy - 40, 11.5,
               ["#eef7ee", "#b9d8c2"], INK, 5);
    }
    ellipse(hx - flip * 10, hy + 6, 20, 12, FLOUR, 0.85, flip * 0.3);
  }
}

function circleO(cx, cy, r, spec, outline, w = 6, alpha = 1) {
  ellipseO(cx, cy, r, r, spec, outline, w, alpha);
}

function drawFinish() {
  // Gentle warm vignette: darken only toward the corners so the hero
  // stays bright and the eye lands on the robot and its loaf.
  const dark = hex("#7c3f16");
  for (let iy = 0; iy < H; iy++) {
    const y = (iy + 0.5) / SS;
    for (let ix = 0; ix < W; ix++) {
      const x = (ix + 0.5) / SS;
      const d = Math.hypot(x - 512, y - 490) / 780;
      const a = Math.max(0, d - 0.62) * 0.42;
      if (a > 0) blend(ix, iy, dark, Math.min(0.24, a));
    }
  }
}

// ---------------------------------------------------------------- PNG out
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePNG() {
  // Box-downsample the supersampled canvas to 1024x1024 RGBA.
  const raw = Buffer.alloc(OUT_W * (OUT_W * 4 + 1));
  let o = 0;
  for (let y = 0; y < OUT_W; y++) {
    raw[o++] = 0; // filter: none
    for (let x = 0; x < OUT_W; x++) {
      let r = 0, g = 0, b = 0;
      for (let dy = 0; dy < SS; dy++) {
        for (let dx = 0; dx < SS; dx++) {
          const i = ((y * SS + dy) * W + (x * SS + dx)) * 4;
          r += px[i]; g += px[i + 1]; b += px[i + 2];
        }
      }
      const n = SS * SS;
      raw[o++] = Math.round(r / n);
      raw[o++] = Math.round(g / n);
      raw[o++] = Math.round(b / n);
      raw[o++] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(OUT_W, 0);
  ihdr.writeUInt32BE(OUT_W, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 6;  // colour type RGBA
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------- main
drawBackground();
drawProps();
drawRobot();   // arms and body first...
drawLoaf();    // ...the loaf hoisted over them...
drawHat();     // ...the hat squashed visibly under its weight...
drawHands();   // ...fingers gripping over the crust
drawFinish();

const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "entry.png"), encodePNG());
