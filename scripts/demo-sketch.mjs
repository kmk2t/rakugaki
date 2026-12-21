const CANVAS_WIDTH = 1280;
const CANVAS_HEIGHT = 960;
const STEP = 10;

function sameSequenceEveryRun(seed) {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}
const rand = sameSequenceEveryRun(20261206);
const noise = (amount) => (rand() * 2 - 1) * amount;

function line(a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length = Math.hypot(dx, dy);
  const n = Math.max(2, Math.ceil(length / STEP));
  const nx = -dy / length;
  const ny = dx / length;
  const bow = noise(length * 0.012);
  const wave = 1 + rand() * 1.5;
  const phase = rand() * Math.PI * 2;
  const points = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const off =
      bow * Math.sin(Math.PI * t) + wave * Math.sin(phase + t * length * 0.02) + noise(0.5);
    points.push([a[0] + dx * t + nx * off, a[1] + dy * t + ny * off]);
  }
  return points;
}

function polyline(corners) {
  const points = [];
  for (let i = 1; i < corners.length; i++) {
    points.push(...line(corners[i - 1], corners[i]).slice(i === 1 ? 0 : 1));
  }
  return points;
}

const near = ([x, y], amount) => [x + noise(amount), y + noise(amount)];

function rect(x1, y1, x2, y2) {
  const start = near([x1, y1], 4);
  return polyline([
    start,
    near([x2, y1], 5),
    near([x2, y2], 5),
    near([x1, y2], 5),
    [start[0] + noise(4), start[1] - 6 - rand() * 8],
  ]);
}

function scribble(x1, y, x2) {
  const points = [];
  const phase = rand() * Math.PI * 2;
  const wavelength = 30 + rand() * 10;
  const tilt = noise(6);
  for (let x = x1; x <= x2; x += 5) {
    const t = (x - x1) / (x2 - x1);
    const amp = 8 + 4 * Math.sin(phase * 1.7 + t * 9);
    points.push([
      x,
      y + tilt * t + amp * Math.sin(phase + ((x - x1) / wavelength) * Math.PI * 2) + noise(0.8),
    ]);
  }
  return points;
}

function ellipse(cx, cy, rx, ry) {
  const points = [];
  const start = -2.2;
  const sweep = Math.PI * 2 + 0.55;
  const n = Math.ceil(((rx + ry) * Math.PI) / STEP);
  const phase = rand() * Math.PI * 2;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const a = start + sweep * t;
    const r = 1 + 0.035 * Math.sin(phase + a * 2) - 0.07 * t;
    points.push([cx + rx * r * Math.cos(a) + noise(0.6), cy + ry * r * Math.sin(a) + noise(0.6)]);
  }
  return points;
}

const BLACK = "#111111";
const RED = "#c81e1e";
const BLUE = "#1d4ed8";

const pixelsToCanvasFractions = (strokes) =>
  strokes.map(({ color, points }) => ({
    color,
    points: points.map(([x, y]) => [x / CANVAS_WIDTH, y / CANVAS_HEIGHT]),
  }));

const windowFrame = { color: BLACK, points: rect(96, 160, 1184, 868) };
const sidebarEdge = { color: BLACK, points: line(near([356, 166], 4), near([352, 862], 4)) };
const sidebarMenu = [
  { color: BLACK, points: scribble(140, 262, 300) },
  { color: BLACK, points: scribble(140, 348, 280) },
  { color: BLACK, points: scribble(140, 434, 306) },
  { color: BLACK, points: scribble(140, 520, 268) },
];
const threeCards = [
  { color: BLACK, points: rect(420, 226, 632, 386) },
  { color: BLACK, points: rect(676, 226, 888, 386) },
  { color: BLACK, points: rect(932, 226, 1136, 386) },
];
const chartFrame = { color: BLACK, points: rect(420, 452, 1136, 806) };
const chartLine = {
  color: BLUE,
  points: polyline([
    [470, 730],
    [580, 640],
    [672, 690],
    [790, 560],
    [900, 610],
    [1078, 500],
  ]),
};
const circleAroundThirdCard = { color: RED, points: ellipse(1034, 306, 136, 112) };

/** @type {{ color: string, points: [number, number][] }[]} */
export const strokes = pixelsToCanvasFractions([
  windowFrame,
  sidebarEdge,
  ...sidebarMenu,
  ...threeCards,
  chartFrame,
  chartLine,
  circleAroundThirdCard,
]);

/**
 * Where on the screen the sketch goes: the canvas has no edges, so a 4:3 box as large as fits in the
 * middle of the canvas, above `bottom` (the zoom buttons over the canvas take the presses below it).
 */
export function sketchArea(canvas, bottom) {
  const room = { x: canvas.x, y: canvas.y, width: canvas.width, height: bottom - canvas.y };
  const scale = Math.min(room.width / CANVAS_WIDTH, room.height / CANVAS_HEIGHT) * 0.96;
  const width = CANVAS_WIDTH * scale;
  const height = CANVAS_HEIGHT * scale;
  return {
    x: room.x + (room.width - width) / 2,
    y: room.y + (room.height - height) / 2,
    width,
    height,
  };
}

export const MESSAGE = "Sketch the dashboard layout you have in mind";
export const HOST_FROM_README_EXAMPLE = "192.168.0.12";
