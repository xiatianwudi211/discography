#!/usr/bin/env node
// Builds a ONE OK ROCK edition of the gallery from oor-work/data.json: ten album covers from
// Apple's public artwork CDN, plus printed disc, back insert and booklet pages composed with sharp.
// Writes public/albums/<slug>/{cover,disc,back,booklet-back,booklet/*}.{avif,webp} and collection.json.
import sharp from 'sharp';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scripts = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(scripts, '..');
const work = path.resolve(root, '..', 'oor-work');
const outRoot = path.join(root, 'public', 'albums');
const data = JSON.parse(await readFile(path.join(work, 'data.json'), 'utf8'));

const FONT = 'Arial, Helvetica, sans-serif';
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const clean = (s) => String(s).replace(/×/g, 'x').replace(/[’‘]/g, "'").replace(/[“”]/g, '"');
const svg = (w, h, body) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`);
const hex = ({ r, g, b }) => '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
const mix = (a, b, t) => ({ r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t });
const WHITE = { r: 255, g: 255, b: 255 }, BLACK = { r: 14, g: 14, b: 16 };
const slug = (s) => clean(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

async function emit(buf, base, width, height, q) {
  const img = sharp(buf).resize({ width, height, fit: 'inside', withoutEnlargement: true });
  await img.clone().avif({ quality: q.avif, effort: 4, chromaSubsampling: '4:4:4' }).toFile(`${base}.avif`);
  await img.clone().webp({ quality: q.webp, effort: 6 }).toFile(`${base}.webp`);
}
const text = (x, y, s, size, fill, extra = '') => `<text x="${x}" y="${y}" font-family="${FONT}" font-size="${size}" fill="${fill}" ${extra}>${esc(clean(s))}</text>`;
const cap = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

// ---- one album ----
async function build(album, index) {
  const dir = path.join(outRoot, slug(album.title));
  await mkdir(path.join(dir, 'booklet'), { recursive: true });
  const coverFile = path.join(work, album.cover);
  const title = clean(album.title), year = album.year;
  const dom = (await sharp(coverFile).stats()).dominant;
  const base = mix(dom, BLACK, 0.45), light = mix(dom, WHITE, 0.45);
  const tracks = album.tracks || [];

  // front cover + the phone-sized copy
  await emit(coverFile, path.join(dir, 'cover'), 1024, 1024, { avif: 62, webp: 86 });
  await sharp(coverFile).resize({ width: 640, height: 640, fit: 'inside' }).avif({ quality: 62, effort: 4 }).toFile(path.join(dir, 'cover-small.avif'));
  await sharp(coverFile).resize({ width: 640, height: 640, fit: 'inside' }).webp({ quality: 86, effort: 6 }).toFile(path.join(dir, 'cover-small.webp'));

  // printed disc: the cover clipped to a circle, with a centre hole and a printed rim
  const W = 1200;
  const mask = await sharp(svg(1000, 1000, '<circle cx="500" cy="500" r="500" fill="#fff"/>')).png().toBuffer();
  const round = await sharp(coverFile).resize(1000, 1000, { fit: 'cover' }).composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer();
  const discInk = svg(W, W, `
    <circle cx="600" cy="600" r="505" fill="none" stroke="rgba(255,255,255,.45)" stroke-width="2"/>
    <circle cx="600" cy="600" r="499" fill="none" stroke="rgba(0,0,0,.25)" stroke-width="1"/>
    <rect x="230" y="86" width="740" height="50" rx="25" fill="rgba(0,0,0,.62)"/>
    ${text(600, 120, 'ONE OK ROCK', 24, '#fff', 'text-anchor="middle" letter-spacing="7" font-weight="600"')}
    <rect x="230" y="1064" width="740" height="50" rx="25" fill="rgba(0,0,0,.62)"/>
    ${text(600, 1098, `${title}  ·  ${year}`, 22, '#fff', 'text-anchor="middle" letter-spacing="3"')}
    <circle cx="600" cy="600" r="56" fill="#cfcdc6"/>
    <circle cx="600" cy="600" r="47" fill="#1b1b1e"/>
    <circle cx="600" cy="600" r="36" fill="#e6e4de"/>
    <circle cx="600" cy="600" r="22" fill="#101012"/>
  `);
  const discBg = await sharp({ create: { width: W, height: W, channels: 4, background: { ...mix(dom, WHITE, 0.82), alpha: 1 } } }).png().toBuffer();
  const disc = await sharp(discBg).composite([
    { input: round, left: 100, top: 100 },
    { input: await sharp(discInk).png().toBuffer(), left: 0, top: 0 },
  ]).png().toBuffer();
  await emit(disc, path.join(dir, 'disc'), 1200, 1200, { avif: 58, webp: 84 });
  await emit(disc, path.join(dir, 'disc-small'), 512, 512, { avif: 58, webp: 84 });

  // back insert: spine, title, tracklist, barcode and a small cover
  const BW = 1400, BH = 1000;
  const cols = [tracks.slice(0, 8), tracks.slice(8, 16)];
  const trackInk = cols.map((col, ci) => col.map((t, i) =>
    text(140 + ci * 470, 320 + i * 40, `${String(ci * 8 + i + 1).padStart(2, '0')}  ${cap(clean(t.title), 26)}`, 20, 'rgba(255,255,255,.86)')
  ).join('')).join('');
  const bars = Array.from({ length: 34 }, (_, i) => {
    const w = 2 + ((i * 7 + index * 3) % 5), x = 1080 + Array.from({ length: i }, (_, j) => 2 + ((j * 7 + index * 3) % 5) + 2).reduce((a, b) => a + b, 0);
    return `<rect x="${x}" y="770" width="${w}" height="86" fill="#fff"/>`;
  }).join('');
  const backBody = svg(BW, BH, `
    <rect width="${BW}" height="${BH}" fill="${hex(mix(base, BLACK, 0.55))}"/>
    <rect x="0" y="0" width="88" height="${BH}" fill="rgba(255,255,255,.07)"/>
    ${text(46, BH - 30, `ONE OK ROCK   ${title}   ${year}`, 20, 'rgba(255,255,255,.85)', `transform="rotate(-90 46 ${BH - 30})" letter-spacing="4"`)}
    ${text(140, 96, 'ONE OK ROCK', 20, hex(light), 'letter-spacing="9" font-weight="600"')}
    ${text(140, 190, title, 58, '#fff', 'font-weight="700"')}
    ${text(140, 238, `${year}  ·  STUDIO ALBUM  ·  ${tracks.length} TRACKS`, 19, 'rgba(255,255,255,.6)', 'letter-spacing="3"')}
    ${trackInk}
    ${bars}
    ${text(1080, 885, `OOR ${String(album.id).slice(-6)}`, 15, 'rgba(255,255,255,.55)', 'letter-spacing="3"')}
    ${text(140, 950, 'ONE OK ROCK  ·  10969 Inc. / Fueled By Ramen', 15, 'rgba(255,255,255,.42)', 'letter-spacing="2"')}
  `);
  const back = await sharp(backBody).png().toBuffer();
  const thumb = await sharp(coverFile).resize(260, 260, { fit: 'cover' }).png().toBuffer();
  const backDone = await sharp(back).composite([{ input: thumb, left: 1080, top: 60 }]).png().toBuffer();
  await emit(backDone, path.join(dir, 'back'), 1320, 1320, { avif: 52, webp: 78 });

  // booklet back page: darkened cover with the tracklist
  const bbBg = await sharp(coverFile).resize(1024, 1024, { fit: 'cover' }).modulate({ brightness: 0.45 }).blur(2).png().toBuffer();
  const bbInk = svg(1024, 1024, `
    <rect x="0" y="0" width="1024" height="1024" fill="rgba(0,0,0,.32)"/>
    ${text(70, 110, 'ONE OK ROCK', 22, hex(light), 'letter-spacing="9" font-weight="600"')}
    ${text(70, 180, title, 54, '#fff', 'font-weight="700"')}
    ${text(70, 220, year, 20, 'rgba(255,255,255,.6)', 'letter-spacing="4"')}
    ${tracks.slice(0, 13).map((t, i) => text(70, 300 + i * 44, `${String(i + 1).padStart(2, '0')}  ${cap(clean(t.title), 34)}`, 20, 'rgba(255,255,255,.85)')).join('')}
    ${text(70, 960, 'ONE OK ROCK  ·  10969 Inc.', 16, 'rgba(255,255,255,.5)', 'letter-spacing="3"')}
  `);
  const bb = await sharp(bbBg).composite([{ input: await sharp(bbInk).png().toBuffer(), left: 0, top: 0 }]).png().toBuffer();
  await emit(bb, path.join(dir, 'booklet-back'), 1024, 1024, { avif: 60, webp: 85 });

  // five interior spreads (each is split into two pages by the viewer)
  const positions = ['centre', 'north', 'south', 'east', 'west'];
  const spreads = [
    { k: 'title', lines: [title, year, 'ONE OK ROCK'] },
    { k: 'tracks', lines: [] },
    { k: 'band', lines: ['ONE OK ROCK', 'TAKA · TORU · RYOTA · TOMOYA'] },
    { k: 'notes', lines: ['A JAPANESE ROCK BAND', 'FORMED IN TOKYO, 2005', 'ONE O’CLOCK REHEARSALS'] },
    { k: 'credits', lines: ['PRODUCED & PERFORMED BY ONE OK ROCK', '10969 INC. / FUELED BY RAMEN', 'THANK YOU FOR LISTENING'] },
  ];
  const scans = [];
  for (let p = 0; p < 5; p++) {
    const s = spreads[p];
    const bg = await sharp(coverFile).resize(2048, 1024, { fit: 'cover', position: positions[p] }).modulate({ brightness: 0.42 }).blur(4).png().toBuffer();
    let ink = `<rect width="2048" height="1024" fill="rgba(0,0,0,.42)"/><rect x="1023" y="0" width="2" height="1024" fill="rgba(255,255,255,.22)"/>`;
    ink += text(80, 78, 'ONE OK ROCK', 18, hex(light), 'letter-spacing="8"');
    ink += text(1968, 78, `${title}  ·  ${year}`, 18, 'rgba(255,255,255,.6)', 'text-anchor="end" letter-spacing="3"');
    if (s.k === 'tracks') {
      tracks.slice(0, 20).forEach((t, i) => {
        const x = i < 10 ? 100 : 1080, y = 220 + (i % 10) * 66;
        ink += text(x, y, `${String(i + 1).padStart(2, '0')}  ${cap(clean(t.title), 28)}`, 24, 'rgba(255,255,255,.9)');
      });
    } else {
      s.lines.forEach((line, i) => {
        const size = i === 0 ? 76 : i === 1 ? 40 : 24;
        ink += text(1024, 420 + i * 120, line, size, i === 0 ? '#fff' : hex(light), 'text-anchor="middle" font-weight="600" letter-spacing="4"');
      });
    }
    ink += text(1024, 970, String(p * 2 + 2).padStart(2, '0') + ' / ' + String(p * 2 + 3).padStart(2, '0'), 16, 'rgba(255,255,255,.45)', 'text-anchor="middle" letter-spacing="4"');
    const spread = await sharp(bg).composite([{ input: await sharp(svg(2048, 1024, ink)).png().toBuffer(), left: 0, top: 0 }]).png().toBuffer();
    const name = `booklet/${String(p + 2).padStart(2, '0')}`;
    await emit(spread, path.join(dir, name), 2048, 2048, { avif: 52, webp: 78 });
    scans.push(`${name}.avif`);
  }

  const motifs = ['sun', 'waves', 'arches', 'rings', 'lines'];
  return {
    id: slug(album.title),
    title,
    year,
    kind: 'Studio album',
    cover: 'cover.avif',
    coverSmall: 'cover-small.avif',
    disc: 'disc.avif',
    discSmall: 'disc-small.avif',
    back: 'back.avif',
    bookletBack: 'booklet-back.avif',
    bookletScans: scans,
    bookletPageCount: 12,
    bookletFit: 'contain',
    color: hex(base),
    accent: hex(light),
    motif: motifs[index % motifs.length],
    appleMusic: album.id,
    appleMusicCountry: 'us',
    tracks: tracks.map((t) => ({ title: clean(t.title), length: t.length, apple: t.apple })),
    artist: 'ONE OK ROCK',
  };
}

const albums = [];
for (let i = 0; i < data.albums.length; i++) {
  const a = await build(data.albums[i], i);
  albums.push(a);
  console.log(`${a.year}  ${a.id.padEnd(24)}  ${a.tracks.length} tracks  ${a.color}`);
}
const theme = { background: '#ebe3d4', backgroundCenter: '#f6f0e5', backgroundEdge: '#e1d7c5', ink: '#252521' };
await writeFile(path.join(outRoot, 'collection.json'), JSON.stringify({ name: 'ONE OK ROCK Discography', theme, albums }, null, 2) + '\n');
console.log(`collection.json: ${albums.length} ONE OK ROCK albums`);
