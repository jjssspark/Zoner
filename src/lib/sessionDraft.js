// src/lib/sessionDraft.js
// 측정 중인 기록의 임시 저장. 브라우저가 갑자기 꺼져도 다시 들어왔을 때 살릴 수 있게
// 한다. 서버가 아니라 이 브라우저에만 남는다. 영상은 담지 않는다.

// 측정 중인 탭이 쥐고 있는 잠금. 탭이 꺼지면 브라우저가 알아서 풀어 준다.
const MEASURING_LOCK = 'zoner-measuring';

// 한 컴퓨터를 여러 계정이 쓸 수 있으므로 사용자별로 나눈다.
const draftKey = (userId) => `zoner-session-draft-${userId}`;

export function saveDraft(row) {
  try {
    window.localStorage.setItem(draftKey(row.user_id), JSON.stringify(row));
  } catch {
    // 저장 공간이 없거나 막혀 있어도 측정은 계속돼야 한다. 종료할 때 저장하면 된다.
  }
}

export function loadDraft(userId) {
  try {
    const row = JSON.parse(window.localStorage.getItem(draftKey(userId)));
    return row?.id && row.user_id === userId ? row : null;
  } catch {
    return null;
  }
}

export function clearDraft(userId) {
  try {
    window.localStorage.removeItem(draftKey(userId));
  } catch {
    // saveDraft와 같은 이유로 무시한다.
  }
}

/** 측정하는 동안 잠금을 쥔다. 돌려받은 함수를 부르면 놓는다. */
export function holdMeasuringLock() {
  let release;
  const released = new Promise((resolve) => {
    release = resolve;
  });
  navigator.locks?.request(MEASURING_LOCK, () => released).catch(() => {});
  return release;
}

/**
 * 측정 중인 탭이 없을 때 callback을 부른다. 있으면 끝날 때까지 기다린다.
 * 이게 없으면 다른 탭에서 멀쩡히 재고 있는 기록을 "저장 안 된 기록"으로 묻게 된다.
 */
export function whenNotMeasuring(callback, signal) {
  if (!navigator.locks) {
    callback();
    return;
  }
  navigator.locks.request(MEASURING_LOCK, { signal }, () => callback()).catch(() => {
    // 화면을 떠나 기다리기를 그만둔 경우다.
  });
}
