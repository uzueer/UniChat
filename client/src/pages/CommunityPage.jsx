import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import '../styles/community.css';

const tokenKey = 'unichat_access_token';
const token = localStorage.getItem(tokenKey);
const apiBase = ['localhost', '127.0.0.1'].includes(window.location.hostname) ? 'http://localhost:8000' : '';
const initials = (name) => name?.trim().split(/\s+/).slice(0, 2).map((part) => part[0] || '').join('').toUpperCase() || 'U';
const prettyDate = (value) => {
  const elapsed = Date.now() - new Date(value).getTime();
  if (elapsed >= 0 && elapsed < 60_000) return 'just now';
  if (elapsed < 60 * 60_000) return `${Math.floor(elapsed / 60_000)}m ago`;
  if (elapsed < 24 * 60 * 60_000) return `${Math.floor(elapsed / 3_600_000)}h ago`;
  return new Date(value).toLocaleDateString([], { month: 'short', day: 'numeric' });
};

async function api(path, options = {}) {
  const headers = { Authorization: `Bearer ${token}`, ...options.headers };
  if (options.body && !(options.body instanceof FormData)) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${apiBase}${path}`, { ...options, headers });
  const payload = await response.json().catch(() => ({}));
  if (response.status === 401) { localStorage.removeItem(tokenKey); window.location.replace('/auth.html'); }
  if (!response.ok) throw new Error(payload.error || 'Could not complete that request.');
  return payload;
}

function Avatar({ name, image, className = 'post-avatar' }) {
  return <span className={className} aria-hidden="true">{image ? <img className="post-avatar-image" src={image} alt=""/> : initials(name)}</span>;
}

function CommunityHeader({ user, onLogout }) {
  const avatar = initials(user?.displayName);
  return <header className="community-header">
    <a className="wordmark" href="/dashboard.html" aria-label="UniChat home">UNI<span>CHAT</span><i>®</i></a>
    <nav className="desktop-nav" aria-label="Main navigation"><a href="/dashboard.html">Home</a><a href="/random-chat.html">Random Chat <span>⤨</span></a><a className="active" href="/community.html" aria-current="page">Community</a><a href="#messages" aria-disabled="true" title="Direct messages are not available yet">Messages</a></nav>
    <div className="account-tools"><button className="icon-button notification-button" type="button" aria-label="Notifications are not available yet" disabled><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></svg></button><span className="profile-avatar">{avatar}</span><button className="logout-button" type="button" onClick={onLogout}>Log out</button></div>
  </header>;
}

function PostCard({ post, onLike, onReply, onToast, replies, replyPage, onLoadReplies, busyLike }) {
  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const liked = Boolean(post.likedByMe);
  const replyCountText = post.replyCount === 1 ? 'comment' : 'comments';

  const submitReply = async (event) => {
    event.preventDefault();
    const content = draft.trim();
    if (!content) return;
    setSending(true);
    try { await onReply(post.id, content); setDraft(''); }
    finally { setSending(false); }
  };

  return <article className="post-card" data-post-id={post.id}>
    <div className="post-meta"><Avatar name={post.author.displayName} image={post.author.avatar}/><div className="post-author"><strong>{post.author.displayName}</strong><time className="post-subline" dateTime={post.createdAt}>Student · {prettyDate(post.createdAt)}</time></div><span className="post-badge">Campus post</span></div>
    <p className="post-content">{post.content}</p>
    <div className="post-actions"><button className={`like-button${liked ? ' liked' : ''}`} type="button" aria-pressed={liked} aria-label={`${liked ? 'Unlike' : 'Like'} post, ${post.likeCount} likes`} disabled={busyLike} onClick={() => onLike(post.id)}>↑ {post.likeCount}</button><button className="reply-toggle" type="button" aria-expanded={expanded} onClick={() => { setExpanded((open) => !open); if (!expanded && !replies) onLoadReplies(post.id, 1); }}>▢ {expanded ? 'Hide' : post.replyCount} {replyCountText}</button><button className="save-button" type="button" title="Saved posts are not available yet" disabled>♧</button><button className="share-button" type="button" aria-label="Share post" onClick={async () => { const url = `${location.origin}/community.html#${encodeURIComponent(post.id)}`; try { if (navigator.share) await navigator.share({ title: 'Campus conversation', text: post.content, url }); else if (navigator.clipboard) { await navigator.clipboard.writeText(url); onToast('Post link copied.'); } else onToast('Sharing is not supported in this browser.'); } catch (error) { if (error.name !== 'AbortError') onToast('Could not share this post.'); } }}>↗</button></div>
    {expanded && <div className="reply-panel"><div className="reply-list">{replies?.length ? replies.map((reply) => <div className="reply-item" key={reply.id}><Avatar name={reply.author.displayName} className="reply-avatar"/><div className="reply-body"><div className="reply-meta"><strong>{reply.author.displayName}</strong><time dateTime={reply.createdAt}>{prettyDate(reply.createdAt)}</time></div><div className="reply-content">{reply.content}</div></div></div>) : <p className="reply-empty">{replies ? 'Be the first to reply.' : 'Loading replies…'}</p>}</div>{replyPage?.hasMore && <button className="reply-load" type="button" onClick={() => onLoadReplies(post.id, replyPage.page + 1)}>Load more replies ↓</button>}<form className="reply-form" onSubmit={submitReply}><textarea maxLength={800} placeholder="Write a reply…" aria-label="Write a reply" value={draft} onChange={(event) => setDraft(event.target.value)}/><button type="submit" disabled={sending || !draft.trim()}>Reply ↗</button></form></div>}
  </article>;
}

