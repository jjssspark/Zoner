import { ACCURACY_POSES, TICKS_PER_POSE, buildAccuracyCsv, summarizeAccuracy } from './accuracyCheck';
import { REASON, THRESHOLDS } from './focusTracker';

const row = (expected, actual) => ({ person: 'A', condition: '밝은 방', expected, actual, tick: 1 });

test('판정 6가지를 자세 하나씩 잰다', () => {
  expect(ACCURACY_POSES.map((pose) => pose.reason).sort()).toEqual(Object.values(REASON).sort());
});

test('자세 하나는 측정표와 같이 30초, 판정 6번이다', () => {
  expect((TICKS_PER_POSE * THRESHOLDS.intervalMs) / 1000).toBe(30);
});

test('아무것도 안 쟀으면 비율은 null이다', () => {
  const result = summarizeAccuracy([]);
  expect(result.total).toBe(0);
  expect(result.exactAccuracy).toBeNull();
  expect(result.falseAlarmRate).toBeNull();
});

test('정확도, 잘못 혼낸 비율, 놓친 비율을 나눠서 센다', () => {
  const result = summarizeAccuracy([
    row(REASON.FOCUSED, REASON.FOCUSED),
    row(REASON.FOCUSED, REASON.HEAD_TURNED), // 공부 중인데 혼냄
    row(REASON.LOOKING_DOWN, REASON.FOCUSED), // 이름은 틀렸지만 둘 다 집중
    row(REASON.HEAD_TURNED, REASON.HEAD_TURNED),
    row(REASON.ABSENT, REASON.LOOKING_UP), // 이름은 틀렸지만 둘 다 비집중
    row(REASON.EYES_CLOSED, REASON.FOCUSED), // 딴짓인데 놓침
  ]);
  expect(result.total).toBe(6);
  expect(result.exactAccuracy).toBeCloseTo(2 / 6);
  expect(result.focusAccuracy).toBeCloseTo(4 / 6);
  expect(result.falseAlarmRate).toBeCloseTo(1 / 3);
  expect(result.missRate).toBeCloseTo(1 / 3);
  expect(result.matrix.focused.head_turned).toBe(1);
  expect(result.matrix.absent.looking_up).toBe(1);
});

test('측정표에 붙일 수 있게 칸 순서대로 내보낸다', () => {
  const labels = { focused: '집중', head_turned: '고개 돌림' };
  const csv = buildAccuracyCsv(
    [row(REASON.FOCUSED, REASON.FOCUSED), { ...row(REASON.FOCUSED, REASON.HEAD_TURNED), tick: 2 }],
    labels
  );
  expect(csv.startsWith('\uFEFF번호,사람,조건,실제 자세,앱 판정,맞음,메모,얼굴,좌우 각도,위아래 각도,눈 감김 값,아래 시선 값,위 시선 값\r\n')).toBe(true);
  expect(csv).toContain('1,A,밝은 방,집중,집중,O,1번째 판정,,,,,,\r\n');
  expect(csv).toContain('2,A,밝은 방,집중,고개 돌림,X,2번째 판정,,,,,,\r\n');
});

test('이름 칸에 쉼표나 수식이 들어가도 칸이 밀리거나 실행되지 않는다', () => {
  const csv = buildAccuracyCsv(
    [{ ...row(REASON.FOCUSED, REASON.FOCUSED), person: '=1+1, "B"' }],
    {}
  );
  expect(csv).toContain(`1,"'=1+1, ""B""",`);
});

test('판정에 쓰인 원래 값을 뒤쪽 칸에 붙인다', () => {
  const metrics = { hasFace: true, yaw: -3.2, pitch: 25.1, eyeBlink: 0.12, eyeLookDown: 0.05, eyeLookUp: 0.6 };
  const csv = buildAccuracyCsv([{ ...row(REASON.LOOKING_UP, REASON.LOOKING_UP), metrics }], {});
  expect(csv).toContain(",1번째 판정,O,-3.2,25.1,0.12,0.05,0.6\r\n");
});
