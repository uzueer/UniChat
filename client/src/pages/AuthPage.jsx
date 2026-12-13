import { useEffect, useState } from 'react';
import Link from '../components/RouteLink.jsx';
import '../styles/auth.css';

const tokenKey = 'unichat_access_token';
const apiBase = ['localhost', '127.0.0.1'].includes(window.location.hostname) ? 'http://localhost:8000' : '';

export default function AuthPage() {
  const [view, setView] = useState('login');
  const [message, setMessage] = useState('');
  const [messageKind, setMessageKind] = useState('');
  const [verificationCode, setVerificationCode] = useState('');
  const [verifyEmail, setVerifyEmail] = useState('');
  const [loginEmail, setLoginEmail] = useState('');

  const showMessage = (text, kind = '') => { setMessage(text); setMessageKind(kind); };
  const request = async (path, options = {}) => {
    const response = await fetch(`${apiBase}${path}`, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...options.headers },
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || 'Something went wrong. Please try again.');
    return payload;
  };

  useEffect(() => {
    const token = localStorage.getItem(tokenKey);
    if (!token) return;
    request('/auth/me', { headers: { Authorization: `Bearer ${token}` } })
      .then(() => window.location.replace('/dashboard.html'))
      .catch(() => localStorage.removeItem(tokenKey));
  }, []);

  const submitLogin = async (event) => {
    event.preventDefault(); showMessage('Checking your details…');
    const data = Object.fromEntries(new FormData(event.currentTarget));
    try {
      const result = await request('/auth/login', { method: 'POST', body: JSON.stringify(data) });
      await request('/auth/me', { headers: { Authorization: `Bearer ${result.token}` } });
      localStorage.setItem(tokenKey, result.token);
      window.location.replace('/dashboard.html');
    } catch (error) { showMessage(error.message, 'error'); }
  };

  const submitRegister = async (event) => {
    event.preventDefault(); showMessage('Creating your account…'); setVerificationCode('');
    const data = Object.fromEntries(new FormData(event.currentTarget));
    try {
      const result = await request('/auth/register', { method: 'POST', body: JSON.stringify(data) });
      setVerifyEmail(data.email); setLoginEmail(data.email); setView('verify');
      if (result.deliveryMode === 'development' && result.verificationCode) {
        setVerificationCode(result.verificationCode);
        showMessage('Local development only: no email was sent. Use this verification code:', 'success');
      } else showMessage(result.message || 'Registration started. Check your university inbox.');
    } catch (error) { showMessage(error.message, 'error'); }
  };

  const submitVerify = async (event) => {
    event.preventDefault(); showMessage('Verifying your email…');
    const data = Object.fromEntries(new FormData(event.currentTarget));
    try {
      const result = await request('/auth/verify-email', { method: 'POST', body: JSON.stringify(data) });
      setView('login'); setLoginEmail(data.email); showMessage(result.message, 'success');
    } catch (error) { showMessage(error.message, 'error'); }
  };

  const copy = view === 'register' ? 'Use your university email to get started.' : view === 'verify' ? 'Enter the six-digit code to verify your university email.' : 'Sign in with your verified university email.';
  const heading = view === 'register' ? <>MAKE IT<br/>OFFICIAL.</> : view === 'verify' ? <>CHECK YOUR<br/>INBOX.</> : <>WELCOME<br/>BACK.</>;
  const kicker = view === 'verify' ? 'ONE QUICK CHECK' : 'CAMPUS ACCESS';

  return <div className="auth-page">
    <header className="auth-header"><Link className="auth-wordmark" to="/">UNI<span>CHAT</span><i>®</i></Link><Link className="back-link" to="/">Back to the good stuff <span>↗</span></Link></header>
    <main className="auth-layout">
      <section className="auth-story" aria-labelledby="story-title">
        <p className="story-kicker"><span/> YOUR CAMPUS. YOUR PEOPLE.</p>
        <h1 id="story-title">GOOD<br/>TALKS<br/>START <em>HERE.</em></h1>
        <p>One campus-wide community, and a new conversation just a hello away.</p>
        <div className="story-art"><img src="/images/unichat-students.webp" alt="Students connecting over a video call"/><span className="story-badge">✳<small>MADE FOR<br/>CAMPUS LIFE</small></span></div>
      </section>
      <section className="auth-card" aria-labelledby="form-title"><div className="auth-sticker" aria-hidden="true">☺</div>
        <div className="form-heading"><p className="form-kicker">{kicker} <span>✳</span></p><h2 id="form-title">{heading}</h2><p className="form-copy">{copy}</p></div>
        {view === 'login' && <form onSubmit={submitLogin}>
          <label htmlFor="login-email">University email</label><input id="login-email" name="email" type="email" autoComplete="email" placeholder="you@your-university.edu" value={loginEmail} onChange={(event) => setLoginEmail(event.target.value)} required/>
          <label htmlFor="login-password">Password</label><input id="login-password" name="password" type="password" autoComplete="current-password" placeholder="Your password" required/>
          <button className="auth-button" type="submit">Log in <span>↗</span></button><p className="mode-switch">New around here? <button type="button" onClick={() => { setView('register'); showMessage(''); }}>Create an account</button></p>
        </form>}
        {view === 'register' && <form onSubmit={submitRegister}>
          <label htmlFor="register-name">Display name</label><input id="register-name" name="displayName" type="text" autoComplete="nickname" minLength="2" maxLength="40" placeholder="What should we call you?" required/>
          <label htmlFor="register-email">University email</label><input id="register-email" name="email" type="email" autoComplete="email" placeholder="you@your-university.edu" required/>
          <label htmlFor="register-password">Password <span>12 characters minimum</span></label><input id="register-password" name="password" type="password" autoComplete="new-password" minLength="12" maxLength="72" placeholder="Make it a good one" required/>
          <button className="auth-button" type="submit">Create account <span>↗</span></button><p className="mode-switch">Already with us? <button type="button" onClick={() => { setView('login'); showMessage(''); }}>Log in</button></p>
        </form>}
        {view === 'verify' && <form onSubmit={submitVerify}>
          <label htmlFor="verify-email">University email</label><input id="verify-email" name="email" type="email" autoComplete="email" value={verifyEmail} onChange={(event) => setVerifyEmail(event.target.value)} required/>
          <label htmlFor="verify-code">Six-digit verification code</label><input id="verify-code" name="code" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength="6" placeholder="000000" required/>
          <button className="auth-button" type="submit">Verify email <span>↗</span></button><p className="mode-switch">Already verified? <button type="button" onClick={() => { setView('login'); showMessage(''); }}>Log in</button></p>
        </form>}
        {message && <p className="auth-message" data-kind={messageKind} role="status" aria-live="polite">{message}{verificationCode && <span className="dev-code">{verificationCode}</span>}</p>}
        <small className="privacy-note">Your university email stays private. It won’t appear on your public profile.</small>
      </section>
    </main>
    <footer className="auth-footer"><span>UNI<span>CHAT</span></span><span>YOUR CAMPUS. YOUR PEOPLE. YOUR CONVERSATIONS.</span><Link to="/">HOME ↗</Link></footer>
  </div>;
}
