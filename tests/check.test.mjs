import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkDraft, parseDraft } from '../scripts/check.mjs';

// 테스트용 가상 초안입니다. 실제 현장이 아닙니다.
const para = '지하 1층 바닥은 콘크리트로 막혀 있었습니다. 물이 모이는 자리를 먼저 찾았습니다. 화분을 놓기 전에 배수 경로를 그렸습니다.\n';
function validDraft(over = {}) {
  const blogBody =
    over.blogBody ??
    [
      '테스트 카페는 언덕 아래에 있습니다. 손님은 오래 머뭅니다.',
      '',
      '[사진 01 | 역할: 전경 | ALT: 테스트 카페 전경]',
      '',
      '## 물이 먼저였습니다',
      para.repeat(20),
      '[사진 02 | 역할: 바닥 | ALT: 바닥 배수]',
      '[사진 03 | 역할: 완성 | ALT: 완성된 식재]',
      '',
      '대표님이 "너무 좋네요"라고 하셨습니다.',
      '',
      '다음 방문 때 위 칸부터 보겠습니다.',
      '',
      '---',
      '**WE ARE GREEN NOAH**',
      'With nature, we find a way.',
    ].join('\n');
  const cards = over.cards ?? Array.from({ length: 8 }, (_, i) => `${i + 1}. 카드 ${i + 1} — 문구 — 사진 0${(i % 3) + 1}`).join('\n');
  const tags = over.tags ?? '#실내조경 #플랜테리어 #부산실내조경';
  const reply = over.reply ?? '물이 먼저였다. 배수 경로를 그린 뒤에 식물을 골랐다.';
  return `# 발행 메모
- 대표 확인: 없음

# 블로그
제목: ${over.title ?? '부산 카페 실내조경, 물길부터 그린 지하 1층'}
${blogBody}

# 인스타그램
## 카드
${cards}
## 캡션
물이 먼저였습니다.
자세한 내용은 네이버 블로그에 정리했습니다.
## 해시태그
${tags}
## 서명 블록
조경 디자인/ 시공. 그린노아
/ Nature Finds a way, as always.

# 스레드
## 메인
지하 1층은 콘크리트로 막혀 있었다.
## 답글 1
${reply}
## 답글 2
빛은 비스듬히 들어왔다.
## 답글 3
나머지는 블로그에 적었다.
`;
}

const errors = (issues) => issues.filter((i) => i.level === '오류').map((i) => i.msg);

test('형식에 맞는 초안은 오류가 없다 (따옴표 안 고객 말의 금지어는 제외)', async () => {
  const issues = await checkDraft(validDraft());
  assert.deepEqual(errors(issues), []);
});

test('섹션을 나눠 읽는다', () => {
  const d = parseDraft(validDraft());
  assert.ok(d['블로그'].text.startsWith('제목:'));
  assert.equal(Object.keys(d['스레드'].subs).length, 4);
});

test('금지어·느낌표·이모지를 잡는다', async () => {
  const body = validDraft().split('# 블로그')[1].split('# 인스타그램')[0].replace(/^제목:.*$/m, '');
  const bad = validDraft({ blogBody: body + '\n정말 최고의 정원입니다! 대단합니다! 🌿🌳' });
  const msgs = errors(await checkDraft(bad)).join('\n');
  assert.match(msgs, /금지어 「정말」/);
  assert.match(msgs, /금지어 「최고의」/);
  assert.match(msgs, /느낌표 2개/);
  assert.match(msgs, /이모지 2개/);
});

test('글자 자리표시는 오류, 사진 자리와 링크는 허용', async () => {
  const body = validDraft().split('# 블로그')[1].split('# 인스타그램')[0].replace(/^제목:.*$/m, '');
  const bad = validDraft({ blogBody: body + '\n[현장 에피소드]\n[링크](https://example.com)' });
  const msgs = errors(await checkDraft(bad));
  assert.equal(msgs.filter((m) => m.includes('자리표시')).length, 1);
  assert.match(msgs.join(), /\[현장 에피소드\]/);
});

test('인스타 카드 수, 해시태그 수, 스레드 길이·해시태그', async () => {
  const cards = Array.from({ length: 6 }, (_, i) => `${i + 1}. 카드`).join('\n');
  const tags = '#a #b #c #d #e #f';
  const reply = '가'.repeat(501) + ' #태그';
  const msgs = errors(await checkDraft(validDraft({ cards, tags, reply }))).join('\n');
  assert.match(msgs, /카드 6장/);
  assert.match(msgs, /해시태그 6개/);
  assert.match(msgs, /답글 1: 50\d자/);
  assert.match(msgs, /답글 1: 해시태그/);
});

test('정의 뒤집기 문장은 첫 문단 1번만 경고, 두 번이면 오류', async () => {
  const body = validDraft().split('# 블로그')[1].split('# 인스타그램')[0].replace(/^제목:.*$/m, '');
  const once = validDraft({ blogBody: '실내조경은 식물을 두는 일이 아닙니다.\n\n' + body });
  assert.ok((await checkDraft(once)).some((i) => i.level === '경고' && i.msg.includes('정의 뒤집기')));
  const twice = validDraft({ blogBody: '실내조경은 식물을 두는 일이 아닙니다.\n\n' + body + '\n정원은 꽃을 심는 일이 아닙니다.' });
  assert.match(errors(await checkDraft(twice)).join(), /정의 뒤집기 문장 2번/);
});

test('숫자형 제목은 경고', async () => {
  const issues = await checkDraft(validDraft({ title: '수직정원 체크할 5가지' }));
  assert.ok(issues.some((i) => i.level === '경고' && i.msg.includes('숫자형 제목')));
});

test('현장 메모: 칸 이름 속 예시는 채운 칸으로 세지 않는다', async () => {
  const empty = '- 지역 (예: 부산 해운대):\n- 고객:\n';
  const issues = await checkDraft(validDraft(), { memo: empty });
  assert.ok(issues.some((i) => i.msg.includes('채운 칸 0개')));
  const full = Array.from({ length: 6 }, (_, i) => `- 항목${i}: 값`).join('\n');
  assert.ok(!(await checkDraft(validDraft(), { memo: full })).some((i) => i.msg.includes('채운 칸')));
});

test('서명 문구가 빠지면 오류', async () => {
  const bad = validDraft().replace('With nature, we find a way.', '').replace('/ Nature Finds a way, as always.', '');
  const msgs = errors(await checkDraft(bad)).join('\n');
  assert.match(msgs, /블로그: 서명 문구/);
  assert.match(msgs, /인스타: 서명 문구/);
});
