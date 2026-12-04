/**
 * 生成 App 占位图标（纯色 + 简单波纹），无第三方依赖。
 * 运行：node scripts/make-assets.cjs
 */
const zlib = require('zlib');
const fs = require('fs');
const path = require('path');

function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])));
  return Buffer.concat([len, typeBuf, data, crc]);
}

function makePng(size, pixelFn) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((size * 4 + 1) * size);
  let p = 0;
  for (let y = 0; y < size; y++) {
    raw[p++] = 0; // filter none
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixelFn(x, y, size);
      raw[p++] = r; raw[p++] = g; raw[p++] = b; raw[p++] = a;
    }
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    sig,
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const GREEN = [11, 110, 79];
const LIGHT = [227, 244, 236];

function iconPixel(x, y, size) {
  const cx = size / 2;
  const cy = size / 2;
  const d = Math.sqrt((x - cx) ** 2 + (y - cy) ** 2);
  // 三条水流弧线
  const wave = Math.sin((x / size) * Math.PI * 3) * size * 0.06;
  const onWave = Math.abs(y - (cy + wave) - d * 0.15) < size * 0.035 && d < size * 0.36;
  if (onWave) return [...LIGHT, 255];
  if (d > size * 0.42) return [...GREEN, 255];
  return [...GREEN, 255];
}

const out = path.join(__dirname, '..', 'assets');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'icon.png'), makePng(1024, iconPixel));
fs.writeFileSync(path.join(out, 'adaptive-icon.png'), makePng(1024, iconPixel));
fs.writeFileSync(path.join(out, 'favicon.png'), makePng(48, iconPixel));
fs.writeFileSync(path.join(out, 'splash.png'), makePng(1284, () => [...GREEN, 255]));
console.log('assets written to', out);
