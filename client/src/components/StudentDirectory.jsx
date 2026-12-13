import { useEffect, useState } from 'react';
import { Avatar } from './Avatar.jsx';

const tokenKey = 'unichat_access_token';
const apiBase = ['localhost', '127.0.0.1'].includes(window.location.hostname) ? 'http://localhost:8000' : '';

async function directoryApi(path, options = {}) {
  const response = await fetch(`${apiBase}${path}`, { ...options, headers: { Authorization: `Bearer ${localStorage.getItem(tokenKey)}`, ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers } });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || 'Could not load students.');
  return payload;
}

export default function StudentDirectory({ onClose, onFollowChange, onOpenProfile }) {
  const [query, setQuery] = useState('');
  const [students, setStudents] = useState([]);
  const [mode, setMode] = useState('discover');
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState({});
  useEffect(() => {
    let active = true;
    setLoading(true); setError(''); setStudents([]); setPage(1); setHasMore(false);
    const timer = setTimeout(() => directoryApi(mode === 'following' ? '/community/following' : `/community/students?q=${encodeURIComponent(query)}&page=1&limit=20`)
      .then((result) => { if (active) { setStudents(result.students); setHasMore(Boolean(result.hasMore)); } })
      .catch((reason) => { if (active) setError(reason.message); })
      .finally(() => { if (active) setLoading(false); }), 180);
    return () => { active = false; clearTimeout(timer); };
  }, [query, mode]);
  const loadMore = async () => {
    if (loadingMore || !hasMore || mode !== 'discover') return;
    setLoadingMore(true); setError('');
    try {
      const nextPage = page + 1;
      const result = await directoryApi(`/community/students?q=${encodeURIComponent(query)}&page=${nextPage}&limit=20`);
      setStudents((current) => [...current, ...result.students]); setPage(nextPage); setHasMore(Boolean(result.hasMore));
    } catch (reason) { setError(reason.message); }
    finally { setLoadingMore(false); }
  };
  const toggleFollow = async (student) => {
    if (busy[student.id]) return;
    setBusy((value) => ({ ...value, [student.id]: true }));
    try {
      const result = await directoryApi(`/community/students/${student.id}/follow`, { method: student.isFollowing ? 'DELETE' : 'PUT' });
      const updated = { ...student, isFollowing: result.isFollowing, followerCount: result.followerCount };
      setStudents((items) => result.isFollowing ? items.map((item) => item.id === student.id ? updated : item) : items.filter((item) => item.id !== student.id));
      onFollowChange(student.id, result.isFollowing);
    } catch (reason) { setError(reason.message); }
    finally { setBusy((value) => ({ ...value, [student.id]: false })); }
  };
  return <div className="student-directory-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="student-directory" role="dialog" aria-modal="true" aria-labelledby="student-directory-title">
      <button className="directory-close" onClick={onClose} type="button" aria-label="Close student directory">×</button>
      <p className="profile-picture-kicker">YOUR CAMPUS</p><h2 id="student-directory-title">Students</h2>
      <div className="directory-tabs"><button type="button" className={mode === 'discover' ? 'active' : ''} onClick={() => setMode('discover')}>Discover</button><button type="button" className={mode === 'following' ? 'active' : ''} onClick={() => setMode('following')}>Following</button></div>
      {mode === 'discover' && <input className="directory-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search students by name" aria-label="Search students"/>}
      {error && <p role="alert" className="directory-error">{error}</p>}
      <div className="directory-list">{loading ? <p>Finding students…</p> : students.length ? students.map((student) => <article className="directory-student" key={student.id}>
        <button type="button" className="directory-person" onClick={() => onOpenProfile(student)}><Avatar name={student.displayName} image={student.avatar} className="directory-avatar"/><span><strong>{student.displayName}</strong><small>{student.followerCount} followers · {student.followingCount} following</small></span></button>
        <button type="button" className={`directory-follow${student.isFollowing ? ' following' : ''}`} disabled={busy[student.id]} onClick={() => void toggleFollow(student)}>{student.isFollowing ? 'Following' : 'Follow'}</button>
      </article>) : <div className="directory-empty"><p>{mode === 'following' ? 'You are not following any students yet.' : query ? 'No students match that search.' : 'No other students have joined yet.'}</p>{mode === 'following' && <button type="button" onClick={() => setMode('discover')}>Discover students</button>}</div>}{!loading && hasMore && <button className="directory-load-more" type="button" disabled={loadingMore} onClick={() => void loadMore()}>{loadingMore ? 'Loading…' : 'Load more students'}</button>}</div>
    </section>
  </div>;
}
