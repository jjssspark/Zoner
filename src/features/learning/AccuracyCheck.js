import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { createFocusTracker, loadFaceLandmarker } from '../../lib/focusTracker';
import {
  ACCURACY_CONDITIONS,
  ACCURACY_POSES,
  PREPARE_SECONDS,
  TICKS_PER_POSE,
  buildAccuracyCsv,
  summarizeAccuracy,
} from '../../lib/accuracyCheck';
import { playAlertTone } from '../../lib/alertSound';
import { REASON_LABELS } from '../../components/ui/ReasonBadge';
import './AccuracyCheck.css';

// 결과는 이 브라우저에만 둔다. 서버에 올리지 않고, 영상도 남기지 않는다.
const STORAGE_KEY = 'zoner:accuracy-rows';

const loadRows = () => {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

// 1차 측정에서 화면을 보느라 자세를 못 지킨 일이 있었다. 안내를 소리로 들려줘서 화면을 안 봐도 되게 한다.
const speak = (text) => {
  if (!('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const utterance = new window.SpeechSynthesisUtterance(text);
  utterance.lang = 'ko-KR';
  window.speechSynthesis.speak(utterance);
};

const percent = (value) => (value === null ? '-' : `${Math.round(value * 1000) / 10}%`);

const AccuracyCheck = () => {
  const navigate = useNavigate();
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const landmarkerRef = useRef(null);
  const trackerRef = useRef(null);
  const audioRef = useRef(null);
  const isCancelledRef = useRef(false);

  // loading | ready | running | camera-error | model-error
  const [status, setStatus] = useState('loading');
  const [person, setPerson] = useState('A');
  const [condition, setCondition] = useState(ACCURACY_CONDITIONS[0]);
  const [selectedReasons, setSelectedReasons] = useState(() => ACCURACY_POSES.map((pose) => pose.reason));
  const [poseQueue, setPoseQueue] = useState(ACCURACY_POSES);
  const [poseIndex, setPoseIndex] = useState(0);
  const [countdown, setCountdown] = useState(0);
  const [tickCount, setTickCount] = useState(0);
  const [rows, setRows] = useState(loadRows);

  useEffect(() => {
    isCancelledRef.current = false;
    const start = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true });
        if (isCancelledRef.current) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      } catch {
        setStatus('camera-error');
        return;
      }
      try {
        landmarkerRef.current = await loadFaceLandmarker();
        if (!isCancelledRef.current) setStatus('ready');
      } catch {
        if (!isCancelledRef.current) setStatus('model-error');
      }
    };
    start();

    return () => {
      isCancelledRef.current = true;
      trackerRef.current?.stop();
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
      streamRef.current?.getTracks().forEach((track) => track.stop());
      audioRef.current?.close().catch(() => {});
    };
  }, []);

  useEffect(() => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(rows));
  }, [rows]);

  const waitPrepare = async () => {
    for (let left = PREPARE_SECONDS; left > 0; left -= 1) {
      setCountdown(left);
      await new Promise((resolve) => setTimeout(resolve, 1000));
      if (isCancelledRef.current) return;
    }
    setCountdown(0);
  };

  // 측정 화면과 같은 판정 코드(createFocusTracker)를 그대로 쓴다. 따로 만들면 다른 것을 재게 된다.
  const measurePose = () =>
    new Promise((resolve) => {
      const ticks = [];
      setTickCount(0);
      trackerRef.current = createFocusTracker({
        videoEl: videoRef.current,
        faceLandmarker: landmarkerRef.current,
        withMetrics: true,
        onTick: ({ reason, metrics }) => {
          ticks.push({ actual: reason, metrics });
          setTickCount(ticks.length);
          if (ticks.length >= TICKS_PER_POSE) {
            trackerRef.current.stop();
            resolve(ticks);
          }
        },
      });
    });

  const handleStart = async () => {
    const name = person.trim() || 'A';
    // 소리는 사용자가 누른 뒤에만 낼 수 있다.
    audioRef.current = audioRef.current ?? new window.AudioContext();
    const queue = ACCURACY_POSES.filter((item) => selectedReasons.includes(item.reason));
    setPoseQueue(queue);
    setStatus('running');

    for (let i = 0; i < queue.length; i += 1) {
      setPoseIndex(i);
      speak(`${i + 1}번째. ${queue[i].instruction}`);
      await waitPrepare();
      if (isCancelledRef.current) return;
      playAlertTone(audioRef.current);
      const ticks = await measurePose();
      if (isCancelledRef.current) return;
      playAlertTone(audioRef.current);
      const expected = queue[i].reason;
      setRows((prev) => [
        ...prev,
        ...ticks.map(({ actual, metrics }, tick) => ({
          person: name, condition, expected, actual, metrics, tick: tick + 1,
        })),
      ]);
    }
    speak('측정이 끝났습니다.');
    setStatus('ready');
  };

  const handleDownload = () => {
    const blob = new Blob([buildAccuracyCsv(rows, REASON_LABELS)], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'zoner-정확도-기록.csv';
    link.click();
    URL.revokeObjectURL(link.href);
  };

  const handleClear = () => setRows([]);

  const togglePose = (reason) =>
    setSelectedReasons((prev) =>
      prev.includes(reason) ? prev.filter((item) => item !== reason) : [...prev, reason]
    );

  const summary = summarizeAccuracy(rows);
  const pose = poseQueue[poseIndex];
  // 자세 하나에 준비 5초 + 판정 30초
  const totalSeconds = selectedReasons.length * (PREPARE_SECONDS + TICKS_PER_POSE * 5);
  const isRunning = status === 'running';

  return (
    <div className="accuracy">
      <header className="accuracy__topbar">
        <h1 className="accuracy__title">판정 정확도 측정</h1>
        <button type="button" className="accuracy__button" onClick={() => navigate('/mypage')} disabled={isRunning}>
          마이페이지
        </button>
      </header>

      <main className="accuracy__main">
        <section className="accuracy__stage" aria-labelledby="accuracy-stage-title">
          <h2 id="accuracy-stage-title" className="sr-only">측정</h2>
          <video ref={videoRef} className="accuracy__video" muted playsInline aria-label="카메라 화면" />

          <div className="accuracy__panel" aria-live="polite">
            {status === 'loading' && <p>카메라와 얼굴 분석을 준비하고 있습니다.</p>}
            {status === 'camera-error' && <p role="alert">카메라를 켤 수 없습니다. 브라우저에서 카메라를 허용해주세요.</p>}
            {status === 'model-error' && <p role="alert">얼굴 분석을 불러오지 못했습니다. 새로고침해주세요.</p>}

            {status === 'ready' && (
              <>
                <p className="accuracy__lead">
                  자세 6개를 30초씩 차례로 취하면, 측정 화면과 같은 판정 코드가 5초마다 내린 답을 기록합니다.
                  영상은 저장하지 않고, 결과는 이 브라우저에만 남습니다.
                </p>
                <p className="accuracy__lead">
                  소리를 켜 주세요. 자세는 음성으로 안내하고, 삐 소리부터 다음 삐 소리까지 30초를 잽니다.
                  그동안 화면을 보거나 다른 일을 하면 그 자세가 아니라 화면 보는 얼굴이 기록됩니다.
                </p>
                <label className="accuracy__label" htmlFor="accuracy-person">사람 (이름 대신 A, B처럼)</label>
                <input
                  id="accuracy-person"
                  className="accuracy__input"
                  value={person}
                  maxLength={10}
                  onChange={(e) => setPerson(e.target.value)}
                />
                <label className="accuracy__label" htmlFor="accuracy-condition">조건</label>
                <select
                  id="accuracy-condition"
                  className="accuracy__input"
                  value={condition}
                  onChange={(e) => setCondition(e.target.value)}
                >
                  {ACCURACY_CONDITIONS.map((item) => (
                    <option key={item}>{item}</option>
                  ))}
                </select>
                <fieldset className="accuracy__poses">
                  <legend className="accuracy__label">잴 자세</legend>
                  {ACCURACY_POSES.map(({ reason }) => (
                    <label key={reason} className="accuracy__pose">
                      <input
                        type="checkbox"
                        checked={selectedReasons.includes(reason)}
                        onChange={() => togglePose(reason)}
                      />
                      {REASON_LABELS[reason]}
                    </label>
                  ))}
                </fieldset>
                <button
                  type="button"
                  className="accuracy__start"
                  onClick={handleStart}
                  disabled={selectedReasons.length === 0}
                >
                  측정 시작 (약 {Math.floor(totalSeconds / 60)}분 {totalSeconds % 60}초)
                </button>
              </>
            )}

            {isRunning && (
              <>
                <p className="accuracy__step">
                  {poseIndex + 1} / {poseQueue.length} · {REASON_LABELS[pose.reason]}
                </p>
                <p className="accuracy__instruction">{pose.instruction}</p>
                <p className="accuracy__progress">
                  {countdown > 0 ? `${countdown}초 뒤 시작` : `판정 ${tickCount} / ${TICKS_PER_POSE}`}
                </p>
              </>
            )}
          </div>
        </section>

        <section className="accuracy__result" aria-labelledby="accuracy-result-title">
          <div className="accuracy__result-head">
            <h2 id="accuracy-result-title" className="accuracy__result-title">
              모은 결과 · 판정 {summary.total}개
            </h2>
            <div className="accuracy__actions">
              <button type="button" className="accuracy__button" onClick={handleDownload} disabled={rows.length === 0 || isRunning}>
                엑셀용 파일 받기
              </button>
              <button type="button" className="accuracy__button" onClick={handleClear} disabled={rows.length === 0 || isRunning}>
                결과 비우기
              </button>
            </div>
          </div>

          <dl className="accuracy__stats">
            <div><dt>6가지 판정 정확도</dt><dd>{percent(summary.exactAccuracy)}</dd></div>
            <div><dt>집중/비집중 정확도</dt><dd>{percent(summary.focusAccuracy)}</dd></div>
            <div><dt>잘못 혼낸 비율</dt><dd>{percent(summary.falseAlarmRate)}</dd></div>
            <div><dt>놓친 비율</dt><dd>{percent(summary.missRate)}</dd></div>
          </dl>

          <div className="accuracy__table-wrap">
            <table className="accuracy__table">
              <caption className="sr-only">실제 자세별 앱 판정 횟수</caption>
              <thead>
                <tr>
                  <th scope="col">실제 \ 판정</th>
                  {ACCURACY_POSES.map(({ reason }) => (
                    <th key={reason} scope="col">{REASON_LABELS[reason]}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ACCURACY_POSES.map(({ reason: expected }) => (
                  <tr key={expected}>
                    <th scope="row">{REASON_LABELS[expected]}</th>
                    {ACCURACY_POSES.map(({ reason: actual }) => (
                      <td key={actual} className={expected === actual ? 'accuracy__hit' : undefined}>
                        {summary.matrix[expected][actual]}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="accuracy__note">
            눈 감음은 두 번 연속 감겨 있어야 판정되므로 자세마다 첫 판정은 틀리게 나오는 게 정상입니다.
          </p>
        </section>
      </main>
    </div>
  );
};

export default AccuracyCheck;
