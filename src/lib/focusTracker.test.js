import fs from 'fs';
import path from 'path';
import {
  MEDIAPIPE_VERSION,
  loadFaceLandmarker,
  computeYawPitchDegrees,
  computeTickFocused,
  isEyesClosed,
  computeFocusBreakdown,
  aggregateSession,
  computeRollingFocus,
  createFocusTracker,
  readTickMetrics,
  ROLLING_WINDOW_MS,
  REASON,
} from './focusTracker';

const mockForVisionTasks = jest.fn();
const mockCreateFromOptions = jest.fn();
jest.mock(
  '@mediapipe/tasks-vision',
  () => ({
    FilesetResolver: { forVisionTasks: (...args) => mockForVisionTasks(...args) },
    FaceLandmarker: { createFromOptions: (...args) => mockCreateFromOptions(...args) },
  }),
  { virtual: true }
);

const identityMatrix = {
  data: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
};

const landmarks = [[{ x: 0.5, y: 0.5, z: 0 }]];

// X축 회전 행렬 (row-major). angle 부호가 pitch 부호를 결정한다.
const pitchMatrix = (angleRad) => ({
  data: [
    1, 0, 0, 0,
    0, Math.cos(angleRad), -Math.sin(angleRad), 0,
    0, Math.sin(angleRad), Math.cos(angleRad), 0,
    0, 0, 0, 1,
  ],
});

const yawMatrix = (angleRad) => ({
  data: [
    Math.cos(angleRad), 0, Math.sin(angleRad), 0,
    0, 1, 0, 0,
    -Math.sin(angleRad), 0, Math.cos(angleRad), 0,
    0, 0, 0, 1,
  ],
});

const blendshapes = (entries) => [
  {
    categories: Object.entries(entries).map(([categoryName, score]) => ({
      categoryName,
      score,
    })),
  },
];

describe('computeYawPitchDegrees', () => {
  test('identity matrix returns zero yaw and pitch', () => {
    const { yaw, pitch } = computeYawPitchDegrees(identityMatrix.data);
    expect(yaw).toBeCloseTo(0);
    expect(pitch).toBeCloseTo(0);
  });
});

describe('isEyesClosed', () => {
  test('returns true when both eye blink scores exceed the threshold', () => {
    const result = {
      faceLandmarks: landmarks,
      facialTransformationMatrixes: [identityMatrix],
      faceBlendshapes: blendshapes({ eyeBlinkLeft: 0.9, eyeBlinkRight: 0.85 }),
    };
    expect(isEyesClosed(result)).toBe(true);
  });

  test('returns false when only one eye is closed', () => {
    const result = {
      faceLandmarks: landmarks,
      facialTransformationMatrixes: [identityMatrix],
      faceBlendshapes: blendshapes({ eyeBlinkLeft: 0.9, eyeBlinkRight: 0.1 }),
    };
    expect(isEyesClosed(result)).toBe(false);
  });

  test('returns false when blendshapes are unavailable', () => {
    const result = {
      faceLandmarks: landmarks,
      facialTransformationMatrixes: [identityMatrix],
      faceBlendshapes: [],
    };
    expect(isEyesClosed(result)).toBe(false);
  });
});

