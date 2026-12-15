// 그린노아 글 규칙 — 점검 스크립트(check.mjs)가 읽는 단일 기준입니다.
// 기준 원문은 Notion「GREENNOAH 문체 레퍼런스 & 학습 로그」의 'B. 성민스타일 원칙'입니다.
// 원칙이 바뀌면 Notion과 이 파일, brand/style.md를 함께 고쳐 주세요.

/** 공개 글에 쓰지 않는 말. 고객이 실제로 한 말을 따옴표로 옮긴 경우는 예외입니다. */
export const BANNED_WORDS = [
  '정말',
  '너무',
  '최고의',
  '완벽한',
  '감동적인',
  '믿을 수 있는',
  '만족을 드립니다',
];

/** 채널별 한도 */
export const LIMITS = {
  exclamationPerChannel: 1, // 느낌표 0~1개
  emojiPerChannel: 1, // 이모지 최대 1개
  instaCards: 8, // 인스타 카드 8장
  instaHashtagsMax: 5, // 인스타 해시태그 5개 이하
  threadsHashtagsMax: 0, // 스레드 해시태그 0개
  threadsPostMaxChars: 500, // 스레드 글 하나당 500자 이내
  threadsReplies: 3, // 스레드 메인 1 + 답글 3
  blogMinChars: 1500, // 공백 제외, 참고용(경고만)
  photoReuseDays: 30, // 같은 사진을 30일 안에 다시 쓰지 않기
};

/** 서명 문구: 채널마다 이 문구가 들어가야 합니다. */
export const SIGNATURES = {
  blog: 'With nature, we find a way.',
  insta: 'Nature Finds a way, as always.',
};

/** "OO는 단순한 OO가 아닙니다", "~하는 일이 아닙니다" 같은 정의 뒤집기 오프닝 */
export const FLIP_PATTERNS = [/단순한\s?[^.\n]{0,20}(이|가)?\s?아닙니다/, /(는|은)\s?[^.\n]{1,20}일이\s?아닙니다/];

/** 숫자형 제목(예: "체크할 5가지", "TOP 3") */
export const NUMBERED_TITLE = /\d+\s?(가지|단계|선)|TOP\s?\d+/i;

// 이모지: 그림 문자 + 국기 등. 한글·한자·기호(·, —, →)는 포함하지 않습니다.
export const EMOJI = /\p{Extended_Pictographic}/gu;
