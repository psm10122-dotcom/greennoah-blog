import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import exifReader from 'exif-reader';

const run = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(ROOT, 'scripts', 'photos.mjs');

async function makePhoto(file, { w, h, color, taken, gps = false, orientation }) {
  const exif = { IFD0: { Make: 'TestCam' }, IFD2: { DateTimeOriginal: taken } };
  if (gps) exif.IFD3 = { GPSLatitudeRef: 'N', GPSLatitude: '35/1 10/1 0/1' };
  let img = sharp({ create: { width: w, height: h, channels: 3, background: color } }).withExif(exif);
  if (orientation) img = img.withMetadata({ orientation });
  await img.jpeg().toFile(file);
}

test('사진 정리: 촬영 순 번호, 회전·크기, GPS 삭제, 밀착, 목록', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'gn-site-'));
  try {
    const src = path.join(dir, '원본');
    await mkdir(src);
    // 파일 이름 순서와 촬영 순서를 일부러 다르게 둡니다.
    await makePhoto(path.join(src, 'a.jpg'), { w: 4000, h: 3000, color: '#3a6b35', taken: '2026:12:10 15:00:00', gps: true });
    await makePhoto(path.join(src, 'b.jpg'), { w: 3000, h: 4000, color: '#c8b38a', taken: '2026:12:10 09:00:00' });
    // 저장은 가로(4000x3000)지만 orientation 6 → 실제로는 세로 사진
    await makePhoto(path.join(src, 'c.jpg'), { w: 4000, h: 3000, color: '#7a7a7a', taken: '2026:12:10 12:00:00', orientation: 6 });
    await writeFile(path.join(src, '메모.txt'), '사진 아님');

    const { stdout } = await run(process.execPath, [SCRIPT, dir], { cwd: ROOT });
    assert.match(stdout, /사진 3장 정리 완료/);
    assert.match(stdout, /위치 정보 삭제: 1장/);

    const out = path.join(dir, '발행용');
    assert.deepEqual((await readdir(path.join(out, '블로그'))).sort(), ['01.jpg', '02.jpg', '03.jpg']);

    // 01 = b.jpg(09시, 세로), 02 = c.jpg(12시, 회전 후 세로), 03 = a.jpg(15시, 가로)
    const m1 = await sharp(path.join(out, '블로그', '01.jpg')).metadata();
    assert.equal(m1.width, 1200);
    assert.equal(m1.height, 1600);
    const m2 = await sharp(path.join(out, '블로그', '02.jpg')).metadata();
    assert.ok(m2.height > m2.width, '회전 보정 후 세로여야 합니다');
    const m3 = await sharp(path.join(out, '블로그', '03.jpg')).metadata();
    assert.equal(m3.width, 1600);
    assert.equal(m3.exif, undefined, '발행용 파일에는 EXIF가 남지 않아야 합니다');

    const insta = await sharp(path.join(out, '인스타', '03.jpg')).metadata();
    assert.equal(insta.width, 1080);
    assert.equal(insta.height, 1350);

    const sheet = await sharp(path.join(out, '밀착-1.jpg')).metadata();
    assert.ok(sheet.width > 1000);

    const list = await readFile(path.join(dir, '사진목록.md'), 'utf8');
    assert.match(list, /\| 01 \| b\.jpg \| 2026-12-10 09:00 \| 세로/);
    assert.match(list, /\| 02 \| c\.jpg \| 2026-12-10 12:00 \| 세로/);
    assert.match(list, /\| 03 \| a\.jpg \| 2026-12-10 15:00 \| 가로/);

    // 원본 GPS가 실제로 있었는지(테스트 데이터 자체 확인)
    const orig = await sharp(path.join(src, 'a.jpg')).metadata();
    assert.ok(exifReader(orig.exif).GPSInfo);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
