import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import NavBar from '../../components/layout/NavBar';
import supabase from '../../lib/supabaseClient';
import { newPasswordProblem, passwordUpdateErrorMessage } from '../../lib/passwordReset';
import './Login.css';

export const ResetPassword = () => {
  // checking | ready | invalid | done
  const [status, setStatus] = useState('checking');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    // 메일 링크로 들어오면 supabase-js가 주소에 붙은 값으로 로그인까지 끝낸 뒤에 답한다.
    // 링크가 만료됐으면 로그인이 안 돼 있다.
    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (!cancelled) setStatus(data?.session ? 'ready' : 'invalid');
      })
      .catch(() => {
        if (!cancelled) setStatus('invalid');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const problem = newPasswordProblem(password, confirmPassword);
    setErrorMessage(problem ?? '');
    if (problem) return;

    setIsSubmitting(true);
    const { error } = await supabase.auth.updateUser({ password });
    if (error) {
      console.error('ResetPassword: failed to update password', error);
      setIsSubmitting(false);
      setErrorMessage(passwordUpdateErrorMessage(error));
      return;
    }

    // 비밀번호가 새어 나가서 바꾸는 경우도 있다. 다른 기기의 로그인을 끊는다.
    // 비밀번호는 이미 바뀌었으니 여기서 실패해도 완료로 본다.
    const { error: signOutError } = await supabase.auth.signOut({ scope: 'others' });
    if (signOutError) {
      console.error('ResetPassword: failed to sign out other devices', signOutError);
    }
    setIsSubmitting(false);
    setStatus('done');
  };

  return (
    <div className="login">
      <NavBar />

      <main className="login__main">
        <form className="login-card hud-brackets" onSubmit={handleSubmit}>
          <h1 className="login-card__title">새 비밀번호 정하기</h1>

          {status === 'checking' && (
            <p className="login-card__text" role="status">
              링크를 확인하고 있습니다.
            </p>
          )}

          {status === 'invalid' && (
            <>
              <p className="login-card__text" role="alert">
                링크가 만료됐거나 이미 사용됐습니다. 링크를 다시 받아주세요.
              </p>
              <Link className="login-card__signup-link" to="/forgot-password">
                링크 다시 받기
              </Link>
            </>
          )}

          {status === 'done' && (
            <>
              <p className="login-card__text" role="status">
                비밀번호를 바꿨습니다.
              </p>
              <Link className="login-card__signup-link" to="/mypage">
                마이페이지로 가기
              </Link>
            </>
          )}

          {status === 'ready' && (
            <>
              <label className="login-card__label" htmlFor="reset-password">
                새 비밀번호 (6자 이상)
              </label>
              <input
                id="reset-password"
                className="login-card__input"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />

              <label className="login-card__label" htmlFor="reset-confirm">
                새 비밀번호 확인
              </label>
              <input
                id="reset-confirm"
                className="login-card__input"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
              />

              {errorMessage && (
                <p className="login-card__error" role="alert">
                  {errorMessage}
                </p>
              )}

              <button type="submit" className="login-card__submit" disabled={isSubmitting}>
                {isSubmitting ? '바꾸는 중...' : '비밀번호 바꾸기'}
              </button>
            </>
          )}
        </form>
      </main>
    </div>
  );
};

export default ResetPassword;
