// Looks for gray bands and diagonal patches in a rakugaki PNG. Usage: node scripts/png-stats.mjs <file.png>...
// Prints JSON. Exit 1 when a file has stray pixels (not background, not a stroke or its edge).
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";

function decode(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error("not a PNG");
  let off = 8;
  let width = 0;
  let height = 0;
  let colorType = 0;
  const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString("ascii", off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      if (data[8] !== 8) throw new Error("only 8-bit PNG");
      colorType = data[9];
      if (data[12] !== 0) throw new Error("interlaced PNG is not supported");
    } else if (type === "IDAT") idat.push(data);
    off += 12 + len;
  }
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[colorType];
  if (!channels) throw new Error(`color type ${colorType} is not supported`);
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? out[y * stride + x - channels] : 0;
      const b = y > 0 ? out[(y - 1) * stride + x] : 0;
      const c = x >= channels && y > 0 ? out[(y - 1) * stride + x - channels] : 0;
      let v = line[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[y * stride + x] = v & 255;
    }
  }
  const rgb = new Uint8Array(width * height * 3);
  for (let i = 0; i < width * height; i++) {
    const o = i * channels;
    const gray = colorType === 0 || colorType === 4;
    const alpha = colorType === 4 ? out[o + 1] : colorType === 6 ? out[o + 3] : 255;
    for (let k = 0; k < 3; k++) {
      const v = gray ? out[o] : out[o + k];
      rgb[i * 3 + k] = Math.round((v * alpha + 255 * (255 - alpha)) / 255);
    }
  }
  return { width, height, rgb };
}

function analyze(file) {
  const { width, height, rgb } = decode(readFileSync(file));
  const counts = new Map();
  for (let i = 0; i < width * height; i++) {
    const key = (rgb[i * 3] << 16) | (rgb[i * 3 + 1] << 8) | rgb[i * 3 + 2];
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const [bgKey] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  const bg = [(bgKey >> 16) & 255, (bgKey >> 8) & 255, bgKey & 255];
  const dist = (i) =>
    Math.max(
      Math.abs(rgb[i * 3] - bg[0]),
      Math.abs(rgb[i * 3 + 1] - bg[1]),
      Math.abs(rgb[i * 3 + 2] - bg[2]),
    );
  const strong = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) if (dist(i) > 100) strong[i] = 1;
  // Pixels within `r` px of a strong pixel are a stroke's anti-aliased edge.
  const r = 3;
  const near = new Uint8Array(width * height);
  const rowHit = new Uint8Array(width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if (!strong[y * width + x]) continue;
      for (let dx = -r; dx <= r; dx++) {
        const nx = x + dx;
        if (nx >= 0 && nx < width) rowHit[y * width + nx] = 1;
      }
    }
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      for (let dy = -r; dy <= r; dy++) {
        const ny = y + dy;
        if (ny >= 0 && ny < height && rowHit[ny * width + x]) {
          near[y * width + x] = 1;
          break;
        }
      }
    }
  let nonBg = 0;
  let stray = 0;
  let strokePx = 0;
  const rowStray = new Uint32Array(height);
  for (let i = 0; i < width * height; i++) {
    if (strong[i]) strokePx++;
    if (dist(i) > 0) {
      nonBg++;
      if (!near[i]) {
        stray++;
        rowStray[(i / width) | 0]++;
      }
    }
  }
  const strayRows = [...rowStray].filter((n) => n > 0).length;
  return {
    file,
    size: `${width}x${height}`,
    background: `rgb(${bg.join(",")})`,
    backgroundShare: Number((counts.get(bgKey) / (width * height)).toFixed(4)),
    strokePixels: strokePx,
    nonBackgroundPixels: nonBg,
    strayPixels: stray,
    rowsWithStrayPixels: strayRows,
    colors: counts.size,
    ok: stray === 0,
  };
}

let bad = false;
for (const file of process.argv.slice(2)) {
  const result = analyze(file);
  console.log(JSON.stringify(result));
  if (!result.ok) bad = true;
}
process.exit(bad ? 1 : 0);
