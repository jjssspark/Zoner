// 판정 정확도 측정용. 정해 준 자세를 취하게 하고, 실제 판정 코드가 내린 답과 비교한다.
// output/design/04_정확도측정표.xlsx의 기록 시트와 같은 칸으로 내보낸다.
import { FOCUSED_REASONS, REASON } from './focusTracker';

// 판정은 5초에 한 번이라 30초면 6번이다. 측정표의 "자세 하나에 판정 6번"과 맞춘다.
export const TICKS_PER_POSE = 6;
// 안내 음성을 듣고 자세를 잡을 시간. 이 동안의 판정은 기록하지 않는다.
// 5초로 해 보니 음성이 끝나기 전에 측정이 시작됐다.
export const PREPARE_SECONDS = 8;

export const ACCURACY_POSES = [
  { reason: REASON.FOCUSED, instruction: '화면을 보면서 평소처럼 앉아 있으세요.' },
  { reason: REASON.LOOKING_DOWN, instruction: '책상 위 책이나 노트를 내려다보세요.' },
  { reason: REASON.HEAD_TURNED, instruction: '고개를 옆으로 크게 돌리세요.' },
  { reason: REASON.LOOKING_UP, instruction: '고개를 들어 천장 쪽을 보세요.' },
  { reason: REASON.EYES_CLOSED, instruction: '삐 소리가 나면 눈을 감고, 다시 삐 소리가 날 때까지 감고 있으세요.' },
  { reason: REASON.ABSENT, instruction: '자리에서 일어나 카메라 밖으로 나가세요. 다시 삐 소리가 나면 돌아오세요.' },
];

export const ACCURACY_CONDITIONS = ['밝은 방', '어두운 방', '안경 착용'];

const REASONS = ACCURACY_POSES.map((pose) => pose.reason);
const isFocusedReason = (reason) => FOCUSED_REASONS.includes(reason);
const ratio = (part, whole) => (whole === 0 ? null : part / whole);

/**
 * @param {Array<{ expected: string, actual: string }>} rows
 */
export function summarizeAccuracy(rows) {
  const matrix = Object.fromEntries(
    REASONS.map((expected) => [expected, Object.fromEntries(REASONS.map((r) => [r, 0]))])
  );
  rows.forEach(({ expected, actual }) => {
    if (matrix[expected] && actual in matrix[expected]) matrix[expected][actual] += 1;
  });

  const exact = rows.filter((row) => row.expected === row.actual).length;
  const sameSide = rows.filter(
    (row) => isFocusedReason(row.expected) === isFocusedReason(row.actual)
  ).length;
  const studying = rows.filter((row) => isFocusedReason(row.expected));
  const notStudying = rows.filter((row) => !isFocusedReason(row.expected));

  return {
    total: rows.length,
    matrix,
    exactAccuracy: ratio(exact, rows.length),
    focusAccuracy: ratio(sameSide, rows.length),
    // 공부 중인데 비집중으로 본 비율. 사용자를 잘못 혼내는 쪽이라 가장 낮아야 한다.
    falseAlarmRate: ratio(studying.filter((row) => !isFocusedReason(row.actual)).length, studying.length),
    missRate: ratio(notStudying.filter((row) => isFocusedReason(row.actual)).length, notStudying.length),
  };
}

const csvCell = (value) => {
  // 숫자는 그대로 둔다. 음수 각도에 '를 붙이면 엑셀에서 계산을 못 한다.
  if (typeof value === 'number') return String(value);
  const text = String(value ?? '');
  // 엑셀이 =, +, -, @로 시작하는 칸을 수식으로 실행하지 않게 막는다.
  const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

const metricCells = (metrics) => {
  if (!metrics) return ['', '', '', '', '', ''];
  return [
    metrics.hasFace ? 'O' : 'X',
    metrics.yaw, metrics.pitch, metrics.eyeBlink, metrics.eyeLookDown, metrics.eyeLookUp,
  ];
};

/**
 * 측정표 기록 시트의 칸 순서: 번호, 사람, 조건, 실제 자세, 앱 판정, 맞음, 메모
 * 그 뒤에 판정에 쓰인 원래 값을 붙인다. 틀린 판정의 원인을 보려는 것이다.
 */
export function buildAccuracyCsv(rows, labels) {
  const header = [
    '번호', '사람', '조건', '실제 자세', '앱 판정', '맞음', '메모',
    '얼굴', '좌우 각도', '위아래 각도', '눈 감김 값', '아래 시선 값', '위 시선 값',
  ];
  const lines = rows.map((row, index) =>
    [
      index + 1,
      row.person,
      row.condition,
      labels[row.expected] ?? row.expected,
      labels[row.actual] ?? row.actual,
      row.expected === row.actual ? 'O' : 'X',
      `${row.tick}번째 판정`,
      ...metricCells(row.metrics),
    ].map(csvCell)
  );
  // 앞의 BOM이 없으면 엑셀이 한글을 깨뜨린다.
  return `﻿${[header, ...lines].map((line) => line.join(',')).join('\r\n')}\r\n`;
}
