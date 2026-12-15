#!/usr/bin/env node
// 새 현장 폴더 만들기
// 사용법: npm run new -- "티앤플로우"            → 현장/2026-12-15-티앤플로우/
//        npm run new -- "티앤플로우" 2026-12-10 → 날짜 지정
import { mkdir, copyFile, access, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function today() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const [name, date = today()] = process.argv.slice(2);
if (!name) {
  console.error('현장 이름을 적어 주세요. 예: npm run new -- "티앤플로우"');
  process.exit(1);
}
if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
  console.error(`날짜 형식은 YYYY-MM-DD 입니다: ${date}`);
  process.exit(1);
}

const safe = name.trim().replace(/[\\/:*?"<>|]/g, '').replace(/\s+/g, '-');
const dir = path.join(ROOT, '현장', `${date}-${safe}`);

try {
  await access(dir);
  console.error(`이미 있는 폴더입니다: ${path.relative(ROOT, dir)}`);
  process.exit(1);
} catch {
  /* 없으면 계속 */
}

await mkdir(path.join(dir, '원본'), { recursive: true });
await copyFile(path.join(ROOT, 'templates', '메모.md'), path.join(dir, '메모.md'));
await writeFile(path.join(dir, '원본', '여기에_사진을_넣으세요.txt'), 'JPG·PNG·HEIC(아이폰) 모두 됩니다. 이 파일은 지워도 됩니다.\n');

const rel = path.relative(ROOT, dir);
console.log(`현장 폴더를 만들었습니다: ${rel}

다음 순서:
  1) ${rel}/원본/ 에 사진을 넣습니다.
  2) ${rel}/메모.md 를 채웁니다. 모르는 칸은 비워 두세요.
  3) 클로드 코드에서: /greennoah-draft ${rel}`);