export default function CommunityPage() {
  const [user, setUser] = useState(null);
  const [posts, setPosts] = useState([]);
  const postsRef = useRef(posts);
  postsRef.current = posts;
  const socketRef = useRef(null);
  const [filter, setFilter] = useState('latest');
  const [status, setStatus] = useState('Loading the campus conversation…');
  const [error, setError] = useState('');
  const [draft, setDraft] = useState('');
  const [posting, setPosting] = useState(false);
  const [toast, setToast] = useState('');
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [busyLike, setBusyLike] = useState({});
  const [replies, setReplies] = useState({});
  const [replyPages, setReplyPages] = useState({});
  const toastTimer = useRef();
  const composerRef = useRef(null);

  const notify = useCallback((text) => {
    setToast(text);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 3400);
  }, []);
  const mergePost = useCallback((incoming) => {
    setPosts((current) => {
      const byId = new Map(current.map((post) => [post.id, post]));
      byId.set(incoming.id, { ...byId.get(incoming.id), ...incoming });
      return [...byId.values()].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    });
  }, []);

  const loadPosts = useCallback(async (nextPage = 1) => {
    setLoadingMore(true); setError('');
    if (nextPage === 1) setStatus('Loading the campus conversation…');
    try {
      const result = await api(`/community/posts?page=${nextPage}&limit=20`);
      setPosts((current) => {
        const byId = new Map(current.map((post) => [post.id, post]));
        for (const post of result.posts) byId.set(post.id, { ...byId.get(post.id), ...post });
        return [...byId.values()].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
      });
      setPage(result.page); setHasMore(result.hasMore); setStatus(result.posts.length ? '' : 'No posts yet. Start the conversation with your campus.');
    } catch (reason) { setError(reason.message); setStatus(''); }
    finally { setLoadingMore(false); }
  }, []);

  useEffect(() => {
    if (!token) { window.location.replace('/auth.html'); return undefined; }
    let active = true;
    api('/auth/me').then((result) => {
      if (!active) return;
      setUser(result.user);
      const socket = io(apiBase || '/', { auth: { token } });
      socketRef.current = socket;
      socket.on('connect_error', () => notify('Live updates are reconnecting. You can still refresh the feed.'));
      socket.on('community:post-created', mergePost);
      socket.on('community:reply-created', (reply) => {
        if (!reply.author) return;
        setPosts((current) => current.map((post) => post.id === reply.postId ? { ...post, replyCount: Math.max(post.replyCount, reply.replyCount || 0) } : post));
      setReplies((current) => current[reply.postId] ? { ...current, [reply.postId]: [...current[reply.postId].filter((item) => item.id !== reply.id), reply] } : current);
      });
      socket.on('community:reaction-updated', (reaction) => setPosts((current) => current.map((post) => post.id === reaction.postId ? { ...post, likeCount: reaction.likeCount, likedByMe: reaction.userId === result.user.id ? reaction.liked : post.likedByMe } : post)));
      void loadPosts();
    }).catch((reason) => { if (active) setError(reason.message || 'Could not open the campus feed.'); });
    return () => { active = false; socketRef.current?.disconnect(); clearTimeout(toastTimer.current); };
  }, [loadPosts, mergePost, notify]);

  const loadReplies = async (postId, nextPage = 1) => {
    try {
      const result = await api(`/community/posts/${postId}/replies?page=${nextPage}&limit=20`);
      setReplies((current) => ({ ...current, [postId]: nextPage === 1 ? result.replies : [...(current[postId] || []), ...result.replies] }));
      setReplyPages((current) => ({ ...current, [postId]: { page: result.page, hasMore: result.hasMore } }));
    } catch (reason) { notify(reason.message); }
  };

  const toggleLike = async (postId) => {
    const post = postsRef.current.find((item) => item.id === postId);
    if (!post || busyLike[postId]) return;
    setBusyLike((current) => ({ ...current, [postId]: true }));
    try {
      const result = await api(`/community/posts/${postId}/like`, { method: post.likedByMe ? 'DELETE' : 'PUT' });
      setPosts((current) => current.map((item) => item.id === postId ? { ...item, likeCount: result.likeCount, likedByMe: result.likedByMe } : item));
    } catch (reason) { notify(reason.message); }
    finally { setBusyLike((current) => ({ ...current, [postId]: false })); }
  };

  const createReply = async (postId, content) => {
    try {
      const result = await api(`/community/posts/${postId}/replies`, { method: 'POST', body: JSON.stringify({ content }) });
      const reply = result.reply;
      setPosts((current) => current.map((post) => post.id === postId ? { ...post, replyCount: Math.max(post.replyCount, reply.replyCount || 0) } : post));
      setReplies((current) => ({ ...current, [postId]: [...(current[postId] || []).filter((item) => item.id !== reply.id), reply] }));
      notify('Reply added to the conversation.');
    } catch (reason) { notify(reason.message); throw reason; }
  };

  const createPost = async (event) => {
    event.preventDefault();
    const content = draft.trim();
    if (!content || posting) return;
    setPosting(true);
    try {
      const result = await api('/community/posts', { method: 'POST', body: JSON.stringify({ content }) });
      mergePost(result.post); setDraft(''); setStatus(''); notify('Your post is on the campus board.');
    } catch (reason) { notify(reason.message); }
    finally { setPosting(false); }
  };
  const logout = async () => {
    try { await api('/auth/logout', { method: 'POST' }); } catch { /* Clear the browser session even if the API is offline. */ }
    socketRef.current?.disconnect(); localStorage.removeItem(tokenKey); window.location.replace('/auth.html');
  };
  const visiblePosts = useMemo(() => {
    const ordered = [...posts].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    if (filter === 'trending') ordered.sort((a, b) => b.likeCount - a.likeCount || new Date(b.createdAt) - new Date(a.createdAt));
    if (filter === 'mine') return ordered.filter((post) => post.author.id === user?.id);
    return ordered;
  }, [posts, filter, user]);
  const topics = useMemo(() => {
    const counts = new Map();
    posts.forEach((post) => (post.content.match(/#[\p{L}\p{N}_]{2,}/gu) || []).forEach((tag) => {
      const key = tag.toLowerCase(); const item = counts.get(key) || { tag, count: 0 }; item.count += 1; counts.set(key, item);
    }));
    return [...counts.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag)).slice(0, 5);
  }, [posts]);

  const filters = ['latest', 'trending', 'following'];
  const setActiveFilter = (value) => { if (value !== 'following') { setFilter(value); setError(''); } };
  const addEmoji = () => {
    const input = composerRef.current;
    const start = input?.selectionStart ?? draft.length;
    const end = input?.selectionEnd ?? draft.length;
    const next = `${draft.slice(0, start)}🙂${draft.slice(end)}`;
    setDraft(next);
    requestAnimationFrame(() => { input?.focus(); input?.setSelectionRange(start + 2, start + 2); });
  };

  return <div className="community-page">
    <CommunityHeader user={user} onLogout={logout}/>
    <main className="community-layout">
      <aside className="left-sidebar" aria-label="Community navigation"><nav className="side-menu"><a className={filter === 'latest' ? 'selected' : ''} href="/community.html"><span>⌂</span>Explore</a><button className={filter === 'trending' ? 'selected' : ''} type="button" onClick={() => setActiveFilter('trending')}><span>↗</span>Trending</button><button className={filter === 'mine' ? 'selected' : ''} type="button" onClick={() => setActiveFilter('mine')}><span>▣</span>My Posts</button><button type="button" disabled title="Saved posts are not available yet"><span>♧</span>Saved</button></nav><div className="interest-block"><h2>Interests</h2><p>Placements · Academics · Projects · Events · Sports · General</p><small>Topic filters will appear as campus posts add hashtags.</small></div><a className="meet-card" href="/random-chat.html"><span className="meet-icon">⤨</span><strong>Meet<br/>someone<br/>new</strong><small>Random one-to-one student chat.</small><span className="meet-arrow">↗</span></a></aside>
      <section className="feed-column" aria-label="University community feed"><div className="hero-title"><span className="starburst">✳</span><h1>CAMPUS <em>CONVERSATIONS.</em></h1><p>One campus. A thousand perspectives. What’s on your mind?</p></div>
        <form className="composer" onSubmit={createPost}><div className="composer-top"><Avatar name={user?.displayName} className="composer-avatar"/><label className="sr-only" htmlFor="post-content">Write a community post</label><textarea ref={composerRef} id="post-content" maxLength={1200} placeholder="What’s happening on campus?" required value={draft} onChange={(event) => setDraft(event.target.value)}/></div><div className="composer-footer"><div className="composer-tools"><button type="button" disabled title="Image posts are not supported yet" aria-label="Add image">▧</button><button type="button" disabled title="Polls are not supported yet" aria-label="Create a poll">▥</button><button id="emoji-button" type="button" aria-label="Add a smile emoji" onClick={addEmoji}>☺</button><span>{draft.length} / 1200</span></div><button className="post-submit" type="submit" disabled={posting || !draft.trim()}>Post to campus <span>➜</span></button></div></form>
        <div className="feed-tabs" role="tablist" aria-label="Feed order">{filters.map((item) => <button key={item} className={filter === item ? 'active' : ''} type="button" role="tab" aria-selected={filter === item} disabled={item === 'following'} title={item === 'following' ? 'Following feeds are not available yet' : undefined} onClick={() => setActiveFilter(item)}>{item[0].toUpperCase() + item.slice(1)}</button>)}</div>
        {status && <div className="feed-status" role="status">{status}</div>}{error && <div className="feed-status error" role="alert">{error} <button className="feed-retry" type="button" onClick={() => void loadPosts()}>Try again ↻</button></div>}
        <div className="post-list">{visiblePosts.map((post) => <PostCard key={post.id} post={post} onLike={toggleLike} onReply={createReply} onToast={notify} replies={replies[post.id]} replyPage={replyPages[post.id]} onLoadReplies={loadReplies} busyLike={Boolean(busyLike[post.id])}/>)}</div>
        {!status && !visiblePosts.length && <div className="feed-status">{filter === 'mine' ? 'You haven’t posted yet. Start the conversation above.' : 'No posts yet. Start the conversation with your campus.'}</div>}
        {hasMore && <button className="load-more" type="button" disabled={loadingMore} onClick={() => void loadPosts(page + 1)}>{loadingMore ? 'Loading…' : 'Load more posts ↓'}</button>}
      </section>
      <aside className="right-sidebar" aria-label="Campus activity"><section className="side-card trending-card"><h2>Trending on Campus <span>⚡</span></h2><div className="trending-topics">{topics.length ? topics.map((topic) => <div className="topic-row" key={topic.tag}><span>{topic.tag}</span><small>{topic.count} {topic.count === 1 ? 'post' : 'posts'} loaded</small></div>) : <p>Add a #topic to a post to surface it here.</p>}</div></section><section className="side-card rooms-card"><div className="rooms-heading"><h2>Live Campus Rooms</h2><span className="coming-badge">COMING SOON</span></div><p>Audio rooms aren’t available yet. Keep the conversation going in the feed.</p><button type="button" disabled>Start a room <span>＋</span></button></section><section className="side-card active-card"><div className="active-heading"><h2>Active on Campus</h2><span>Presence unavailable</span></div><p>Live student activity isn’t available yet.</p></section></aside>
    </main>
    <nav className="mobile-nav" aria-label="Mobile navigation"><a href="/dashboard.html"><span>⌂</span><small>Home</small></a><a href="/random-chat.html"><span>⌕</span><small>Discover</small></a><a className="active" href="/community.html" aria-current="page"><span>♧</span><small>Community</small></a><a href="#messages" aria-disabled="true" title="Messages are not available yet"><span>▱</span><small>Messages</small></a></nav>
    {toast && <p className="toast visible" role="status" aria-live="polite">{toast}</p>}
  </div>;
}
