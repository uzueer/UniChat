import { io } from 'socket.io-client';

const tokenKey = 'unichat_access_token';
const token = localStorage.getItem(tokenKey);
if (!token) window.location.replace('/auth.html');

const apiBase = ['localhost', '127.0.0.1'].includes(window.location.hostname) ? 'http://localhost:8000' : '';
const $ = (selector, root = document) => root.querySelector(selector);
const list = $('#post-list');
const status = $('#feed-status');
const loadMoreButton = $('#load-more');
const toast = $('#community-toast');
let currentUserId;
let currentName = 'Student';
let socket;
let page = 1;
let hasMore = false;
let loadingPage = false;
let toastTimer;
const seenReplyIds = new Set();

function initials(name) {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0] || '').join('').toUpperCase() || 'U';
}

function showToast(text, kind = '') {
  toast.textContent = text;
  toast.className = `toast visible${kind ? ` ${kind}` : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('visible'), 3500);
}

async function api(path, options = {}) {
  const headers = { Authorization: `Bearer ${token}`, ...options.headers };
  if (options.body && !(options.body instanceof FormData)) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${apiBase}${path}`, { ...options, headers });
  const payload = await response.json().catch(() => ({}));
  if (response.status === 401) {
    localStorage.removeItem(tokenKey);
    window.location.replace('/auth.html');
  }
  if (!response.ok) throw new Error(payload.error || 'Could not complete that request.');
  return payload;
}

function makeAvatar(name, className = 'post-avatar') {
  const avatar = document.createElement('span');
  avatar.className = className;
  avatar.textContent = initials(name);
  avatar.setAttribute('aria-hidden', 'true');
  return avatar;
}

