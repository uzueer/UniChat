import { useEffect, useState } from 'react';
import '../styles/dashboard.css';

const tokenKey = 'unichat_access_token';
const apiBase = ['localhost', '127.0.0.1'].includes(window.location.hostname) ? 'http://localhost:8000' : '';
const initials = (name) => name?.trim().split(/\s+/).slice(0, 2).map((part) => part[0] || '').join('').toUpperCase() || 'U';

export default function DashboardPage() {
  const [user, setUser] = useState(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const token = localStorage.getItem(tokenKey);
    if (!token) { window.location.replace('/auth.html'); return; }
    let active = true;
    fetch(`${apiBase}/auth/me`, { headers: { Authorization: `Bearer ${token}` } })
      .then(async (response) => {
        const payload = await response.json().catch(() => ({}));
        if (response.status === 401) {
          localStorage.removeItem(tokenKey);
          window.location.replace('/auth.html');
          throw new Error('Your session expired. Please sign in again.');
        }
        if (!response.ok) throw new Error(payload.error || 'Could not load your profile.');
        return payload;
      })
      .then((payload) => { if (active) setUser(payload.user); })
      .catch((reason) => { if (active) setError(reason.message); });
    return () => { active = false; };
  }, []);

  const logout = async () => {
    const token = localStorage.getItem(tokenKey);
    try { await fetch(`${apiBase}/auth/logout`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } }); } catch { /* Clear the local session if the API is offline. */ }
    localStorage.removeItem(tokenKey);
    window.location.replace('/auth.html');
  };
  const avatar = user?.avatar;
  const avatarContent = avatar ? <img src={avatar} alt=""/> : initials(user?.displayName);

  return <div className="dashboard-page">
    <header className="dashboard-header">
      <a className="wordmark" href="/dashboard.html" aria-label="UniChat home">UNI<span>CHAT</span><i>®</i></a>
      <nav className="desktop-nav" aria-label="Main navigation"><a className="active" href="/dashboard.html" aria-current="page">Home</a><a href="/random-chat.html">Discover</a><a href="/community.html">Community</a></nav>
      <div className="header-tools"><span className="online-pill"><i/> ONLINE</span><button className="logout-button" type="button" onClick={logout}>Log out</button></div>
      <div className="mobile-tools">
        <button className="notification-button" type="button" aria-label="Notifications are not available yet" disabled><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></svg></button>
        <button id="profile-menu-button" className="profile-avatar" type="button" aria-label={user ? `Your account, ${user.displayName}` : 'Your account'} aria-expanded={menuOpen} aria-controls="mobile-account-menu" onClick={() => setMenuOpen((open) => !open)}>{avatarContent}</button>
      </div>
    </header>
    {menuOpen && <div id="mobile-account-menu" className="mobile-account-menu"><strong>{user?.displayName || 'Student'}</strong><button type="button" onClick={logout}>Log out</button></div>}

    <main className="dashboard-main">
      <section className="hero" aria-labelledby="hero-title"><div className="hero-copy"><p className="eyebrow"><i/> YOUR CAMPUS. YOUR PEOPLE.</p><h1 id="hero-title">GOOD PEOPLE.<br/><em>GREAT CONVERSATIONS.</em></h1><p className="hero-description">Your university is bigger than your classroom. Go meet someone.</p></div><span className="hero-starburst" aria-hidden="true">✳</span><span className="dot-pattern dots-hero" aria-hidden="true"/></section>
      <section className="action-grid" aria-label="Ways to connect">
        <a className="action-card meet-card" href="/random-chat.html"><svg className="action-icon shuffle-icon" viewBox="0 0 32 32" aria-hidden="true"><path d="M4 8h4c8 0 8 16 16 16h4m0 0-5-5m5 5-5 5M4 24h4c3 0 4-3 6-7s3-9 8-9h6m0 0-5-5m5 5-5 5"/></svg><h2>MEET SOMEONE NEW</h2><p>Random one-to-one student chat.</p><span className="card-arrow" aria-hidden="true">↗</span></a>
        <a className="action-card community-card" href="/community.html"><svg className="action-icon chat-icon" viewBox="0 0 40 40" aria-hidden="true"><path d="M5 7h23a4 4 0 0 1 4 4v14a4 4 0 0 1-4 4h-8l-8 7v-7H5a4 4 0 0 1-4-4V11a4 4 0 0 1 4-4Z"/><path d="M15 7V4a3 3 0 0 1 3-3h17a3 3 0 0 1 3 3v15a3 3 0 0 1-3 3h-3"/></svg><h2>CAMPUS BOARD</h2><p>What’s happening around campus?</p><span className="card-arrow" aria-hidden="true">↗</span></a>
      </section>
      <section className="people-section" aria-labelledby="people-title"><div className="section-heading"><h2 id="people-title">PEOPLE AROUND YOU</h2><a href="/community.html">See everyone <span aria-hidden="true">→</span></a></div><div className="people-list">{user && <article className="person-card"><span className="person-avatar" aria-label={`${user.displayName}, currently online`}>{avatarContent}</span><span className="person-status"><i/> You’re online</span></article>}<p className="people-empty">Campus profiles will appear here as more students join UniChat.</p></div></section>
      <a className="rooms-card" href="/spaces.html" aria-labelledby="rooms-title"><div className="rooms-copy"><h2 id="rooms-title">LIVE CAMPUS ROOMS</h2><p>Join conversations, listen in or start your own room.</p></div><span className="rooms-status">● LIVE ROOMS</span><svg className="broadcast-icon" viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="3"/><path d="M16 16a11 11 0 0 0 0 16m16-16a11 11 0 0 1 0 16M10 10a20 20 0 0 0 0 28m28-28a20 20 0 0 1 0 28"/></svg></a>
      <p className="dashboard-status" role="status" aria-live="polite">{error}</p>
    </main>
    <nav className="mobile-nav" aria-label="Mobile navigation"><a className="active" href="/dashboard.html" aria-current="page"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-6v-7h-4v7H4a1 1 0 0 1-1-1z"/></svg><small>Home</small></a><a href="/random-chat.html"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></svg><small>Discover</small></a><a href="/community.html"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M20 8v6M17 11h6"/></svg><small>Community</small></a><a className="unavailable-link" href="#messages" aria-disabled="true" title="Messages are not available yet"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16v13H9l-5 4z"/></svg><small>Messages</small></a></nav>
  </div>;
}
