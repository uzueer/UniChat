import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import EmojiPicker from 'emoji-picker-react';
import { Avatar, AuthenticatedImage } from '../components/Avatar.jsx';
import ProfilePictureEditor from '../components/ProfilePictureEditor.jsx';
import StudentDirectory from '../components/StudentDirectory.jsx';
import { uploadFormData } from '../components/upload.js';
import '../styles/community.css';

const tokenKey = 'unichat_access_token';
const token = localStorage.getItem(tokenKey);
const apiBase = ['localhost', '127.0.0.1'].includes(window.location.hostname) ? 'http://localhost:8000' : '';
const characterSegments = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
const graphemes = (value) => characterSegments ? [...characterSegments.segment(value)].map((part) => part.segment) : Array.from(value);
const postCharacterLimit = 1200;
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

function CommunityHeader({ user, onLogout, onEditProfile }) {
  return <header className="community-header">
    <a className="wordmark" href="/dashboard.html" aria-label="UniChat home">UNI<span>CHAT</span><i>®</i></a>
    <nav className="desktop-nav" aria-label="Main navigation"><a href="/dashboard.html">Home</a><a href="/random-chat.html">Random Chat <span>⤨</span></a><a className="active" href="/community.html" aria-current="page">Community</a><a href="#messages" aria-disabled="true" title="Direct messages are not available yet">Messages</a></nav>
    <div className="account-tools"><button className="icon-button notification-button" type="button" aria-label="Notifications are not available yet" disabled><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></svg></button><button className="profile-avatar profile-avatar-button" type="button" onClick={onEditProfile} aria-label="Edit profile picture"><Avatar name={user?.displayName} image={user?.avatar} className="community-header-avatar" imageClassName="community-header-avatar-image"/></button><button className="logout-button" type="button" onClick={onLogout}>Log out</button></div>
  </header>;
}

function PollCard({ poll, onVote, busy }) {
  const [selected, setSelected] = useState('');
  const totalVotes = poll.totalVotes || 0;
  return <section className="community-poll" aria-label="Campus poll">
    <h3>{poll.question}</h3>
    <div className="community-poll-options">{poll.options.map((option) => {
      const percentage = totalVotes ? Math.round((option.votes / totalVotes) * 100) : 0;
      return poll.viewerVoted
        ? <div className="community-poll-result" key={option.id}><div className="community-poll-result-label"><span>{option.text}</span><strong>{percentage}% · {option.votes}</strong></div><span className="community-poll-bar"><i style={{ width: `${percentage}%` }}/></span></div>
        : <button key={option.id} type="button" className={`community-poll-option${selected === option.id ? ' selected' : ''}`} aria-pressed={selected === option.id} onClick={() => setSelected(option.id)}>{option.text}</button>;
    })}</div>
    {!poll.viewerVoted && <button type="button" className="community-poll-vote" disabled={!selected || busy} onClick={() => void onVote(selected)}>{busy ? 'Submitting…' : 'Vote'}</button>}
    <small>{totalVotes} {totalVotes === 1 ? 'vote' : 'votes'}{poll.viewerVoted ? ' · Results' : ''}</small>
  </section>;
}