function prettyDate(value) {
  const date = new Date(value);
  const elapsed = Date.now() - date.getTime();
  if (elapsed >= 0 && elapsed < 60_000) return 'just now';
  if (elapsed >= 0 && elapsed < 60 * 60_000) return `${Math.floor(elapsed / 60_000)}m ago`;
  if (elapsed >= 0 && elapsed < 24 * 60 * 60_000) return `${Math.floor(elapsed / (60 * 60_000))}h ago`;
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function updateCounts(card, post) {
  const likeButton = $('.like-button', card);
  likeButton.dataset.count = String(post.likeCount);
  likeButton.textContent = `${post.likedByMe ? '♥ Liked' : '♡ Like'} · ${post.likeCount}`;
  likeButton.classList.toggle('liked', post.likedByMe);
  likeButton.setAttribute('aria-pressed', String(post.likedByMe));
  const replyButton = $('.reply-toggle', card);
  replyButton.dataset.count = String(post.replyCount);
  replyButton.textContent = `${replyButton.dataset.open === 'true' ? 'Hide replies' : 'Replies'} · ${post.replyCount}`;
}

function cardForPost(post) {
  const existing = $(`[data-post-id="${CSS.escape(post.id)}"]`, list);
  if (existing) return existing;
  const card = document.createElement('article');
  card.className = 'post-card';
  card.dataset.postId = post.id;
  const meta = document.createElement('div');
  meta.className = 'post-meta';
  meta.append(makeAvatar(post.author.displayName));
  const author = document.createElement('div');
  author.className = 'post-author';
  const name = document.createElement('strong');
  name.textContent = post.author.displayName;
  const time = document.createElement('time');
  time.dateTime = post.createdAt;
  time.textContent = prettyDate(post.createdAt);
  author.append(name, time);
  meta.append(author);
  const content = document.createElement('p');
  content.className = 'post-content';
  content.textContent = post.content;
  const actions = document.createElement('div');
  actions.className = 'post-actions';
  const like = document.createElement('button');
  like.className = 'like-button';
  like.type = 'button';
  like.addEventListener('click', () => { void toggleLike(card); });
  const replies = document.createElement('button');
  replies.className = 'reply-toggle';
  replies.type = 'button';
  replies.addEventListener('click', () => { void toggleReplies(card); });
  actions.append(like, replies);
  card.append(meta, content, actions);
  updateCounts(card, post);
  return card;
}

function insertPost(post, { prepend = false } = {}) {
  const existing = $(`[data-post-id="${CSS.escape(post.id)}"]`, list);
  const card = cardForPost(post);
  updateCounts(card, post);
  if (!existing) {
    if (prepend) list.prepend(card);
    else list.append(card);
  }
  return card;
}

function renderReply(reply, container) {
  if (seenReplyIds.has(reply.id)) return;
  seenReplyIds.add(reply.id);
  $('.reply-empty', container)?.remove();
  const item = document.createElement('div');
  item.className = 'reply-item';
  item.dataset.replyId = reply.id;
  item.append(makeAvatar(reply.author.displayName, 'reply-avatar'));
  const body = document.createElement('div');
  body.className = 'reply-body';
  const meta = document.createElement('div');
  meta.className = 'reply-meta';
  const author = document.createElement('span');
  author.className = 'reply-author';
  const name = document.createElement('strong');
  name.textContent = reply.author.displayName;
  author.append(name);
  const date = document.createElement('time');
  date.dateTime = reply.createdAt;
  date.textContent = prettyDate(reply.createdAt);
  meta.append(author, date);
  const content = document.createElement('div');
  content.className = 'reply-content';
  content.textContent = reply.content;
  body.append(meta, content);
  item.append(body);
  container.append(item);
}

function applyReply(payload) {
  const card = $(`[data-post-id="${CSS.escape(payload.postId)}"]`, list);
  if (!card) return;
  const toggle = $('.reply-toggle', card);
  const current = Number(toggle.dataset.count || 0);
  const nextCount = Math.max(current, Number(payload.replyCount || 0));
  toggle.dataset.count = String(nextCount);
  toggle.textContent = `${toggle.dataset.open === 'true' ? 'Hide replies' : 'Replies'} · ${nextCount}`;
  const replyList = $('.reply-list', card);
  if (replyList && payload.author) renderReply(payload, replyList);
}

async function loadReplies(card, replyPage = 1) {
  const panel = $('.reply-panel', card);
  const postId = card.dataset.postId;
  if (!panel) return;
  let replyList = $('.reply-list', panel);
  if (!replyList) {
    replyList = document.createElement('div');
    replyList.className = 'reply-list';
    panel.prepend(replyList);
  }
  try {
    const result = await api(`/community/posts/${postId}/replies?page=${replyPage}&limit=20`);
    const replies = result.replies;
    if (!replies.length && replyPage === 1) {
      const empty = document.createElement('p');
      empty.className = 'reply-empty';
      empty.textContent = 'Be the first to reply.';
      replyList.append(empty);
    }
    for (const reply of replies) renderReply(reply, replyList);
    let more = $('.reply-load', panel);
    if (result.hasMore) {
      if (!more) {
        more = document.createElement('button');
        more.className = 'reply-load';
        more.type = 'button';
        more.addEventListener('click', () => { void loadReplies(card, Number(more.dataset.nextPage)); });
        panel.append(more);
      }
      more.dataset.nextPage = String(replyPage + 1);
      more.textContent = 'Load more replies ↓';
    } else if (more) more.remove();
  } catch (error) {
    let errorMessage = $('.reply-error', panel);
    if (!errorMessage) {
      errorMessage = document.createElement('p');
      errorMessage.className = 'reply-error';
      panel.prepend(errorMessage);
    }
    errorMessage.textContent = error.message;
  }
}

async function toggleReplies(card) {
  const toggle = $('.reply-toggle', card);
  const open = toggle.dataset.open !== 'true';
  toggle.dataset.open = String(open);
  let panel = $('.reply-panel', card);
  if (!panel) {
    panel = document.createElement('div');
    panel.className = 'reply-panel';
    const form = document.createElement('form');
    form.className = 'reply-form';
    const input = document.createElement('textarea');
    input.maxLength = 800;
    input.placeholder = 'Write a reply…';
    input.setAttribute('aria-label', 'Write a reply');
    const button = document.createElement('button');
    button.type = 'submit';
    button.textContent = 'Reply ↗';
    form.append(input, button);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const content = input.value.trim();
      if (!content) return;
      button.disabled = true;
      try {
        const result = await api(`/community/posts/${card.dataset.postId}/replies`, { method: 'POST', body: JSON.stringify({ content }) });
        input.value = '';
        applyReply(result.reply);
        showToast('Reply added to the conversation.');
      } catch (error) { showToast(error.message, 'error'); }
      finally { button.disabled = false; }
    });
    panel.append(form);
    card.append(panel);
  }
  panel.hidden = !open;
  toggle.textContent = `${open ? 'Hide replies' : 'Replies'} · ${toggle.dataset.count || 0}`;
  if (open && !$('.reply-list', panel)) await loadReplies(card);
}

