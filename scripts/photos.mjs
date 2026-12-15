#!/usr/bin/env node
// 현장 사진 정리
//
// 사용법
//   npm run photos -- 현장/2026-12-15-티앤플로우
//     → 원본/ 사진을 번호(01, 02 …)로 정리해 아래를 만듭니다.
//       발행용/블로그/NN.jpg   긴 변 1600px, 회전 보정, 위치(GPS) 등 메타데이터 삭제
//       발행용/인스타/NN.jpg   1080×1350(4:5), 피사체 중심 자동 자르기
//       발행용/밀착-N.jpg      번호가 찍힌 한 장짜리 모아보기(20장씩) — AI가 사진을 '보는' 용도
//       사진목록.md            번호·원본 파일명·촬영 시각·방향·30일 내 사용 여부
//
//   npm run photos -- 현장/2026-12-15-티앤플로우 --log "글 제목" --use 01,03,05
//     → 발행에 쓴 사진을 data/사진기록.csv 에 남깁니다(30일 재사용 방지).
import { readdir, readFile, mkdir, rm, writeFile, appendFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import exifReader from 'exif-reader';
import { LIMITS } from './lib/rules.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOG = path.join(ROOT, 'data', '사진기록.csv');
const EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.tif', '.tiff', '.heic', '.heif', '.avif']);
const SHEET_PER = 20;
const SHEET_COLS = 5;
const THUMB = 320;

function parseArgs(argv) {
  const out = { dir: null, log: null, use: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--log') out.log = argv[++i];
    else if (a === '--use') out.use = (argv[++i] || '').split(',').map((s) => s.trim().padStart(2, '0')).filter(Boolean);
    else if (!out.dir) out.dir = a;
  }
  return out;
}

const pad = (n) => String(n).padStart(2, '0');
const fmt = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
const sha1 = (buf) => createHash('sha1').update(buf).digest('hex');

async function readLog() {
  try {
    const text = await readFile(LOG, 'utf8');
    return text
      .split('\n')
      .slice(1)
      .filter(Boolean)
      .map((line) => {
        const [date, hash, site, no, title] = line.split(',');
        return { date, hash, site, no, title: (title || '').replace(/^"|"$/g, '') };
      });
  } catch {
    return [];
  }
}

/** HEIC(아이폰)는 sharp 기본 빌드가 읽지 못해 JPEG로 먼저 바꿉니다. */
async function toDecodable(file, buf) {
  const ext = path.extname(file).toLowerCase();
  if (ext !== '.heic' && ext !== '.heif') return { input: buf, converted: false };
  const { default: convert } = await import('heic-convert');
  const jpg = await convert({ buffer: buf, format: 'JPEG', quality: 0.95 });
  return { input: Buffer.from(jpg), converted: true };
}

async function readInfo(file) {
  const buf = await readFile(file);
  const { input, converted } = await toDecodable(file, buf);
  const meta = await sharp(input).metadata();
  let taken = null;
  let hadGps = false;
  if (meta.exif) {
    try {
      const ex = exifReader(meta.exif);
      taken = ex?.Photo?.DateTimeOriginal || ex?.Image?.DateTime || null;
      hadGps = Boolean(ex?.GPSInfo && Object.keys(ex.GPSInfo).length);
    } catch {
      /* 깨진 EXIF는 무시 */
    }
  }
  const takenFrom = taken ? '촬영' : '파일';
  if (!taken) taken = (await stat(file)).mtime;
  // EXIF orientation 5~8은 90도 회전이라 가로·세로가 바뀝니다.
  const rotated = (meta.orientation || 1) >= 5;
  const w = rotated ? meta.height : meta.width;
  const h = rotated ? meta.width : meta.height;
  return { file, buf, input, converted, taken, takenFrom, hadGps, w, h, hash: sha1(buf) };
}

async function contactSheets(items, outDir) {
  const sheets = [];
  for (let s = 0; s * SHEET_PER < items.length; s++) {
    const chunk = items.slice(s * SHEET_PER, (s + 1) * SHEET_PER);
    const rows = Math.ceil(chunk.length / SHEET_COLS);
    const gap = 8;
    const W = SHEET_COLS * THUMB + (SHEET_COLS + 1) * gap;
    const H = rows * THUMB + (rows + 1) * gap;
    const layers = [];
    for (let i = 0; i < chunk.length; i++) {
      const it = chunk[i];
      const x = gap + (i % SHEET_COLS) * (THUMB + gap);
      const y = gap + Math.floor(i / SHEET_COLS) * (THUMB + gap);
      const thumb = await sharp(it.input).rotate().resize(THUMB, THUMB, { fit: 'cover', position: 'attention' }).jpeg({ quality: 80 }).toBuffer();
      const label = Buffer.from(
        `<svg width="72" height="44"><rect width="72" height="44" rx="6" fill="#000" fill-opacity="0.72"/>` +
          `<text x="36" y="32" font-family="Arial, Helvetica, sans-serif" font-size="28" font-weight="700" fill="#fff" text-anchor="middle">${it.no}</text></svg>`,
      );
      layers.push({ input: thumb, left: x, top: y }, { input: label, left: x + 6, top: y + 6 });
    }
    const name = `밀착-${s + 1}.jpg`;
    await sharp({ create: { width: W, height: H, channels: 3, background: '#f2f2ee' } })
      .composite(layers)
      .jpeg({ quality: 82 })
      .toFile(path.join(outDir, name));
    sheets.push(name);
  }
  return sheets;
}

async function processSite(dir) {
  const srcDir = path.join(dir, '원본');
  let names;
  try {
    names = await readdir(srcDir);
  } catch {
    console.error(`원본 폴더가 없습니다: ${path.relative(ROOT, srcDir)}\n먼저 npm run new -- "현장이름" 으로 폴더를 만드세요.`);
    process.exit(1);
  }
  const files = names.filter((n) => EXT.has(path.extname(n).toLowerCase()) && !n.startsWith('.')).map((n) => path.join(srcDir, n));
  if (!files.length) {
    console.error(`원본/ 에 사진이 없습니다: ${path.relative(ROOT, srcDir)}`);
    process.exit(1);
  }

  const failed = [];
  const items = [];
  for (const f of files) {
    try {
      items.push(await readInfo(f));
    } catch (e) {
      failed.push(`${path.basename(f)} (${e.message.split('\n')[0]})`);
    }
  }
  items.sort((a, b) => a.taken - b.taken || a.file.localeCompare(b.file));
  items.forEach((it, i) => (it.no = pad(i + 1)));

  const out = path.join(dir, '발행용');
  await rm(out, { recursive: true, force: true });
  await mkdir(path.join(out, '블로그'), { recursive: true });
  await mkdir(path.join(out, '인스타'), { recursive: true });

  for (const it of items) {
    // sharp는 withMetadata()를 부르지 않으면 EXIF·GPS를 남기지 않습니다.
    await sharp(it.input)
      .rotate()
      .resize(1600, 1600, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 85, mozjpeg: true })
      .toFile(path.join(out, '블로그', `${it.no}.jpg`));
    await sharp(it.input)
      .rotate()
      .resize(1080, 1350, { fit: 'cover', position: 'attention' })
      .jpeg({ quality: 88, mozjpeg: true })
      .toFile(path.join(out, '인스타', `${it.no}.jpg`));
  }
  const sheets = await contactSheets(items, out);

  const log = await readLog();
  const cutoff = Date.now() - LIMITS.photoReuseDays * 86400000;
  const recent = new Map();
  for (const r of log) if (Date.parse(r.date) >= cutoff) recent.set(r.hash, r);

  const lines = [
    '# 사진 목록',
    '',
    `원본 ${files.length}장 → 정리 ${items.length}장. 번호는 촬영 시각 순서입니다.`,
    `밀착(모아보기): ${sheets.map((s) => `발행용/${s}`).join(', ')}`,
    '',
    '| 번호 | 원본 파일 | 촬영 시각 | 방향 | 원본 크기 | 최근 30일 사용 |',
    '| --- | --- | --- | --- | --- | --- |',
    ...items.map((it) => {
      const used = recent.get(it.hash);
      const dir = it.w >= it.h ? '가로' : '세로';
      const when = `${fmt(new Date(it.taken))}${it.takenFrom === '파일' ? ' (파일 시각)' : ''}`;
      return `| ${it.no} | ${path.basename(it.file)} | ${when} | ${dir} | ${it.w}×${it.h} | ${used ? `사용함 ${used.date} 「${used.title}」` : '-'} |`;
    }),
    '',
  ];
  const gps = items.filter((it) => it.hadGps).length;
  if (gps) lines.push(`- 위치(GPS) 정보가 있던 사진 ${gps}장: 발행용 파일에서는 모두 지웠습니다.`);
  const heic = items.filter((it) => it.converted).length;
  if (heic) lines.push(`- HEIC(아이폰) ${heic}장은 JPEG로 바꿨습니다. HEIC는 촬영 시각 대신 파일 시각을 썼습니다.`);
  if (failed.length) lines.push(`- 읽지 못한 파일 ${failed.length}개: ${failed.join(', ')}`);
  lines.push('- 원본 파일은 건드리지 않았습니다.', '');
  await writeFile(path.join(dir, '사진목록.md'), lines.join('\n'));

  const reused = items.filter((it) => recent.has(it.hash)).length;
  console.log(
    [
      `사진 ${items.length}장 정리 완료 → ${path.relative(ROOT, out)}`,
      `  블로그용 ${items.length}장 · 인스타용(4:5) ${items.length}장 · 밀착 ${sheets.length}장`,
      gps ? `  위치 정보 삭제: ${gps}장` : null,
      reused ? `  주의: 최근 ${LIMITS.photoReuseDays}일 안에 쓴 사진 ${reused}장 (사진목록.md 참고)` : null,
      failed.length ? `  읽지 못한 파일: ${failed.length}개 (사진목록.md 참고)` : null,
    ]
      .filter(Boolean)
      .join('\n'),
  );
  return items;
}

