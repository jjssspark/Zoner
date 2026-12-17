import {
  newPasswordProblem,
  passwordUpdateErrorMessage,
  resetRequestErrorMessage,
} from './passwordReset';

describe('newPasswordProblem', () => {
  test('6자보다 짧으면 알려준다', () => {
    expect(newPasswordProblem('12345', '12345')).toContain('6자 이상');
  });

  test('두 번 쓴 값이 다르면 알려준다', () => {
    expect(newPasswordProblem('123456', '123457')).toContain('서로 다릅니다');
  });

  test('문제가 없으면 null이다', () => {
    expect(newPasswordProblem('123456', '123456')).toBeNull();
  });
});

test('메일을 못 보낸 이유에 맞게 안내한다', () => {
  expect(resetRequestErrorMessage({ code: 'over_email_send_rate_limit' })).toContain('한 시간 뒤');
  expect(resetRequestErrorMessage({ code: 'email_address_not_authorized' })).toContain('이 주소로');
  expect(resetRequestErrorMessage({})).toContain('보내지 못했습니다');
});

test('비밀번호를 못 바꾼 이유에 맞게 안내한다', () => {
  expect(passwordUpdateErrorMessage({ code: 'same_password' })).toContain('다른 것으로');
  expect(passwordUpdateErrorMessage({ code: 'weak_password' })).toContain('쉬운 비밀번호');
  expect(passwordUpdateErrorMessage({})).toContain('바꾸지 못했습니다');
});