describe('computeTickFocused', () => {
  test('reports absent when no face is detected', () => {
    const result = { faceLandmarks: [], facialTransformationMatrixes: [] };
    expect(computeTickFocused(result, false)).toEqual({
      focused: false,
      reason: REASON.ABSENT,
    });
  });

  test('reports focused when facing the camera straight on', () => {
    const result = {
      faceLandmarks: landmarks,
      facialTransformationMatrixes: [identityMatrix],
    };
    expect(computeTickFocused(result, false)).toEqual({
      focused: true,
      reason: REASON.FOCUSED,
    });
  });

  test('reports head_turned when yaw exceeds the threshold', () => {
    const result = {
      faceLandmarks: landmarks,
      facialTransformationMatrixes: [yawMatrix(Math.PI / 4)],
    };
    expect(computeTickFocused(result, false)).toEqual({
      focused: false,
      reason: REASON.HEAD_TURNED,
    });
  });

  test('reports looking_down (still focused) when pitch tilts down past the threshold', () => {
    // pitch = -asin(m21) 이므로 +45deg 회전은 pitch를 음수로 만든다 = 아래
    const result = {
      faceLandmarks: landmarks,
      facialTransformationMatrixes: [pitchMatrix(Math.PI / 4)],
    };
    expect(computeTickFocused(result, false)).toEqual({
      focused: true,
      reason: REASON.LOOKING_DOWN,
    });
  });

  test('reports looking_up when pitch tilts up past the threshold', () => {
    const result = {
      faceLandmarks: landmarks,
      facialTransformationMatrixes: [pitchMatrix(-Math.PI / 4)],
    };
    expect(computeTickFocused(result, false)).toEqual({
      focused: false,
      reason: REASON.LOOKING_UP,
    });
  });

  test('reports looking_down when gaze is down even though the head is level', () => {
    const result = {
      faceLandmarks: landmarks,
      facialTransformationMatrixes: [identityMatrix],
      faceBlendshapes: blendshapes({
        eyeLookDownLeft: 0.7,
        eyeLookDownRight: 0.6,
      }),
    };
    expect(computeTickFocused(result, false)).toEqual({
      focused: true,
      reason: REASON.LOOKING_DOWN,
    });
  });

  test('does not report eyes_closed on a single closed sample (blink)', () => {
    const result = {
      faceLandmarks: landmarks,
      facialTransformationMatrixes: [identityMatrix],
      faceBlendshapes: blendshapes({ eyeBlinkLeft: 0.9, eyeBlinkRight: 0.9 }),
    };
    expect(computeTickFocused(result, false).reason).not.toBe(
      REASON.EYES_CLOSED
    );
  });

  test('reports eyes_closed when the previous tick was also closed', () => {
    const result = {
      faceLandmarks: landmarks,
      facialTransformationMatrixes: [identityMatrix],
      faceBlendshapes: blendshapes({ eyeBlinkLeft: 0.9, eyeBlinkRight: 0.9 }),
    };
    expect(computeTickFocused(result, true)).toEqual({
      focused: false,
      reason: REASON.EYES_CLOSED,
    });
  });

  test('prioritises eyes_closed over head_turned', () => {
    const result = {
      faceLandmarks: landmarks,
      facialTransformationMatrixes: [yawMatrix(Math.PI / 4)],
      faceBlendshapes: blendshapes({ eyeBlinkLeft: 0.9, eyeBlinkRight: 0.9 }),
    };
    expect(computeTickFocused(result, true).reason).toBe(REASON.EYES_CLOSED);
  });

  test('falls back to head direction only when blendshapes are missing', () => {
    const result = {
      faceLandmarks: landmarks,
      facialTransformationMatrixes: [identityMatrix],
      faceBlendshapes: [],
    };
    expect(computeTickFocused(result, true)).toEqual({
      focused: true,
      reason: REASON.FOCUSED,
    });
  });
});

describe('computeFocusBreakdown', () => {
  test('computes the ratio of each reason', () => {
    const ticks = [
      { reason: REASON.FOCUSED },
      { reason: REASON.FOCUSED },
      { reason: REASON.LOOKING_DOWN },
      { reason: REASON.ABSENT },
    ];
    expect(computeFocusBreakdown(ticks)).toEqual({
      focused: 0.5,
      looking_down: 0.25,
      absent: 0.25,
      head_turned: 0,
      looking_up: 0,
      eyes_closed: 0,
    });
  });

  test('returns all zeros when there are no ticks', () => {
    expect(computeFocusBreakdown([])).toEqual({
      focused: 0,
      looking_down: 0,
      absent: 0,
      head_turned: 0,
      looking_up: 0,
      eyes_closed: 0,
    });
  });
});

