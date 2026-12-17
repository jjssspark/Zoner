import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import NavBar from '../../components/layout/NavBar';
import supabase from '../../lib/supabaseClient';
import { resetRequestErrorMessage } from '../../lib/passwordReset';
import './Login.css';

export const ForgotPassword = () => {
  const [email, setEmail] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSent, setIsSent] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMessage('');
    setIsSubmitting(true);
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    setIsSubmitting(false);

    if (error) {
      console.error('ForgotPassword: failed to send email', error);
      setErrorMessage(resetRequestErrorMessage(error));
      return;
    }
    setIsSent(true);
  };

  return (
    <div className="login">
      <NavBar />

      <main className="login__main">
        <form className="login-card hud-brackets" onSubmit={handleSubmit}>
          <h1 className="login-card__title">비밀번호 찾기</h1>

          {isSent ? (
            // 가입 여부를 알려주지 않는다. 남의 이메일로 가입했는지 확인할 수 있게 된다.
            <p className="login-card__text" role="status">
              가입된 이메일이면 비밀번호를 바꾸는 링크를 보냈습니다. 메일이 안 보이면
              스팸함도 확인해주세요.
            </p>
          ) : (
            <>
              <p className="login-card__text">
                가입할 때 쓴 이메일로 비밀번호를 바꾸는 링크를 보내드립니다.
              </p>
              <label className="login-card__label" htmlFor="forgot-email">
                이메일
              </label>
              <input
                id="forgot-email"
                className="login-card__input"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />

              {errorMessage && (
                <p className="login-card__error" role="alert">
                  {errorMessage}
                </p>
              )}

              <button type="submit" className="login-card__submit" disabled={isSubmitting}>
                {isSubmitting ? '보내는 중...' : '링크 보내기'}
              </button>
            </>
          )}

          <p className="login-card__signup">
            <Link className="login-card__signup-link" to="/login">
              로그인으로 돌아가기
            </Link>
          </p>
        </form>
      </main>
    </div>
  );
};

export default ForgotPassword;