async function writeLog(dir, title, use) {
  const blogDir = path.join(dir, '발행용', '블로그');
  const site = path.basename(dir);
  // 번호 → 원본 해시를 다시 계산하려면 사진목록.md의 원본 파일명을 씁니다.
  const listing = await readFile(path.join(dir, '사진목록.md'), 'utf8').catch(() => '');
  const byNo = new Map();
  for (const m of listing.matchAll(/^\| (\d{2}) \| ([^|]+) \|/gm)) byNo.set(m[1], m[2].trim());
  const today = new Date().toISOString().slice(0, 10);
  const rows = [];
  for (const no of use) {
    const src = byNo.get(no);
    if (!src) {
      console.error(`사진 ${no}번을 사진목록.md에서 찾지 못했습니다. 먼저 npm run photos -- ${path.relative(ROOT, dir)} 를 실행하세요.`);
      process.exit(1);
    }
    await stat(path.join(blogDir, `${no}.jpg`));
    const hash = sha1(await readFile(path.join(dir, '원본', src)));
    rows.push([today, hash, site, no, `"${title.replace(/"/g, "'")}"`].join(','));
  }
  await mkdir(path.dirname(LOG), { recursive: true });
  const exists = await stat(LOG).then(() => true, () => false);
  if (!exists) await writeFile(LOG, 'date,hash,site,no,title\n');
  await appendFile(LOG, rows.join('\n') + '\n');
  console.log(`사진 기록 ${rows.length}건 추가 → data/사진기록.csv`);
}

const args = parseArgs(process.argv.slice(2));
if (!args.dir) {
  console.error('현장 폴더를 적어 주세요. 예: npm run photos -- 현장/2026-12-15-티앤플로우');
  process.exit(1);
}
const dir = path.resolve(process.cwd(), args.dir);
if (args.log) {
  if (!args.use.length) {
    console.error('--use 01,03 처럼 쓴 사진 번호를 함께 적어 주세요.');
    process.exit(1);
  }
  await writeLog(dir, args.log, args.use);
} else {
  await processSite(dir);
}