describe('aggregateSession', () => {
  test('computes duration, focus score, timeline, and breakdown', () => {
    const startedAt = '2026-08-05T10:00:00.000Z';
    const endedAt = '2026-08-05T10:02:00.000Z';
    const startMs = new Date(startedAt).getTime();

    const ticks = [
      // 이 테스트에는 일시정지가 없으므로 elapsedMs는 벽시계 오프셋과 같다.
      { timestampMs: startMs + 0, elapsedMs: 0, focused: true, reason: REASON.FOCUSED },
      { timestampMs: startMs + 5000, elapsedMs: 5000, focused: true, reason: REASON.FOCUSED },
      { timestampMs: startMs + 65000, elapsedMs: 65000, focused: false, reason: REASON.ABSENT },
      {
        timestampMs: startMs + 70000,
        elapsedMs: 70000,
        focused: true,
        reason: REASON.LOOKING_DOWN,
      },
    ];

    const result = aggregateSession(ticks, startedAt, endedAt);

    expect(result.durationSeconds).toBe(120);
    expect(result.focusScore).toBe(75);
    expect(result.timeline).toEqual([
      { minute: 0, focus_ratio: 1 },
      { minute: 1, focus_ratio: 0.5 },
    ]);
    expect(result.focusBreakdown.focused).toBe(0.5);
    expect(result.focusBreakdown.absent).toBe(0.25);
    expect(result.focusBreakdown.looking_down).toBe(0.25);
  });

  test('returns focus score of 0 when there are no ticks', () => {
    const result = aggregateSession(
      [],
      '2026-08-05T10:00:00.000Z',
      '2026-08-05T10:00:10.000Z'
    );
    expect(result.focusScore).toBe(0);
    expect(result.timeline).toEqual([]);
    expect(result.focusBreakdown.focused).toBe(0);
  });
});

describe('aggregateSession — 경과 시간 기준 버킷', () => {
  // 일시정지 동안 elapsedMs는 멈추고 timestampMs만 흐른다.
  // 버킷은 elapsedMs를 따라야 영상 재생 시간축과 일치한다.
  const startedAt = '2026-08-06T10:00:00.000Z';
  const startMs = new Date(startedAt).getTime();

  test('버킷 인덱스가 elapsedMs로 계산된다', () => {
    const ticks = [
      { timestampMs: startMs + 5000, elapsedMs: 5000, focused: true, reason: 'focused' },
      { timestampMs: startMs + 65000, elapsedMs: 65000, focused: false, reason: 'absent' },
    ];

    const { timeline } = aggregateSession(ticks, startedAt, '2026-08-06T10:02:00.000Z');

    expect(timeline.map((bucket) => bucket.minute)).toEqual([0, 1]);
  });

  test('10분 일시정지가 있어도 그래프에 빈 구간이 생기지 않는다', () => {
    const ticks = [
      // 0분대 — 일시정지 전
      { timestampMs: startMs + 5000, elapsedMs: 5000, focused: true, reason: 'focused' },
      // 벽시계로는 11분 뒤지만 실제 학습 경과는 10초뿐이다
      { timestampMs: startMs + 665000, elapsedMs: 10000, focused: true, reason: 'focused' },
    ];

    const { timeline } = aggregateSession(ticks, startedAt, '2026-08-06T10:11:10.000Z');

    // 벽시계 기준이었다면 minute 0과 11이 나와 사이가 비었을 것이다
    expect(timeline).toHaveLength(1);
    expect(timeline[0].minute).toBe(0);
  });

  test('elapsedMs가 없는 틱은 0분대로 본다 — 크래시하지 않는다', () => {
    const ticks = [{ timestampMs: startMs + 5000, focused: true, reason: 'focused' }];

    const { timeline } = aggregateSession(ticks, startedAt, '2026-08-06T10:00:10.000Z');

    expect(timeline).toEqual([{ minute: 0, focus_ratio: 1 }]);
  });
});

