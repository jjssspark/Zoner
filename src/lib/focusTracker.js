const toDeg = (rad) => (rad * 180) / Math.PI;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export const REASON = {
  FOCUSED: 'focused',
  LOOKING_DOWN: 'looking_down',
  ABSENT: 'absent',
  HEAD_TURNED: 'head_turned',
  LOOKING_UP: 'looking_up',
  EYES_CLOSED: 'eyes_closed',
};

// 집중으로 집계하는 reason. looking_down이 여기 있는 이유는 얼굴만 보는
// 모델로 교재와 휴대폰을 구분할 수 없기 때문 - 공부 중인 사용자를 딴짓으로
// 오판하는 쪽이 반대 방향 오차보다 비용이 크다.
export const FOCUSED_REASONS = [REASON.FOCUSED, REASON.LOOKING_DOWN];

export const THRESHOLDS = {
  maxYawDeg: 30,
  maxPitchUpDeg: 20,
  maxPitchDownDeg: 20,
  eyeBlinkThreshold: 0.5,
  eyeLookDownThreshold: 0.4,
  intervalMs: 5000,
};

export function computeYawPitchDegrees(matrixData) {
  const yaw = toDeg(Math.atan2(matrixData[8], matrixData[10]));
  const pitch = toDeg(Math.asin(-clamp(matrixData[9], -1, 1)));
  return { yaw, pitch };
}

function getBlendshapeScore(result, categoryName) {
  const shapes = result.faceBlendshapes;
  if (!shapes || shapes.length === 0) {
    return null;
  }
  const category = shapes[0].categories.find(
    (item) => item.categoryName === categoryName
  );
  return category ? category.score : null;
}

export function isEyesClosed(result, thresholds = THRESHOLDS) {
  const left = getBlendshapeScore(result, 'eyeBlinkLeft');
  const right = getBlendshapeScore(result, 'eyeBlinkRight');
  if (left === null || right === null) {
    return false;
  }
  return (
    left > thresholds.eyeBlinkThreshold && right > thresholds.eyeBlinkThreshold
  );
}

function isGazeDown(result, thresholds) {
  const left = getBlendshapeScore(result, 'eyeLookDownLeft');
  const right = getBlendshapeScore(result, 'eyeLookDownRight');
  if (left === null || right === null) {
    return false;
  }
  return (left + right) / 2 > thresholds.eyeLookDownThreshold;
}

const round1 = (value) => (value === null ? null : Math.round(value * 10) / 10);
const round2 = (value) => (value === null ? null : Math.round(value * 100) / 100);
const average = (a, b) => (a === null || b === null ? null : (a + b) / 2);

/**
 * 판정에 쓰인 원래 값. 정확도 측정에서 틀린 판정의 원인을 보려고 남긴다.
 */
export function readTickMetrics(result) {
  const hasFace = Boolean(result.faceLandmarks && result.faceLandmarks.length > 0);
  const matrix = result.facialTransformationMatrixes?.[0];
  const angles = hasFace && matrix ? computeYawPitchDegrees(matrix.data) : null;
  const score = (name) => getBlendshapeScore(result, name);
  return {
    hasFace,
    yaw: angles ? round1(angles.yaw) : null,
    pitch: angles ? round1(angles.pitch) : null,
    eyeBlink: round2(average(score('eyeBlinkLeft'), score('eyeBlinkRight'))),
    eyeLookDown: round2(average(score('eyeLookDownLeft'), score('eyeLookDownRight'))),
    eyeLookUp: round2(average(score('eyeLookUpLeft'), score('eyeLookUpRight'))),
  };
}

function computeTickReason(result, wasEyesClosed, thresholds) {
  const { faceLandmarks, facialTransformationMatrixes } = result;

  if (!faceLandmarks || faceLandmarks.length === 0) {
    return REASON.ABSENT;
  }

  // 깜빡임(0.1~0.4초)과 졸음을 5초 샘플링으로 구분할 수 없으므로,
  // 연속 2회 감겨 있을 때만 졸음으로 본다.
  if (wasEyesClosed && isEyesClosed(result, thresholds)) {
    return REASON.EYES_CLOSED;
  }

  if (
    !facialTransformationMatrixes ||
    facialTransformationMatrixes.length === 0
  ) {
    return isGazeDown(result, thresholds)
      ? REASON.LOOKING_DOWN
      : REASON.FOCUSED;
  }

  const { yaw, pitch } = computeYawPitchDegrees(
    facialTransformationMatrixes[0].data
  );

  if (Math.abs(yaw) > thresholds.maxYawDeg) {
    return REASON.HEAD_TURNED;
  }
  if (pitch > thresholds.maxPitchUpDeg) {
    return REASON.LOOKING_UP;
  }
  if (pitch < -thresholds.maxPitchDownDeg) {
    return REASON.LOOKING_DOWN;
  }
  if (isGazeDown(result, thresholds)) {
    return REASON.LOOKING_DOWN;
  }

  return REASON.FOCUSED;
}

export function computeTickFocused(
  result,
  wasEyesClosed,
  thresholds = THRESHOLDS
) {
  const reason = computeTickReason(result, wasEyesClosed, thresholds);
  return { focused: FOCUSED_REASONS.includes(reason), reason };
}

export function computeFocusBreakdown(ticks) {
  const counts = {
    focused: 0,
    looking_down: 0,
    absent: 0,
    head_turned: 0,
    looking_up: 0,
    eyes_closed: 0,
  };

  ticks.forEach((tick) => {
    if (Object.prototype.hasOwnProperty.call(counts, tick.reason)) {
      counts[tick.reason] += 1;
    }
  });

  if (ticks.length === 0) {
    return counts;
  }

  const breakdown = {};
  Object.keys(counts).forEach((key) => {
    breakdown[key] = Math.round((counts[key] / ticks.length) * 100) / 100;
  });
  return breakdown;
}

