#!/usr/bin/env node
// 초안 점검
// 사용법: npm run check -- 현장/2026-12-15-티앤플로우      (폴더 안의 초안.md)
//        npm run check -- 아무경로/초안.md
// 오류가 하나라도 있으면 종료 코드 1을 돌려줍니다(AI가 고친 뒤 다시 돌립니다).
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BANNED_WORDS, LIMITS, SIGNATURES, FLIP_PATTERNS, NUMBERED_TITLE, EMOJI } from './lib/rules.mjs';

/** "# 제목" 단위로 나누고, 그 안을 "## 소제목" 단위로 다시 나눕니다. */
export function parseDraft(md) {
  const sections = {};
  let h1 = null;
  let h2 = null;
  for (const line of md.split(/\r?\n/)) {
    const m1 = line.match(/^#\s+(.+?)\s*$/);
    const m2 = line.match(/^##\s+(.+?)\s*$/);
    if (m1) {
      h1 = m1[1];
      h2 = null;
      sections[h1] = { body: [], subs: {} };
      continue;
    }
    if (!h1) continue;
    if (m2) {
      h2 = m2[1];
      sections[h1].subs[h2] = [];
      sections[h1].body.push(line);
      continue;
    }
    sections[h1].body.push(line);
    if (h2) sections[h1].subs[h2].push(line);
  }
  const join = (arr) => (arr || []).join('\n').trim();
  const out = {};
  for (const [k, v] of Object.entries(sections)) {
    out[k] = { text: join(v.body), subs: Object.fromEntries(Object.entries(v.subs).map(([s, l]) => [s, join(l)])) };
  }
  return out;
}

/** 고객이 실제로 한 말(따옴표 안)은 금지어 점검에서 뺍니다. */
const stripQuotes = (s) => s.replace(/"[^"\n]*"|“[^”\n]*”|‘[^’\n]*’|「[^」\n]*」|『[^』\n]*』/g, '');
const stripSlots = (s) => s.replace(/\[사진[^\]]*\]/g, '');
const countChars = (s) => s.replace(/\s/g, '').length;

function scanVoice(label, text, add) {
  const plain = stripQuotes(stripSlots(text));
  for (const w of BANNED_WORDS) {
    const n = plain.split(w).length - 1;
    if (n) add('오류', `${label}: 금지어 「${w}」 ${n}번 (고객의 실제 말은 따옴표로 감싸면 제외됩니다)`);
  }
  const bang = (plain.match(/[!！]/g) || []).length;
  if (bang > LIMITS.exclamationPerChannel) add('오류', `${label}: 느낌표 ${bang}개 (최대 ${LIMITS.exclamationPerChannel}개)`);
  const emoji = (text.match(EMOJI) || []).length;
  if (emoji > LIMITS.emojiPerChannel) add('오류', `${label}: 이모지 ${emoji}개 (최대 ${LIMITS.emojiPerChannel}개)`);
}

const hashtags = (s) => (s.match(/(^|\s)#[^\s#]+/gm) || []).map((t) => t.trim());

export async function checkDraft(md, { photoDir = null, memo = null } = {}) {
  const issues = [];
  const add = (level, msg) => issues.push({ level, msg });
  const d = parseDraft(md);

  for (const need of ['발행 메모', '블로그', '인스타그램', '스레드']) {
    if (!d[need]) add('오류', `「# ${need}」 부분이 없습니다`);
  }

  const blogPhotos = new Set();
  const instaPhotos = new Set();
  if (photoDir) {
    for (const [sub, set] of [['블로그', blogPhotos], ['인스타', instaPhotos]]) {
      try {
        for (const f of await readdir(path.join(photoDir, sub))) set.add(f.replace(/\.jpg$/, ''));
      } catch {
        /* 사진 정리 전 */
      }
    }
  }

  // ── 블로그
  if (d['블로그']) {
    const text = d['블로그'].text;
    const title = (text.match(/^제목:\s*(.+)$/m) || [])[1];
    if (!title) add('오류', '블로그: 「제목: …」 줄이 없습니다');
    else if (NUMBERED_TITLE.test(title)) add('경고', `블로그: 숫자형 제목입니다 「${title}」`);

    const body = text.replace(/^제목:.*$/m, '');
    scanVoice('블로그', body, add);

    const placeholders = [...stripSlots(body).matchAll(/\[([^\]\n]+)\](?!\()/g)].map((m) => m[1]);
    if (placeholders.length) add('오류', `블로그: 본문에 글자 자리표시 ${placeholders.length}개 — ${placeholders.slice(0, 3).map((p) => `[${p}]`).join(', ')} (모르는 내용은 발행 메모의 '대표 확인'으로 옮기세요)`);

    const flips = FLIP_PATTERNS.reduce((n, re) => n + (body.match(new RegExp(re, 'g')) || []).length, 0);
    if (flips > 1) add('오류', `블로그: 정의 뒤집기 문장 ${flips}번 (글 1편에 1번, 첫 문단에서만)`);
    else if (flips === 1) {
      const firstPara = body.trim().split(/\n\s*\n/)[0];
      if (!FLIP_PATTERNS.some((re) => re.test(firstPara))) add('오류', '블로그: 정의 뒤집기 문장은 첫 문단에서만 씁니다');
      else add('경고', '블로그: 정의 뒤집기 오프닝 사용 — 대표 확인 전 패턴입니다');
    }

    if (!body.includes(SIGNATURES.blog)) add('오류', `블로그: 서명 문구 「${SIGNATURES.blog}」가 없습니다`);

    const slots = [...body.matchAll(/\[사진\s*(\d{2})?[^\]]*\]/g)];
    if (!slots.length) add('경고', '블로그: 사진 자리가 없습니다');
    if (photoDir && blogPhotos.size) {
      for (const s of slots) if (s[1] && !blogPhotos.has(s[1])) add('오류', `블로그: [사진 ${s[1]}] 파일이 발행용/블로그/에 없습니다`);
      const used = new Set(slots.map((s) => s[1]).filter(Boolean));
      if (used.size < Math.min(3, blogPhotos.size)) add('경고', `블로그: 현장 사진을 ${used.size}장만 썼습니다 (정리된 사진 ${blogPhotos.size}장)`);
      const noAlt = slots.filter((s) => !/ALT\s*:/.test(s[0])).length;
      if (noAlt) add('경고', `블로그: ALT가 없는 사진 자리 ${noAlt}개`);
    }

    const chars = countChars(stripSlots(body));
    if (chars < LIMITS.blogMinChars) add('경고', `블로그: 본문 ${chars}자(공백 제외) — ${LIMITS.blogMinChars}자 미만`);
    add('정보', `블로그: 본문 ${chars}자(공백 제외), 사진 자리 ${slots.length}개`);
  }

  // ── 인스타그램
  if (d['인스타그램']) {
    const { subs, text } = d['인스타그램'];
    const cards = (subs['카드'] || '').split('\n').filter((l) => /^\s*\d+\.\s/.test(l));
    if (cards.length !== LIMITS.instaCards) add('오류', `인스타: 카드 ${cards.length}장 (${LIMITS.instaCards}장이어야 합니다)`);
    if (!subs['캡션']) add('오류', '인스타: 「## 캡션」이 없습니다');
    const caption = subs['캡션'] || '';
    scanVoice('인스타', `${subs['카드'] || ''}\n${caption}`, add);
    const tags = hashtags(text.replace(/^#+\s.*$/gm, ''));
    if (tags.length > LIMITS.instaHashtagsMax) add('오류', `인스타: 해시태그 ${tags.length}개 (최대 ${LIMITS.instaHashtagsMax}개)`);
    if (!text.includes(SIGNATURES.insta)) add('오류', `인스타: 서명 문구 「${SIGNATURES.insta}」가 없습니다`);
    if (photoDir && instaPhotos.size) {
      for (const c of cards) {
        for (const m of c.matchAll(/사진\s*(\d{2})/g)) if (!instaPhotos.has(m[1])) add('오류', `인스타: 카드의 사진 ${m[1]}번 파일이 발행용/인스타/에 없습니다`);
      }
    }
    if (caption.length > 2200) add('오류', `인스타: 캡션 ${caption.length}자 (인스타 한도 2,200자)`);
  }

  // ── 스레드
  if (d['스레드']) {
    const { subs } = d['스레드'];
    const posts = Object.entries(subs);
    const main = posts.filter(([k]) => k.startsWith('메인'));
    const replies = posts.filter(([k]) => k.startsWith('답글'));
    if (main.length !== 1) add('오류', `스레드: 메인 글이 ${main.length}개 (1개여야 합니다)`);
    if (replies.length !== LIMITS.threadsReplies) add('오류', `스레드: 답글 ${replies.length}개 (${LIMITS.threadsReplies}개여야 합니다)`);
    for (const [k, v] of posts) {
      if (v.length > LIMITS.threadsPostMaxChars) add('오류', `스레드 ${k}: ${v.length}자 (최대 ${LIMITS.threadsPostMaxChars}자)`);
      if (hashtags(v).length > LIMITS.threadsHashtagsMax) add('오류', `스레드 ${k}: 해시태그를 쓰지 않습니다`);
    }
    scanVoice('스레드', posts.map(([, v]) => v).join('\n'), add);
  }

  // ── 발행 메모
  if (d['발행 메모'] && !/대표 확인/.test(d['발행 메모'].text)) add('경고', '발행 메모: 「대표 확인」 항목이 없습니다(없으면 "대표 확인: 없음"이라고 적으세요)');

  // ── 현장 메모 충실도
  if (memo !== null) {
    // 마지막 ':' 뒤에 값이 있어야 채운 칸입니다. ("지역 (예: 부산 해운대):"처럼 칸 이름 속 예시는 빼고 셉니다)
    const filled = memo.split('\n').filter((l) => /^\s*-\s/.test(l) && l.includes(':') && l.split(':').pop().trim()).length;
    if (filled < 5) add('경고', `현장 메모: 채운 칸 ${filled}개 — 현장 고유의 사실이 적어 다른 업체 글과 구별되기 어렵습니다`);
  }

  return issues;
}

async function main() {
  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const arg = process.argv[2];
  if (!arg) {
    console.error('점검할 현장 폴더나 초안.md 경로를 적어 주세요. 예: npm run check -- 현장/2026-12-15-티앤플로우');
    process.exit(2);
  }
  const target = path.resolve(process.cwd(), arg);
  const isDir = await stat(target).then((s) => s.isDirectory(), () => false);
  const draftPath = isDir ? path.join(target, '초안.md') : target;
  const siteDir = path.dirname(draftPath);
  const md = await readFile(draftPath, 'utf8').catch(() => {
    console.error(`초안이 없습니다: ${path.relative(ROOT, draftPath)}\n클로드 코드에서 /greennoah-draft ${path.relative(ROOT, siteDir)} 로 먼저 초안을 만드세요.`);
    process.exit(2);
  });
  const memo = await readFile(path.join(siteDir, '메모.md'), 'utf8').catch(() => null);
  const photoDir = path.join(siteDir, '발행용');
  const issues = await checkDraft(md, { photoDir, memo });

  const order = { 오류: 0, 경고: 1, 정보: 2 };
  const mark = { 오류: '✗', 경고: '!', 정보: '·' };
  issues.sort((a, b) => order[a.level] - order[b.level]);
  console.log(`점검: ${path.relative(ROOT, draftPath)}`);
  for (const i of issues) console.log(`  ${mark[i.level]} [${i.level}] ${i.msg}`);
  const errors = issues.filter((i) => i.level === '오류').length;
  const warns = issues.filter((i) => i.level === '경고').length;
  console.log(errors ? `\n오류 ${errors}개, 경고 ${warns}개 — 오류를 고친 뒤 다시 점검하세요.` : `\n통과 (경고 ${warns}개는 발행 메모에 남기세요).`);
  process.exit(errors ? 1 : 0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
