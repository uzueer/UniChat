import { useEffect, useRef, useState } from 'react';
import Link from '../components/RouteLink.jsx';
import '../styles/landing.css';

export default function LandingPage() {
  const [menuOpen, setMenuOpen] = useState(false);
  const cardsRef = useRef(null);

  useEffect(() => {
    const nodes = [...document.querySelectorAll('.reveal')];
    if (!('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      nodes.forEach((node) => node.classList.add('is-visible'));
      return;
    }
    const observer = new IntersectionObserver((entries) => entries.forEach((entry) => {
      if (entry.isIntersecting) { entry.target.classList.add('is-visible'); observer.unobserve(entry.target); }
    }), { threshold: 0.14 });
    nodes.forEach((node) => observer.observe(node));
    return () => observer.disconnect();
  }, []);

  const scrollCards = (direction) => cardsRef.current?.scrollBy({
    left: direction * Math.min(cardsRef.current.clientWidth * 0.78, 520), behavior: 'smooth',
  });

  return <div className="landing-page">
    <header className="site-header">
      <Link className="wordmark" to="/" aria-label="UniChat home">UNI<span>CHAT</span><i>®</i></Link>
      <button className="menu-toggle" aria-expanded={menuOpen} aria-controls="main-nav" aria-label={menuOpen ? 'Close navigation' : 'Open navigation'} onClick={() => setMenuOpen((open) => !open)}><span/><span/></button>
      <nav id="main-nav" className={`main-nav${menuOpen ? ' is-open' : ''}`} aria-label="Main navigation">
        <a className="nav-current" href="#top" onClick={() => setMenuOpen(false)}>Home</a>
        <a href="#how-it-works" onClick={() => setMenuOpen(false)}>Features</a>
        <a href="#community" onClick={() => setMenuOpen(false)}>Community</a>
        <a href="#about" onClick={() => setMenuOpen(false)}>About</a>
      </nav>
      <div className="header-actions">
        <Link className="button button-small button-header" to="/auth.html">Get started <span>↗</span></Link>
      </div>
    </header>

    <main id="top">
      <section className="hero section-shell">
        <div className="hero-copy">
          <p className="eyebrow reveal">A little closer to campus <span className="eyebrow-dot"/></p>
          <h1 className="hero-title"><span className="line"><span>CONNECT.</span></span><span className="line"><span>CHAT.</span></span><span className="line"><span><em>BELONG.</em></span></span></h1>
          <p className="hero-description reveal">Meet, chat, and be part of your university community. UniChat brings students together — from random conversations to campus-wide discussions and live audio rooms.</p>
          <div className="hero-actions reveal"><Link className="button" to="/auth.html">Join the conversation <span>↗</span></Link><a className="text-link" href="#how-it-works">Get the feel <span>↓</span></a></div>
          <div className="hero-proof reveal"><div className="avatar-stack" aria-hidden="true"><b>U</b><b>C</b><b>+</b></div><span>Made for campus life.<br/><strong>Better together.</strong></span></div>
        </div>
        <div className="hero-art reveal">
          <span className="hero-sunburst" aria-hidden="true">✳</span>
          <span className="hero-cloud" aria-hidden="true"/>
          <img className="hero-illustration" src="/images/unichat-students.webp" alt="A student smiling and waving during a video chat, with a laptop and campus books"/>
          <div className="hero-profile hero-profile-one" aria-hidden="true"><span>A</span><i/></div>
          <div className="hero-profile hero-profile-two" aria-hidden="true"><span>S</span><i/></div>
          <div className="hero-video-widget" aria-hidden="true"><div className="widget-dots"><i/><i/><i/></div><div className="widget-people"><span>U</span><span>C</span></div><div className="widget-controls"><i>◖</i><i>▣</i><b>●</b></div></div>
          <div className="hero-random-widget" aria-hidden="true"><span className="random-icon">↗</span><div><strong>Random Chat</strong><small><i/> You’re now chatting!</small></div><p>Which dept? •••</p><span className="random-reply">CSE ‘27! You?</span></div>
          <div className="hero-live-widget" aria-hidden="true"><div className="live-wave"><i/><i/><i/><i/><i/></div><div><strong>Live Room <b/></strong><span>♧ &nbsp;24 listening</span></div><div className="live-listeners"><i>U</i><i>C</i><i>A</i><b>+21</b></div></div>
          <div className="hero-chat-bubble" aria-hidden="true">•••</div>
          <div className="hero-feed-widget" aria-hidden="true"><span className="feed-widget-icon">▣</span><div><strong>Campus Feed ↗</strong><span>New discussion: Best places to study on campus?</span></div></div>
          <span className="hero-scribble" aria-hidden="true">〰</span>
        </div>
        <a className="scroll-cue" href="#how-it-works" aria-label="Scroll to explore">SCROLL A LITTLE <span>↓</span></a>
      </section>

      <section className="ticker" aria-label="UniChat highlights"><div className="ticker-track" aria-hidden="true"><span>GOOD CONVERSATIONS LIVE HERE</span><b>✳</b><span>YOUR CAMPUS, CONNECTED</span><b>✳</b><span>MEET SOMEONE NEW</span><b>✳</b><span>GOOD CONVERSATIONS LIVE HERE</span><b>✳</b><span>YOUR CAMPUS, CONNECTED</span><b>✳</b><span>MEET SOMEONE NEW</span><b>✳</b></div></section>

      <section className="intro section-shell" id="how-it-works"><div className="section-kicker reveal"><span>01 / THE GOOD STUFF</span><span className="kicker-line"/><span>MADE FOR STUDENTS</span></div><div className="intro-grid"><h2 className="display-heading reveal">CAMPUS IS<br/>BETTER <em>TOGETHER.</em></h2><p className="intro-copy reveal">UniChat keeps it simple: say hi to another student, or jump into the conversation happening across your university. No endless setup. Just people, ideas, and a reason to stay a little longer.</p></div></section>

      <section className="feature feature-random section-shell" id="random-chat"><div className="feature-copy reveal"><p className="eyebrow">FEATURE 01 <span className="eyebrow-dot"/> RANDOM CHAT</p><h2 className="display-heading">ONE HELLO.<br/><em>WHO KNOWS?</em></h2><p>Get paired with another student who’s around right now. Keep it light, talk face to face, share a thought, then carry on with your day.</p></div><div className="chat-mock reveal" aria-label="Illustration of a video chat interface"><div className="mock-top"><span className="mock-brand">UNI<span>CHAT</span></span><span className="live-pill"><i/> IN THE MIX</span></div><div className="mock-video"><img src="/images/unichat-students.webp" alt=""/><div className="video-self"><span>YOU</span><b>☺</b></div><span className="video-caption">Someone from your campus</span><span className="video-spark">✳</span></div><div className="mock-controls"><span>◉</span><span>◖</span><button type="button" aria-label="Preview next student">NEXT STUDENT ↗</button></div><div className="mock-note">A fresh conversation is around the corner.</div></div><span className="feature-number" aria-hidden="true">01</span></section>

      <section className="community-section" id="community"><div className="section-shell community-inner"><div className="section-kicker reveal"><span>02 / THE CAMPUS CHATTER</span><span className="kicker-line"/><span>ONE BIG COMMUNITY</span></div><div className="community-grid"><div className="community-copy reveal"><p className="eyebrow">FEATURE 02 <span className="eyebrow-dot"/> COMMUNITY</p><h2 className="display-heading">THE GROUP<br/>CHAT YOUR<br/><em>CAMPUS NEEDS.</em></h2><p>One university-wide feed for the questions, ideas, and little wins worth sharing. And when a topic deserves a voice, gather in a live audio Space.</p><Link className="button button-dark" to="/community.html">Open the campus board <span>↗</span></Link></div><div className="feed-mock reveal" id="community-preview" aria-label="Preview of the UniChat community feed"><div className="feed-head"><span>THE CAMPUS BOARD</span><span className="feed-live"><i/> ALL STUDENTS</span></div><div className="feed-post"><div className="post-person"><span className="post-avatar avatar-yellow">M</span><span><b>Maya R.</b><small>just now · campus life</small></span><span className="post-more">•••</span></div><p>Anyone else finding the best study spots before finals? I’ve got a tiny window-seat spot to trade 👀</p><div className="post-actions"><span>♡ &nbsp; 24</span><span>↩ &nbsp; 8 replies</span><span>↗ &nbsp; Share</span></div></div><div className="space-card"><div className="space-icon">◖))</div><div><small>LIVE AUDIO SPACE</small><b>Study break check-in</b><span>12 listening · 3 speaking</span></div><button type="button" aria-label="Preview live audio room">JOIN ↗</button></div><div className="feed-bottom"><span>ONE CAMPUS. LOTS TO TALK ABOUT.</span><span>✳</span></div></div></div><span className="community-doodle" aria-hidden="true">✳</span></div></section>

      <section className="cards-section section-shell" aria-labelledby="cards-heading"><div className="section-kicker reveal"><span>03 / YOUR NEW TAB</span><span className="kicker-line"/><span>TAKE A LOOK AROUND</span></div><div className="cards-heading-row"><h2 id="cards-heading" className="display-heading reveal">A CAMPUS FULL<br/>OF <em>POSSIBILITY.</em></h2><div className="scroll-buttons"><button type="button" onClick={() => scrollCards(-1)} aria-label="Scroll cards left">←</button><button type="button" onClick={() => scrollCards(1)} aria-label="Scroll cards right">→</button></div></div><div className="cards-viewport" ref={cardsRef} tabIndex="0" aria-label="Explore UniChat features"><div className="feature-cards"><article className="mini-card card-pink"><div className="mini-number">01</div><div className="mini-illustration mini-chat" aria-hidden="true"><span>HEY!</span><span>✳</span></div><h3>MEET<br/>SOMEONE.</h3><p>A random chat can turn a quiet afternoon around.</p><Link to="/auth.html" aria-label="Create a UniChat account">↗</Link></article><article className="mini-card card-blue"><div className="mini-number">02</div><div className="mini-illustration mini-feed" aria-hidden="true"><i/><i/><i/><b>♥</b></div><h3>JOIN THE<br/>CONVERSATION.</h3><p>One campus feed. All the thoughts worth sharing.</p><Link to="/community.html" aria-label="Open the community feed">↗</Link></article><article className="mini-card card-yellow"><div className="mini-number">03</div><div className="mini-illustration mini-space" aria-hidden="true"><span>◖</span><span>◖</span><span>◖</span><b>LIVE</b></div><h3>GIVE IT<br/>A VOICE.</h3><p>Drop into an audio Space and hear what’s up.</p><Link to="/auth.html" aria-label="Join UniChat">↗</Link></article><article className="mini-card card-green"><div className="mini-number">04</div><div className="mini-illustration mini-wave" aria-hidden="true">〰</div><h3>MAKE IT<br/>YOUR PLACE.</h3><p>Show up as yourself. Your people are here.</p><Link to="#top" aria-label="Back to UniChat home">↗</Link></article></div></div><p className="scroll-hint">SWIPE OR SCROLL TO KEEP EXPLORING <span>→</span></p></section>

      <section className="final-cta"><div className="cta-inner section-shell"><div className="cta-star" aria-hidden="true">✳</div><p className="eyebrow reveal">YOUR CAMPUS IS RIGHT HERE</p><h2 className="display-heading reveal">COME SAY<br/><em>HEY.</em></h2><p className="reveal">Your next good conversation could start with one little click.</p><Link className="button reveal" to="/auth.html">Join UniChat <span>↗</span></Link><span className="cta-smiley" aria-hidden="true">☺</span></div></section>
    </main>
    <footer className="site-footer" id="about"><Link className="wordmark" to="/">UNI<span>CHAT</span><i>®</i></Link><p>Your campus. Your people. Your conversations.</p><div><a href="#random-chat">Random chat ↑</a><a href="#community">Community ↑</a></div><small>© 2026 UNICHAT · MADE FOR CAMPUS LIFE</small></footer>
  </div>;
}