export function aggregateSession(ticks, startedAt, endedAt) {
  const durationSeconds = Math.round(
    (new Date(endedAt).getTime() - new Date(startedAt).getTime()) / 1000
  );

  const focusedCount = ticks.filter((tick) => tick.focused).length;
  const focusScore =
    ticks.length === 0 ? 0 : Math.round((focusedCount / ticks.length) * 100);

  const buckets = new Map();

  ticks.forEach((tick) => {
    // 벽시계가 아니라 경과 시간으로 나눈다. 일시정지 구간에서는 elapsedMs가
    // 멈추므로 그래프에 빈 구간이 생기지 않고, MediaRecorder가 일시정지를
    // 들어낸 영상의 재생 시간축과도 일치한다.
    // ?? 0은 elapsedMs를 넣어주기 전에 만들어진 틱(구버전 저장분·직접 만든
    // 틱)을 위한 것이다. 진짜 0초와 값 없음을 구분하지 못하지만, 둘 다 0분
    // 버킷으로 보내는 것이 의도다 — 없는 값을 버리면 틱 수가 줄어 비율이
    // 왜곡되고, 0분에 넣으면 최악이라도 맨 앞 막대만 영향을 받는다.
    const minute = Math.floor((tick.elapsedMs ?? 0) / 60000);
    const bucket = buckets.get(minute) || { total: 0, focused: 0 };
    bucket.total += 1;
    if (tick.focused) {
      bucket.focused += 1;
    }
    buckets.set(minute, bucket);
  });

  const timeline = Array.from(buckets.entries())
    .sort(([a], [b]) => a - b)
    .map(([minute, bucket]) => ({
      minute,
      focus_ratio: Math.round((bucket.focused / bucket.total) * 100) / 100,
    }));

  return {
    durationSeconds,
    focusScore,
    timeline,
    focusBreakdown: computeFocusBreakdown(ticks),
  };
}

// 설치된 @mediapipe/tasks-vision과 같은 버전이어야 한다. 버전을 빼면 CDN이 최신
// WASM을 주기 때문에, 우리 코드는 그대로인데 어느 날 측정이 안 될 수 있다.
// focusTracker.test.js가 설치 버전과 같은지 확인한다.
export const MEDIAPIPE_VERSION = '1.0.1';

let cachedFaceLandmarkerPromise = null;

export async function loadFaceLandmarker() {
  if (cachedFaceLandmarkerPromise) {
    return cachedFaceLandmarkerPromise;
  }

  cachedFaceLandmarkerPromise = (async () => {
    const { FaceLandmarker, FilesetResolver } = await import(
      '@mediapipe/tasks-vision'
    );

    const vision = await FilesetResolver.forVisionTasks(
      `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/wasm`
    );

    return FaceLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath:
          'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
        delegate: 'GPU',
      },
      runningMode: 'VIDEO',
      outputFacialTransformationMatrixes: true,
      outputFaceBlendshapes: true,
      numFaces: 1,
    });
  })();

  // 실패한 Promise를 쥐고 있으면 화면을 나갔다 와도 같은 실패만 돌려준다.
  cachedFaceLandmarkerPromise.catch(() => {
    cachedFaceLandmarkerPromise = null;
  });

  return cachedFaceLandmarkerPromise;
}

// 실시간 표시용 이동 창 기본값. 누적 평균은 세션이 길어질수록 둔해져서
// 30분쯤 지나면 고개를 들어도 숫자가 거의 움직이지 않는다. 최근 구간만 본다.
export const ROLLING_WINDOW_MS = 120000;

/**
 * 최근 windowMs 구간의 집중률(0~100). 창에 틱이 하나도 없으면 null.
 *
 * aggregateSession이 elapsedMs(일시정지를 들어낸 학습 경과)를 쓰는 것과 달리
 * 여기서는 벽시계인 timestampMs를 쓴다. 일시정지 후 재개하면 창이 비어 null이
 * 되고 화면이 "측정 중"으로 돌아가는 것이 맞기 때문이다. elapsedMs로 재면
 * 정지 직전 점수가 재개 직후에 그대로 남아 현재 상태를 잘못 알린다.
 *
 * @param {Array<{ timestampMs: number, focused: boolean }>} ticks
 * @param {number} nowMs
 * @param {number} [windowMs]
 * @returns {number | null}
 */
export function computeRollingFocus(ticks, nowMs, windowMs = ROLLING_WINDOW_MS) {
  const cutoffMs = nowMs - windowMs;
  const recent = ticks.filter((tick) => (tick.timestampMs ?? 0) >= cutoffMs);

  if (recent.length === 0) {
    return null;
  }

  const focusedCount = recent.filter((tick) => tick.focused).length;
  return Math.round((focusedCount / recent.length) * 100);
}

export function createFocusTracker({
  videoEl,
  faceLandmarker,
  intervalMs = THRESHOLDS.intervalMs,
  onTick,
  withMetrics = false,
}) {
  let wasEyesClosed = false;

  const timerId = window.setInterval(() => {
    const result = faceLandmarker.detectForVideo(videoEl, performance.now());
    const { focused, reason } = computeTickFocused(result, wasEyesClosed);
    wasEyesClosed = isEyesClosed(result);
    const tick = { timestampMs: Date.now(), focused, reason };
    // 측정 화면의 저장 데이터는 늘리지 않는다. 정확도 측정에서만 원래 값을 붙인다.
    onTick(withMetrics ? { ...tick, metrics: readTickMetrics(result) } : tick);
  }, intervalMs);

  return {
    stop() {
      window.clearInterval(timerId);
    },
  };
}
