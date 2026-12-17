import { clearDraft, loadDraft, saveDraft } from './sessionDraft';

const row = { id: 'session-1', user_id: 'user-a', duration_seconds: 60 };

describe('sessionDraft', () => {
  beforeEach(() => window.localStorage.clear());

  test('저장한 기록을 그대로 돌려준다', () => {
    saveDraft(row);
    expect(loadDraft('user-a')).toEqual(row);
  });

  test('다른 계정의 기록은 보여주지 않는다', () => {
    saveDraft(row);
    expect(loadDraft('user-b')).toBeNull();
  });

  test('지우면 남지 않는다', () => {
    saveDraft(row);
    clearDraft('user-a');
    expect(loadDraft('user-a')).toBeNull();
  });

  test('내용이 깨져 있으면 없는 것으로 본다', () => {
    window.localStorage.setItem('zoner-session-draft-user-a', '{깨짐');
    expect(loadDraft('user-a')).toBeNull();
  });

  test('저장 공간이 막혀 있어도 던지지 않는다', () => {
    const spy = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    expect(() => saveDraft(row)).not.toThrow();
    spy.mockRestore();
  });
});