describe('computeRollingFocus', () => {
  const NOW = 1754500000000;
  const tickAt = (msAgo, focused) => ({ timestampMs: NOW - msAgo, focused });

  // focusedCount개가 집중, 나머지는 비집중인 틱을 창 안쪽에 만든다.
  const ratioTicks = (focusedCount, totalCount) =>
    Array.from({ length: totalCount }, (_, index) =>
      tickAt(1000 + index, index < focusedCount)
    );

  test('틱이 없으면 null을 반환한다', () => {
    expect(computeRollingFocus([], NOW)).toBeNull();
  });

  test('창 밖의 틱만 있으면 null을 반환한다 — 재개 직후 "측정 중" 상태', () => {
    const ticks = [tickAt(300000, true), tickAt(130000, true)];

    expect(computeRollingFocus(ticks, NOW)).toBeNull();
  });

  test('창 밖 틱은 계산에서 제외한다', () => {
    // 창 밖 비집중 4개 + 창 안 집중 1개.
    // 전체로 계산하면 20%지만 창 안만 보면 100%여야 한다.
    const ticks = [
      tickAt(300000, false),
      tickAt(280000, false),
      tickAt(260000, false),
      tickAt(240000, false),
      tickAt(1000, true),
    ];

    expect(computeRollingFocus(ticks, NOW)).toBe(100);
  });

  test('창 경계에 정확히 걸친 틱은 포함한다', () => {
    const ticks = [tickAt(ROLLING_WINDOW_MS, true)];

    expect(computeRollingFocus(ticks, NOW)).toBe(100);
  });

  test('전부 집중이면 100, 전부 비집중이면 0', () => {
    expect(computeRollingFocus(ratioTicks(5, 5), NOW)).toBe(100);
    expect(computeRollingFocus(ratioTicks(0, 5), NOW)).toBe(0);
  });

  test('밴드 경계값을 정확히 만든다 — 80 / 50 / 30', () => {
    expect(computeRollingFocus(ratioTicks(8, 10), NOW)).toBe(80);
    expect(computeRollingFocus(ratioTicks(5, 10), NOW)).toBe(50);
    expect(computeRollingFocus(ratioTicks(3, 10), NOW)).toBe(30);
  });

  test('창보다 짧은 세션도 있는 틱만으로 계산한다', () => {
    const ticks = [tickAt(3000, true), tickAt(2000, true), tickAt(1000, false)];

    // 2/3 = 66.67 → 반올림 67
    expect(computeRollingFocus(ticks, NOW)).toBe(67);
  });

  test('windowMs를 넘기면 그 창을 쓴다', () => {
    const ticks = [tickAt(50000, false), tickAt(1000, true)];

    expect(computeRollingFocus(ticks, NOW, 10000)).toBe(100);
  });
});

describe('loadFaceLandmarker', () => {
  test('CDN 버전이 설치된 패키지 버전과 같다', () => {
    const pkg = JSON.parse(
      fs.readFileSync(
        path.join(process.cwd(), 'node_modules/@mediapipe/tasks-vision/package.json'),
        'utf8'
      )
    );

    expect(MEDIAPIPE_VERSION).toBe(pkg.version);
  });

  test('한 번 실패해도 다음 호출은 다시 받아온다', async () => {
    const landmarker = {};
    mockForVisionTasks.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce({});
    mockCreateFromOptions.mockResolvedValueOnce(landmarker);

    await expect(loadFaceLandmarker()).rejects.toThrow('network');
    await expect(loadFaceLandmarker()).resolves.toBe(landmarker);
    expect(mockForVisionTasks).toHaveBeenLastCalledWith(
      expect.stringContaining(`tasks-vision@${MEDIAPIPE_VERSION}/wasm`)
    );
  });
});

describe('readTickMetrics', () => {
  test('얼굴이 없으면 각도는 비우고 얼굴 없음으로 남긴다', () => {
    expect(readTickMetrics({ faceLandmarks: [] })).toEqual({
      hasFace: false, yaw: null, pitch: null, eyeBlink: null, eyeLookDown: null, eyeLookUp: null,
    });
  });

  test('각도와 눈 값을 좌우 평균으로 읽는다', () => {
    const metrics = readTickMetrics({
      faceLandmarks: [[{ x: 0, y: 0, z: 0 }]],
      facialTransformationMatrixes: [pitchMatrix(-Math.PI / 4)],
      faceBlendshapes: blendshapes({
        eyeBlinkLeft: 0.8, eyeBlinkRight: 0.6,
        eyeLookDownLeft: 0.5, eyeLookDownRight: 0.3,
        eyeLookUpLeft: 0.1, eyeLookUpRight: 0.1,
      }),
    });
    expect(metrics).toEqual({ hasFace: true, yaw: 0, pitch: 45, eyeBlink: 0.7, eyeLookDown: 0.4, eyeLookUp: 0.1 });
  });
});

describe('createFocusTracker metrics', () => {
  const run = (options) => {
    jest.useFakeTimers();
    const onTick = jest.fn();
    const faceLandmarker = { detectForVideo: () => ({ faceLandmarks: [] }) };
    const tracker = createFocusTracker({ videoEl: {}, faceLandmarker, intervalMs: 1000, onTick, ...options });
    jest.advanceTimersByTime(1000);
    tracker.stop();
    jest.useRealTimers();
    return onTick.mock.calls[0][0];
  };

  test('기본으로는 저장되는 판정에 원래 값을 붙이지 않는다', () => {
    expect(run({})).not.toHaveProperty('metrics');
  });

  test('withMetrics면 원래 값을 붙인다', () => {
    expect(run({ withMetrics: true }).metrics.hasFace).toBe(false);
  });
});