function PostCard({ post, onLike, onReply, onToast, replies, replyPage, onLoadReplies, busyLike, onSave, onFollow, onOpenProfile, onPollVote, busyPoll, busySave, busyFollow }) {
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
    <div className="post-meta"><button type="button" className="author-avatar-button" onClick={() => onOpenProfile(post.author.id)} aria-label={`View ${post.author.displayName}'s profile`}><Avatar name={post.author.displayName} image={post.author.avatar}/></button><div className="post-author"><strong>{post.author.displayName}</strong><time className="post-subline" dateTime={post.createdAt}>Student · {prettyDate(post.createdAt)}</time></div>{post.author.id !== localStorage.getItem('unichat_user_id') && <button type="button" className={`post-follow${post.author.isFollowing ? ' following' : ''}`} disabled={busyFollow} onClick={() => onFollow(post.author.id, post.author.isFollowing)}>{busyFollow ? 'Updating…' : post.author.isFollowing ? 'Following' : 'Follow'}</button>}<span className="post-badge">Campus post</span></div>
    <p className="post-content">{post.content}</p>
    {post.image && <AuthenticatedImage className="community-post-image" src={post.image.url} alt={post.image.filename || 'Image shared in this post'}/>}
    {post.poll && <PollCard poll={post.poll} onVote={(optionId) => onPollVote(post.id, optionId)} busy={busyPoll}/>}
    <div className="post-actions"><button className={`like-button${liked ? ' liked' : ''}`} type="button" aria-pressed={liked} aria-label={`${liked ? 'Unlike' : 'Like'} post, ${post.likeCount} likes`} disabled={busyLike} onClick={() => onLike(post.id)}>↑ {post.likeCount}</button><button className="reply-toggle" type="button" aria-expanded={expanded} onClick={() => { setExpanded((open) => !open); if (!expanded && !replies) onLoadReplies(post.id, 1); }}>▢ {expanded ? 'Hide' : post.replyCount} {replyCountText}</button><button className={`save-button${post.savedByMe ? ' saved' : ''}`} type="button" title={post.savedByMe ? 'Remove from saved posts' : 'Save post'} aria-label={post.savedByMe ? 'Remove saved post' : 'Save post'} aria-pressed={Boolean(post.savedByMe)} disabled={busySave} onClick={() => onSave(post.id, post.savedByMe)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4.75A1.75 1.75 0 0 1 7.75 3h8.5A1.75 1.75 0 0 1 18 4.75V21l-6-3.7L6 21z"/></svg></button><button className="share-button" type="button" aria-label="Share post" onClick={async () => { const url = `${location.origin}/community.html#${encodeURIComponent(post.id)}`; try { if (navigator.share) await navigator.share({ title: 'Campus conversation', text: post.content, url }); else if (navigator.clipboard) { await navigator.clipboard.writeText(url); onToast('Post link copied.'); } else onToast('Sharing is not supported in this browser.'); } catch (error) { if (error.name !== 'AbortError') onToast('Could not share this post.'); } }}>↗</button></div>
    {expanded && <div className="reply-panel"><div className="reply-list">{replies?.length ? replies.map((reply) => <div className="reply-item" key={reply.id}><Avatar name={reply.author.displayName} image={reply.author.avatar} className="reply-avatar"/><div className="reply-body"><div className="reply-meta"><strong>{reply.author.displayName}</strong><time dateTime={reply.createdAt}>{prettyDate(reply.createdAt)}</time></div><div className="reply-content">{reply.content}</div></div></div>) : <p className="reply-empty">{replies ? 'Be the first to reply.' : 'Loading replies…'}</p>}</div>{replyPage?.hasMore && <button className="reply-load" type="button" onClick={() => onLoadReplies(post.id, replyPage.page + 1)}>Load more replies ↓</button>}<form className="reply-form" onSubmit={submitReply}><textarea maxLength={800} placeholder="Write a reply…" aria-label="Write a reply" value={draft} onChange={(event) => setDraft(event.target.value)}/><button type="submit" disabled={sending || !draft.trim()}>Reply ↗</button></form></div>}
  </article>;
}

export default function CommunityPage() {
  const [user, setUser] = useState(null);
  const [posts, setPosts] = useState([]);
  const postsRef = useRef(posts);
  postsRef.current = posts;
  const socketRef = useRef(null);
  const [filter, setFilter] = useState('latest');
  const filterRef = useRef(filter);
  filterRef.current = filter;
  const [status, setStatus] = useState('Loading the campus conversation…');
  const [error, setError] = useState('');
  const [draft, setDraft] = useState('');
  const draftSelectionRef = useRef({ start: 0, end: 0 });
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const [pollEditorOpen, setPollEditorOpen] = useState(false);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState(['', '']);
  const [postPoll, setPostPoll] = useState(null);
  const [busyPoll, setBusyPoll] = useState({});
  const [postImage, setPostImage] = useState(null);
  const [postImagePreview, setPostImagePreview] = useState('');
  const [uploadProgress, setUploadProgress] = useState(0);
  const [directoryOpen, setDirectoryOpen] = useState(false);
  const [profileEditorOpen, setProfileEditorOpen] = useState(false);
  const [studentProfile, setStudentProfile] = useState(null);
  const [posting, setPosting] = useState(false);
  const [toast, setToast] = useState('');
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [busyLike, setBusyLike] = useState({});
  const [busySave, setBusySave] = useState({});
  const [busyFollow, setBusyFollow] = useState({});
  const [replies, setReplies] = useState({});
  const [replyPages, setReplyPages] = useState({});
  const toastTimer = useRef();
  const composerRef = useRef(null);
  const imageInputRef = useRef(null);
  const emojiPickerRef = useRef(null);
  const pollEditorRef = useRef(null);
  useEffect(() => {
    if (!postImage) { setPostImagePreview(''); return undefined; }
    const preview = URL.createObjectURL(postImage);
    setPostImagePreview(preview);
    return () => URL.revokeObjectURL(preview);
  }, [postImage]);
  useEffect(() => {
    if (!emojiPickerOpen && !pollEditorOpen) return undefined;
    const closeOnOutside = (event) => {
      if (emojiPickerOpen && !emojiPickerRef.current?.contains(event.target)) setEmojiPickerOpen(false);
      if (pollEditorOpen && !pollEditorRef.current?.contains(event.target)) setPollEditorOpen(false);
    };
    const closeOnEscape = (event) => { if (event.key === 'Escape') { setEmojiPickerOpen(false); setPollEditorOpen(false); } };
    document.addEventListener('pointerdown', closeOnOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => { document.removeEventListener('pointerdown', closeOnOutside); document.removeEventListener('keydown', closeOnEscape); };
  }, [emojiPickerOpen, pollEditorOpen]);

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
      const feedPath = filter === 'following' ? '/community/posts/following' : filter === 'saved' ? '/community/posts/saved' : '/community/posts';
      const result = await api(`${feedPath}?page=${nextPage}&limit=20`);
      setPosts((current) => {
        const byId = new Map(current.map((post) => [post.id, post]));
        for (const post of result.posts) byId.set(post.id, { ...byId.get(post.id), ...post });
        return [...byId.values()].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
      });
      setPage(result.page); setHasMore(result.hasMore); setStatus(result.posts.length ? '' : filter === 'following' ? 'Your campus circle is just getting started. Follow students to see their conversations here.' : filter === 'saved' ? 'No saved posts yet. Bookmark conversations you want to revisit later.' : 'No posts yet. Start the conversation with your campus.');
    } catch (reason) { setError(reason.message); setStatus(''); }
    finally { setLoadingMore(false); }
  }, [filter]);
  const loadPostsRef = useRef(loadPosts);
  loadPostsRef.current = loadPosts;

  useEffect(() => {
    if (!token) { window.location.replace('/auth.html'); return undefined; }
    let active = true;
    api('/auth/me').then((result) => {
      if (!active) return;
      setUser(result.user);
      localStorage.setItem('unichat_user_id', result.user.id);
      const socket = io(apiBase || '/', { auth: { token } });
      socketRef.current = socket;
      socket.on('connect_error', () => notify('Live updates are reconnecting. You can still refresh the feed.'));
      socket.on('community:post-created', (post) => {
        if (filterRef.current === 'following') void loadPostsRef.current(1);
        else if (filterRef.current !== 'saved') mergePost(post);
      });
      socket.on('profile:updated', ({ userId, avatar }) => {
        setUser((current) => current?.id === userId ? { ...current, avatar } : current);
        setPosts((current) => current.map((post) => post.author.id === userId ? { ...post, author: { ...post.author, avatar } } : post));
        setReplies((current) => Object.fromEntries(Object.entries(current).map(([postId, items]) => [postId, items.map((reply) => reply.author.id === userId ? { ...reply, author: { ...reply.author, avatar } } : reply)])));
        setStudentProfile((current) => current?.student.id === userId ? { ...current, student: { ...current.student, avatar } } : current);
      });
      socket.on('community:follow-updated', ({ followerId, userId, isFollowing }) => {
        if (followerId === result.user.id) setPosts((current) => current.map((post) => post.author.id === userId ? { ...post, author: { ...post.author, isFollowing } } : post));
      });
      socket.on('community:reply-created', (reply) => {
        if (!reply.author) return;
        setPosts((current) => current.map((post) => post.id === reply.postId ? { ...post, replyCount: Math.max(post.replyCount, reply.replyCount || 0) } : post));
      setReplies((current) => current[reply.postId] ? { ...current, [reply.postId]: [...current[reply.postId].filter((item) => item.id !== reply.id), reply] } : current);
      });
      socket.on('community:reaction-updated', (reaction) => setPosts((current) => current.map((post) => post.id === reaction.postId ? { ...post, likeCount: reaction.likeCount, likedByMe: reaction.userId === result.user.id ? reaction.liked : post.likedByMe } : post)));
      socket.on('community:poll-updated', ({ postId, poll, userId }) => setPosts((current) => current.map((post) => post.id === postId && post.poll ? { ...post, poll: { ...poll, viewerVoted: userId === result.user.id || post.poll.viewerVoted } } : post)));
    }).catch((reason) => { if (active) setError(reason.message || 'Could not open the campus feed.'); });
    return () => { active = false; socketRef.current?.disconnect(); clearTimeout(toastTimer.current); };
  }, [mergePost, notify]);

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
    if ((!content && !postImage && !postPoll) || graphemes(content).length > postCharacterLimit || posting) return;
    setPosting(true);
    try {
      let result;
      if (postImage) {
        const form = new FormData(); form.append('content', content); form.append('image', postImage);
        if (postPoll) form.append('poll', JSON.stringify(postPoll));
        result = await uploadFormData('/community/posts', form, setUploadProgress);
      } else result = await api('/community/posts', { method: 'POST', body: JSON.stringify({ content, ...(postPoll ? { poll: postPoll } : {}) }) });
      mergePost(result.post); setDraft(''); setPostImage(null); setPostPoll(null); setUploadProgress(0); setStatus(''); notify('Your post is on the campus board.');
    } catch (reason) { setUploadProgress(0); notify(reason.message); }
    finally { setPosting(false); }
  };
  const votePoll = async (postId, optionId) => {
    if (busyPoll[postId]) return;
    setBusyPoll((current) => ({ ...current, [postId]: true }));
    try {
      const result = await api(`/community/posts/${postId}/poll/vote`, { method: 'PUT', body: JSON.stringify({ optionId }) });
      setPosts((current) => current.map((post) => post.id === postId ? { ...post, poll: result.post.poll } : post));
    } catch (reason) { notify(reason.message); }
    finally { setBusyPoll((current) => ({ ...current, [postId]: false })); }
  };
  const addPollToComposer = () => {
    const question = pollQuestion.trim();
    const options = pollOptions.map((option) => option.trim());
    if (!question) { notify('Enter a poll question.'); return; }
    if (options.length < 2 || options.some((option) => !option)) { notify('Add at least two non-empty poll options.'); return; }
    if (options.length > 6) { notify('Polls can have up to six options.'); return; }
    if (new Set(options.map((option) => option.toLocaleLowerCase())).size !== options.length) { notify('Poll options must be unique.'); return; }
    if (graphemes(question).length > 240 || options.some((option) => graphemes(option).length > 100)) { notify('Poll questions are limited to 240 characters and options to 100.'); return; }
    setPostPoll({ question, options }); setPollEditorOpen(false); setPollQuestion(''); setPollOptions(['', '']);
  };
  const toggleSave = async (postId, saved) => {
    if (busySave[postId]) return;
    setBusySave((current) => ({ ...current, [postId]: true }));
    try {
      await api(`/community/posts/${postId}/save`, { method: saved ? 'DELETE' : 'PUT' });
      setPosts((current) => current.map((post) => post.id === postId ? { ...post, savedByMe: !saved } : post));
      if (filter === 'saved' && saved) setPosts((current) => current.filter((post) => post.id !== postId));
      notify(saved ? 'Removed from Saved.' : 'Post saved for later.');
    } catch (reason) { notify(reason.message); }
    finally { setBusySave((current) => ({ ...current, [postId]: false })); }
  };
  const toggleFollow = async (userId, isFollowing) => {
    if (busyFollow[userId]) return;
    setBusyFollow((current) => ({ ...current, [userId]: true }));
    try {
      const result = await api(`/community/students/${userId}/follow`, { method: isFollowing ? 'DELETE' : 'PUT' });
      setPosts((current) => current.map((post) => post.author.id === userId ? { ...post, author: { ...post.author, isFollowing: result.isFollowing } } : post));
      setStudentProfile((current) => current?.student.id === userId ? { ...current, student: { ...current.student, isFollowing: result.isFollowing, followerCount: result.followerCount, followingCount: result.followingCount } } : current);
      if (filter === 'following' && !result.isFollowing) setPosts((current) => current.filter((post) => post.author.id !== userId));
      if (filter === 'following' && result.isFollowing) void loadPosts(1);
      notify(result.isFollowing ? 'You are now following this student.' : 'Student unfollowed.');
    } catch (reason) { notify(reason.message); }
    finally { setBusyFollow((current) => ({ ...current, [userId]: false })); }
  };
  const openStudentProfile = async (studentOrId) => {
    const studentId = typeof studentOrId === 'string' ? studentOrId : studentOrId.id;
    try { setStudentProfile(await api(`/community/students/${studentId}`)); }
    catch (reason) { notify(reason.message); }
  };
  const selectPostImage = (event) => {
    const file = event.target.files?.[0]; event.target.value = '';
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) { notify('Choose a JPG, PNG, or WEBP image.'); return; }
    if (file.size > 5 * 1024 * 1024) { notify('Images must be 5 MB or smaller.'); return; }
    setPostImage(file);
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
  const setActiveFilter = (value) => { setFilter(value); setError(''); setPage(1); setPosts([]); setStatus('Loading the campus conversation…'); };
  useEffect(() => { if (user) void loadPosts(1); }, [filter, user, loadPosts]);
  const addEmoji = (emoji) => {
    const input = composerRef.current;
    const focused = input && document.activeElement === input;
    const start = focused ? input.selectionStart : draftSelectionRef.current.start;
    const end = focused ? input.selectionEnd : draftSelectionRef.current.end;
    const next = `${draft.slice(0, start)}${emoji}${draft.slice(end)}`;
    if (graphemes(next).length > postCharacterLimit) { notify('Your post is at the 1,200 character limit.'); return; }
    setDraft(next);
    const cursor = start + emoji.length;
    draftSelectionRef.current = { start: cursor, end: cursor };
    requestAnimationFrame(() => { if (document.activeElement === input) input?.setSelectionRange(cursor, cursor); });
  };
  const onDraftChange = (event) => {
    const value = event.target.value;
    setDraft(value);
    draftSelectionRef.current = { start: event.target.selectionStart ?? value.length, end: event.target.selectionEnd ?? value.length };
  };
  const currentCharacterCount = graphemes(draft).length;

  return <div className="community-page">
    <CommunityHeader user={user} onLogout={logout} onEditProfile={() => setProfileEditorOpen(true)}/>
    <main className="community-layout">
      <aside className="left-sidebar" aria-label="Community navigation"><nav className="side-menu"><button className={filter === 'latest' ? 'selected' : ''} type="button" onClick={() => setActiveFilter('latest')}><span>⌂</span>Explore</button><button className={filter === 'trending' ? 'selected' : ''} type="button" onClick={() => setActiveFilter('trending')}><span>↗</span>Trending</button><button className={filter === 'mine' ? 'selected' : ''} type="button" onClick={() => setActiveFilter('mine')}><span>▣</span>My Posts</button><button className={filter === 'saved' ? 'selected' : ''} type="button" onClick={() => setActiveFilter('saved')}><span>♧</span>Saved</button><button type="button" onClick={() => setDirectoryOpen(true)}><span>◎</span>Discover students</button></nav><div className="interest-block"><h2>Interests</h2><p>Placements · Academics · Projects · Events · Sports · General</p><small>Topic filters will appear as campus posts add hashtags.</small></div><a className="meet-card" href="/random-chat.html"><span className="meet-icon">⤨</span><strong>Meet<br/>someone<br/>new</strong><small>Random one-to-one student chat.</small><span className="meet-arrow">↗</span></a></aside>
      <section className="feed-column" aria-label="University community feed"><div className="hero-title"><span className="starburst">✳</span><h1>CAMPUS <em>CONVERSATIONS.</em></h1><p>One campus. A thousand perspectives. What’s on your mind?</p></div>
        <form className="composer" onSubmit={createPost}>
          <div className="composer-top"><Avatar name={user?.displayName} image={user?.avatar} className="composer-avatar"/><label className="sr-only" htmlFor="post-content">Write a community post</label><textarea ref={composerRef} id="post-content" placeholder="What’s happening on campus?" value={draft} onChange={onDraftChange} onClick={(event) => { draftSelectionRef.current = { start: event.target.selectionStart, end: event.target.selectionEnd }; }} onSelect={(event) => { draftSelectionRef.current = { start: event.target.selectionStart, end: event.target.selectionEnd }; }} onKeyUp={(event) => { draftSelectionRef.current = { start: event.target.selectionStart, end: event.target.selectionEnd }; }}/></div>
          {postImage && <div className="post-image-preview"><img src={postImagePreview} alt="Preview of selected post"/><span>{postImage.name}</span><button type="button" onClick={() => setPostImage(null)} aria-label="Remove selected image">×</button></div>}
          {postPoll && <div className="composer-poll-preview"><strong>{postPoll.question}</strong><span>{postPoll.options.join(' · ')}</span><button type="button" onClick={() => setPostPoll(null)} aria-label="Remove poll from post">×</button></div>}
          <input ref={imageInputRef} hidden type="file" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp" onChange={selectPostImage}/>
          {uploadProgress > 0 && <div className="post-upload-progress"><span style={{ width: `${uploadProgress}%` }}/><small>Uploading {uploadProgress}%</small></div>}
          <div className="composer-footer"><div className="composer-tools">
            <button type="button" aria-label="Add image" title="Add a JPG, PNG, or WEBP image" onClick={() => imageInputRef.current?.click()}><svg className="composer-tool-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="9" r="1.5"/><path d="m4 17 5-5 3.5 3 2.5-2 5 4"/></svg></button>
            <span className="composer-popover-anchor" ref={pollEditorRef}><button type="button" aria-label="Create a poll" aria-expanded={pollEditorOpen} onClick={() => { setPollEditorOpen((open) => !open); setEmojiPickerOpen(false); }}><svg className="composer-tool-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h16"/><path d="M7 16v-5m5 5V5m5 11V9"/></svg></button>{pollEditorOpen && <div className="poll-editor-popover" role="dialog" aria-label="Create a poll"><strong>Create a poll</strong><label>Question<input maxLength={240} value={pollQuestion} onChange={(event) => setPollQuestion(event.target.value)} placeholder="Ask your campus"/></label>{pollOptions.map((option, index) => <label key={index}>Option {index + 1}<span className="poll-option-input"><input maxLength={100} value={option} onChange={(event) => setPollOptions((current) => current.map((item, itemIndex) => itemIndex === index ? event.target.value : item))} placeholder={`Answer ${index + 1}`}/>{pollOptions.length > 2 && <button type="button" aria-label={`Remove option ${index + 1}`} onClick={() => setPollOptions((current) => current.filter((_, itemIndex) => itemIndex !== index))}>×</button>}</span></label>)}<div className="poll-editor-actions">{pollOptions.length < 6 && <button type="button" onClick={() => setPollOptions((current) => [...current, ''])}>+ Add option</button>}<span/><button type="button" onClick={() => { setPollEditorOpen(false); setPollQuestion(''); setPollOptions(['', '']); }}>Cancel</button><button type="button" className="poll-editor-create" onClick={addPollToComposer}>Add poll</button></div></div>}</span>
            <span className="composer-popover-anchor" ref={emojiPickerRef}><button id="emoji-button" type="button" aria-label="Open emoji picker" aria-expanded={emojiPickerOpen} onClick={() => { setEmojiPickerOpen((open) => !open); setPollEditorOpen(false); }}>☺</button>{emojiPickerOpen && <div className="emoji-picker-popover"><EmojiPicker className="unichat-emoji-picker" colorScheme="light" onEmojiClick={(emojiData) => addEmoji(emojiData.emoji)} width="100%" height={360} previewConfig={{ showPreview: false }} labels={{ searchPlaceholder: 'Search emoji', searchLabel: 'Search emoji' }}/></div>}</span>
            <span className={`composer-character-count${currentCharacterCount >= 1200 ? ' at-limit' : currentCharacterCount >= 1100 ? ' near-limit' : ''}`} aria-live="polite">{currentCharacterCount} / 1200{currentCharacterCount >= 1100 && currentCharacterCount < 1200 ? ' · Almost there' : ''}</span>
          </div><button className="post-submit" type="submit" disabled={posting || currentCharacterCount > 1200 || (!draft.trim() && !postImage && !postPoll)}>Post to campus <span>➜</span></button></div>
        </form>
        <div className="feed-tabs" role="tablist" aria-label="Feed order">{filters.map((item) => <button key={item} className={filter === item ? 'active' : ''} type="button" role="tab" aria-selected={filter === item} onClick={() => setActiveFilter(item)}>{item[0].toUpperCase() + item.slice(1)}</button>)}</div>
        {status && <div className="feed-status" role="status">{status}{filter === 'following' && !loadingMore && !visiblePosts.length && <button type="button" className="empty-discover-button" onClick={() => setDirectoryOpen(true)}>Discover Students ↗</button>}</div>}{error && <div className="feed-status error" role="alert">{error} <button className="feed-retry" type="button" onClick={() => void loadPosts()}>Try again ↻</button></div>}
        <div className="post-list">{visiblePosts.map((post) => <PostCard key={post.id} post={post} onLike={toggleLike} onReply={createReply} onToast={notify} replies={replies[post.id]} replyPage={replyPages[post.id]} onLoadReplies={loadReplies} busyLike={Boolean(busyLike[post.id])} onSave={toggleSave} onFollow={toggleFollow} onOpenProfile={openStudentProfile} onPollVote={votePoll} busyPoll={Boolean(busyPoll[post.id])} busySave={Boolean(busySave[post.id])} busyFollow={Boolean(busyFollow[post.author.id])}/>)}</div>
        {!status && !visiblePosts.length && <div className="feed-status">{filter === 'mine' ? 'You haven’t posted yet. Start the conversation above.' : 'No posts yet. Start the conversation with your campus.'}</div>}
        {hasMore && <button className="load-more" type="button" disabled={loadingMore} onClick={() => void loadPosts(page + 1)}>{loadingMore ? 'Loading…' : 'Load more posts ↓'}</button>}
      </section>
      <aside className="right-sidebar" aria-label="Campus activity"><section className="side-card trending-card"><h2>Trending on Campus <span>⚡</span></h2><div className="trending-topics">{topics.length ? topics.map((topic) => <div className="topic-row" key={topic.tag}><span>{topic.tag}</span><small>{topic.count} {topic.count === 1 ? 'post' : 'posts'} loaded</small></div>) : <p>Add a #topic to a post to surface it here.</p>}</div></section><section className="side-card rooms-card"><div className="rooms-heading"><h2>Live Campus Rooms</h2><span className="coming-badge">● LIVE</span></div><p>Join ongoing audio conversations with your campus.</p><a className="spaces-start-link" href="/spaces.html">Explore rooms <span>↗</span></a></section><section className="side-card active-card"><div className="active-heading"><h2>Active on Campus</h2><span>Presence unavailable</span></div><p>Live student activity isn’t available yet.</p></section></aside>
    </main>
    <nav className="mobile-nav" aria-label="Mobile navigation"><a href="/dashboard.html"><span>⌂</span><small>Home</small></a><a href="/random-chat.html"><span>⌕</span><small>Discover</small></a><a className="active" href="/community.html" aria-current="page"><span>♧</span><small>Community</small></a><a href="#messages" aria-disabled="true" title="Messages are not available yet"><span>▱</span><small>Messages</small></a></nav>
    {toast && <p className="toast visible" role="status" aria-live="polite">{toast}</p>}
    {profileEditorOpen && user && <ProfilePictureEditor user={user} onClose={() => setProfileEditorOpen(false)} onUpdated={(updated) => setUser(updated)}/>}
    {directoryOpen && <StudentDirectory onClose={() => setDirectoryOpen(false)} onFollowChange={(id, isFollowing) => {
      setPosts((current) => current.map((post) => post.author.id === id ? { ...post, author: { ...post.author, isFollowing } } : post));
      if (filter === 'following' && !isFollowing) setPosts((current) => current.filter((post) => post.author.id !== id));
      if (filter === 'following' && isFollowing) void loadPosts(1);
    }} onOpenProfile={(student) => { setDirectoryOpen(false); void openStudentProfile(student); }}/>}
    {studentProfile && <div className="student-profile-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setStudentProfile(null); }}><section className="student-profile-card" role="dialog" aria-modal="true"><button className="directory-close" onClick={() => setStudentProfile(null)} type="button" aria-label="Close student profile">×</button><Avatar name={studentProfile.student.displayName} image={studentProfile.student.avatar} className="student-profile-avatar"/><h2>{studentProfile.student.displayName}</h2><p>{studentProfile.student.followerCount} followers · {studentProfile.student.followingCount} following</p><button className="directory-follow" disabled={Boolean(busyFollow[studentProfile.student.id])} onClick={() => void toggleFollow(studentProfile.student.id, studentProfile.student.isFollowing)}>{busyFollow[studentProfile.student.id] ? 'Updating…' : studentProfile.student.isFollowing ? 'Following' : 'Follow'}</button><h3>Recent campus posts</h3>{studentProfile.posts.length ? studentProfile.posts.map((post) => <p className="student-profile-post" key={post.id}>{post.content || 'Shared an image'}{post.image && <AuthenticatedImage src={post.image.url} alt={post.image.filename} className="community-post-image"/>}</p>) : <p>No campus posts yet.</p>}</section></div>}
  </div>;
}