async function toggleLike(card) {
  const button = $('.like-button', card);
  if (button.disabled) return;
  button.disabled = true;
  const wasLiked = button.getAttribute('aria-pressed') === 'true';
  try {
    const result = await api(`/community/posts/${card.dataset.postId}/like`, { method: wasLiked ? 'DELETE' : 'PUT' });
    button.dataset.count = String(result.likeCount);
    button.textContent = `${result.likedByMe ? '♥ Liked' : '♡ Like'} · ${result.likeCount}`;
    button.classList.toggle('liked', result.likedByMe);
    button.setAttribute('aria-pressed', String(result.likedByMe));
  } catch (error) { showToast(error.message, 'error'); }
  finally { button.disabled = false; }
}

async function loadPosts(nextPage = 1) {
  if (loadingPage) return;
  loadingPage = true;
  loadMoreButton.disabled = true;
  if (nextPage === 1) {
    status.hidden = false;
    status.classList.remove('error');
    status.replaceChildren();
    status.textContent = 'Loading the campus conversation…';
  }
  try {
    const result = await api(`/community/posts?page=${nextPage}&limit=20`);
    for (const post of result.posts) insertPost(post);
    page = result.page;
    hasMore = result.hasMore;
    status.hidden = list.childElementCount > 0;
    if (!result.posts.length && nextPage === 1) {
      status.hidden = false;
      status.textContent = 'No posts yet. Start the conversation with your campus.';
    }
    loadMoreButton.hidden = !hasMore;
  } catch (error) {
    status.hidden = false;
    status.classList.add('error');
    status.replaceChildren();
    const message = document.createElement('span');
    message.textContent = error.message;
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'feed-retry';
    retry.textContent = 'Try again ↻';
    retry.style.cssText = 'margin-left:10px;border:0;background:none;color:#211d1d;font:800 10px "DM Sans",sans-serif;text-decoration:underline;cursor:pointer';
    retry.addEventListener('click', () => { void loadPosts(nextPage); });
    status.append(message, retry);
    loadMoreButton.hidden = true;
  } finally {
    loadingPage = false;
    loadMoreButton.disabled = false;
  }
}

$('#post-content').addEventListener('input', (event) => {
  $('#post-counter').textContent = `${event.currentTarget.value.length} / 1200`;
});
$('#post-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const input = $('#post-content');
  const content = input.value.trim();
  const button = $('#post-submit');
  if (!content) return;
  button.disabled = true;
  try {
    const result = await api('/community/posts', { method: 'POST', body: JSON.stringify({ content }) });
    insertPost(result.post, { prepend: true });
    status.hidden = true;
    input.value = '';
    $('#post-counter').textContent = '0 / 1200';
    showToast('Your post is on the campus board.');
  } catch (error) { showToast(error.message, 'error'); }
  finally { button.disabled = false; }
});
loadMoreButton.addEventListener('click', () => { if (hasMore) void loadPosts(page + 1); });
$('#logout-button').addEventListener('click', async () => {
  try { await api('/auth/logout', { method: 'POST' }); } catch {}
  socket?.disconnect();
  localStorage.removeItem(tokenKey);
  window.location.replace('/auth.html');
});

async function boot() {
  try {
    const profile = await api('/auth/me');
    currentUserId = profile.user.id;
    currentName = profile.user.displayName;
    $('#member-name').textContent = currentName.toUpperCase();
    $('#own-avatar').textContent = initials(currentName);
    socket = io(apiBase || '/', { auth: { token } });
    socket.on('connect_error', () => showToast('Live updates are reconnecting. You can still refresh the feed.', 'error'));
    socket.on('community:post-created', (post) => {
      const card = insertPost(post, { prepend: true });
      if (card) status.hidden = true;
    });
    socket.on('community:reply-created', applyReply);
    socket.on('community:reaction-updated', (reaction) => {
      const card = $(`[data-post-id="${CSS.escape(reaction.postId)}"]`, list);
      if (!card) return;
      const button = $('.like-button', card);
      button.dataset.count = String(reaction.likeCount);
      const likedByMe = reaction.userId === currentUserId ? reaction.liked : button.getAttribute('aria-pressed') === 'true';
      button.textContent = `${likedByMe ? '♥ Liked' : '♡ Like'} · ${reaction.likeCount}`;
      button.classList.toggle('liked', likedByMe);
      button.setAttribute('aria-pressed', String(likedByMe));
    });
    await loadPosts();
  } catch (error) {
    status.hidden = false;
    status.classList.add('error');
    status.textContent = error.message || 'Could not open the campus feed.';
  }
}

void boot();
