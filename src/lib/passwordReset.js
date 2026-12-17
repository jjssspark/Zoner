// Supabase 기본값과 같다. 서버가 다시 검사하므로 여기서는 미리 알려주는 용도다.
export const MIN_PASSWORD_LENGTH = 6;

export function newPasswordProblem(password, confirmPassword) {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `비밀번호는 ${MIN_PASSWORD_LENGTH}자 이상이어야 합니다.`;
  }
  if (password !== confirmPassword) return '비밀번호가 서로 다릅니다.';
  return null;
}

export function resetRequestErrorMessage(error) {
  if (error?.code === 'over_email_send_rate_limit') {
    return '지금은 메일을 더 보낼 수 없습니다. 한 시간 뒤에 다시 시도해주세요.';
  }
  // 기본 메일 서버는 프로젝트 팀원 주소로만 보낸다.
  if (error?.code === 'email_address_not_authorized') {
    return '지금은 이 주소로 메일을 보낼 수 없습니다.';
  }
  return '메일을 보내지 못했습니다. 잠시 뒤에 다시 시도해주세요.';
}

export function passwordUpdateErrorMessage(error) {
  if (error?.code === 'same_password') return '지금 쓰는 비밀번호와 다른 것으로 정해주세요.';
  if (error?.code === 'weak_password') return '너무 쉬운 비밀번호입니다. 더 길게 정해주세요.';
  return '비밀번호를 바꾸지 못했습니다. 잠시 뒤에 다시 시도해주세요.';
}
