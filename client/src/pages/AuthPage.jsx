import { useEffect, useRef, useState } from 'react';
import { GoogleLogin, GoogleOAuthProvider } from '@react-oauth/google';
import Link from '../components/RouteLink.jsx';
import { API_BASE_URL, apiUrl } from '../config/api.js';
import '../styles/auth.css';
import '../styles/google-auth.css';

const tokenKey = 'unichat_access_token';
const googleClientId = import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim();

function AuthContent({ googleReady }) {
  const [message, setMessage] = useState('');
  const [messageKind, setMessageKind] = useState('');
  const [loading, setLoading] = useState(false);
  const googleButtonContainerRef = useRef(null);
  const [googleButtonWidth, setGoogleButtonWidth] = useState(400);

  useEffect(() => {
    const container = googleButtonContainerRef.current;
    if (!container) return;

    const updateWidth = () => {
      const width = Math.floor(container.getBoundingClientRect().width);
      if (width > 0) setGoogleButtonWidth(width);
    };
    updateWidth();

    const observer = new ResizeObserver(updateWidth);
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  const request = async (path, options = {}) => {
    let response;
    try {
      response = await fetch(apiUrl(path), {
        ...options,
        headers: { 'Content-Type': 'application/json', ...options.headers },
      });
    } catch {
      throw new Error(`Cannot reach the UniChat API at ${API_BASE_URL || window.location.origin}. Start the backend and check its CORS settings.`);
    }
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

  const handleGoogleSuccess = async ({ credential }) => {
    if (!credential) {
      setMessageKind('error');
      setMessage('Google did not return a sign-in credential. Please try again.');
      return;
    }
    setLoading(true); setMessage('Verifying your Google account…'); setMessageKind('');
    try {
      const result = await request('/auth/google', { method: 'POST', body: JSON.stringify({ credential }) });
      await request('/auth/me', { headers: { Authorization: `Bearer ${result.token}` } });
      localStorage.setItem(tokenKey, result.token);
      setMessageKind('success'); setMessage('Signed in. Taking you to UniChat…');
      window.location.replace('/dashboard.html');
    } catch (error) {
      setMessageKind('error'); setMessage(error.message || 'Google sign-in failed. Please try again.');
    } finally { setLoading(false); }
  };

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
        <div className="form-heading"><p className="form-kicker">GOOGLE ACCESS <span>✳</span></p><h2 id="form-title">WELCOME<br/>TO UniChat.</h2><p className="form-copy">Use one Google account to join your campus community and pick up where you left off.</p></div>
        <div ref={googleButtonContainerRef} className={`google-login ${loading ? 'is-loading' : ''}`}>
          {googleReady
            ? <GoogleLogin onSuccess={handleGoogleSuccess} onError={() => { setMessageKind('error'); setMessage('Google sign-in was canceled or could not be opened. Please try again.'); }} text="continue_with" shape="rectangular" theme="outline" size="large" width={String(googleButtonWidth)} />
            : <button className="google-unconfigured" type="button" disabled>Continue with Google</button>}
        </div>
        {!googleReady && <p className="auth-message" data-kind="error" role="status">Google sign-in needs a client ID in the frontend and backend environment files.</p>}
        {loading && <p className="auth-progress" role="status">Securely checking your Google account…</p>}
        {message && !loading && <p className="auth-message" data-kind={messageKind} role="status" aria-live="polite">{message}</p>}
        <p className="google-note">New and returning users use the same secure sign-in.</p>
        <small className="privacy-note">UniChat receives your verified email, name, and profile picture. Your Google password is never shared with UniChat.</small>
      </section>
    </main>
    <footer className="auth-footer"><span>UNI<span>CHAT</span></span><span>YOUR CAMPUS. YOUR PEOPLE. YOUR CONVERSATIONS.</span><Link to="/">HOME ↗</Link></footer>
  </div>;
}

export default function AuthPage() {
  return googleClientId
    ? <GoogleOAuthProvider clientId={googleClientId}><AuthContent googleReady/></GoogleOAuthProvider>
    : <AuthContent googleReady={false}/>;
}
