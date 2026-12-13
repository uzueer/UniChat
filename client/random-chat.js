import { io } from 'socket.io-client';

const tokenKey = 'unichat_access_token';
const token = localStorage.getItem(tokenKey);
if (!token) window.location.replace('/auth.html');

const apiBase = ['localhost', '127.0.0.1'].includes(window.location.hostname) ? 'http://localhost:8000' : '';
const $ = (selector) => document.querySelector(selector);
const statePill = $('#connection-state');
const stateText = statePill.querySelector('span');
const messageList = $('#messages');
const appMessage = $('#app-message');
const localVideo = $('#local-video');
const remoteVideo = $('#remote-video');
const remotePlaceholder = $('#remote-placeholder');
const peerName = $('#peer-name');
let socket;
let peer;
let localStream;
let activeSession;
let currentUserId;
let pendingOffer;
let pendingCandidates = [];
let toastTimer;

function notify(text, kind = '') {
  appMessage.textContent = text;
  appMessage.dataset.kind = kind;
  appMessage.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => appMessage.classList.remove('visible'), 4000);
}

function setState(state, text) {
  statePill.dataset.state = state;
  stateText.textContent = text;
}

function setConversationEnabled(enabled) {
  $('#message-input').disabled = !enabled;
  $('#send-message').disabled = !enabled;
  $('#file-input').disabled = !enabled;
  $('#share-label').setAttribute('aria-disabled', String(!enabled));
}

function cleanupPeer() {
  if (peer) {
    peer.ontrack = null;
    peer.onicecandidate = null;
    peer.onconnectionstatechange = null;
    peer.close();
    peer = null;
  }
  remoteVideo.srcObject = null;
  remotePlaceholder.hidden = false;
  peerName.hidden = true;
}

function showName(name) {
  peerName.textContent = name || 'Student';
  peerName.hidden = false;
}

function appendMessage(item) {
  const empty = messageList.querySelector('.empty-chat');
  if (empty) empty.remove();
  const element = document.createElement('article');
  element.className = `message${item.senderId === currentUserId ? ' mine' : ''}`;
  const author = document.createElement('span');
  author.className = 'message-author';
  author.textContent = item.senderName || 'Student';
  element.append(author);
  if (item.type === 'text') {
    const body = document.createElement('span');
    body.textContent = item.text || '';
    element.append(body);
  } else if (item.attachment) {
    renderAttachment(element, item.attachment);
  }
  const time = document.createElement('time');
  time.className = 'message-time';
  time.dateTime = item.createdAt;
  time.textContent = new Date(item.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  element.append(time);
  messageList.append(element);
  messageList.scrollTop = messageList.scrollHeight;
}

async function authorizedFile(url) {
  const response = await fetch(`${apiBase}${url}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) throw new Error('This shared file is no longer available.');
  return URL.createObjectURL(await response.blob());
}

function renderAttachment(container, attachment) {
  const load = async () => {
    try {
      const blobUrl = await authorizedFile(attachment.url);
      if (attachment.mimeType.startsWith('image/')) {
        const image = document.createElement('img');
        image.src = blobUrl;
        image.alt = attachment.filename;
        container.append(image);
      }
      const link = document.createElement('a');
      link.className = 'download-link';
      link.href = blobUrl;
      link.download = attachment.filename;
      link.textContent = `Download ${attachment.filename} (${Math.ceil(attachment.size / 1024)} KB)`;
      container.append(link);
    } catch (error) { notify(error.message, 'error'); }
  };
  void load();
}

async function loadHistory(sessionId) {
  messageList.replaceChildren();
  const response = await fetch(`${apiBase}/chat/sessions/${sessionId}/messages`, { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) return;
  const data = await response.json();
  for (const item of data.messages) appendMessage(item);
  if (!data.messages.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-chat';
    empty.textContent = 'Say hi. Your conversation starts here.';
    messageList.append(empty);
  }
}

async function beginMedia() {
  if (localStream) return;
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera and microphone require localhost or a secure HTTPS site.');
  localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
  localVideo.srcObject = localStream;
  $('#camera-toggle').disabled = false;
  $('#mic-toggle').disabled = false;
}

function buildPeer(sessionId, initiator) {
  cleanupPeer();
  peer = new RTCPeerConnection({ iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'turn:openrelay.metered.ca:80', username: 'openrelayproject', credential: 'openrelayproject' },
  ] });
  if (localStream) localStream.getTracks().forEach((track) => peer.addTrack(track, localStream));
  peer.ontrack = (event) => {
    remotePlaceholder.hidden = true;
    remoteVideo.srcObject = event.streams[0];
    setState('connected', 'Connected');
  };
  peer.onicecandidate = (event) => {
    if (event.candidate) socket.emit('webrtc:ice-candidate', { sessionId, candidate: event.candidate.toJSON() });
  };
  peer.onconnectionstatechange = () => {
    if (!peer) return;
    if (peer.connectionState === 'connected') setState('connected', 'Connected');
    else if (peer.connectionState === 'disconnected') {
      setState('connecting', 'Reconnecting…');
      const disconnectedPeer = peer;
      setTimeout(() => {
        if (peer === disconnectedPeer && peer.connectionState === 'disconnected') {
          socket.emit('match:leave');
          notify('The video connection could not be restored. Find another student to continue.', 'error');
        }
      }, 8000);
    }
    else if (peer.connectionState === 'failed') {
      setState('error', 'Connection failed');
      notify('The video connection failed. Try the next student.', 'error');
      socket.emit('match:leave');
    }
  };
  if (initiator) void peer.createOffer().then(async (offer) => {
    if (!peer || activeSession !== sessionId) return;
    await peer.setLocalDescription(offer);
    socket.emit('webrtc:offer', { sessionId, description: peer.localDescription });
  }).catch(() => notify('Could not start video. You can still use text chat.', 'error'));
}

async function acceptMatch(match) {
  pendingOffer = null;
  pendingCandidates = [];
  activeSession = match.sessionId;
  showName(match.peer?.displayName);
  $('#start-match').disabled = true;
  $('#next-match').disabled = false;
  $('#leave-match').disabled = false;
  setConversationEnabled(true);
  setState('connecting', 'Matched · connecting');
  await loadHistory(match.sessionId);
  try { await beginMedia(); }
  catch (error) { notify(error.message, 'error'); }
  buildPeer(match.sessionId, match.initiator);
  if (!match.initiator && pendingOffer) {
    const offer = pendingOffer;
    pendingOffer = null;
    await handleOffer(offer);
  }
}

async function flushCandidates() {
  if (!peer?.remoteDescription) return;
  const candidates = pendingCandidates;
  pendingCandidates = [];
  for (const candidate of candidates) await peer.addIceCandidate(candidate).catch(() => undefined);
}

async function handleOffer(description) {
  if (!peer || !activeSession) { pendingOffer = description; return; }
  await peer.setRemoteDescription(description);
  await flushCandidates();
  const answer = await peer.createAnswer();
  await peer.setLocalDescription(answer);
  socket.emit('webrtc:answer', { sessionId: activeSession, description: peer.localDescription });
}

function resetToIdle(text = 'Ready when you are') {
  activeSession = null;
  pendingOffer = null;
  pendingCandidates = [];
  cleanupPeer();
  if (localStream) localStream.getTracks().forEach((track) => track.stop());
  localStream = null;
  localVideo.srcObject = null;
  $('#camera-toggle').disabled = true;
  $('#mic-toggle').disabled = true;
  $('#camera-toggle').textContent = 'Camera on';
  $('#mic-toggle').textContent = 'Mic on';
  $('#start-match').disabled = false;
  $('#next-match').disabled = true;
  $('#leave-match').disabled = true;
  setConversationEnabled(false);
  setState('idle', text);
}

async function request(path, options = {}) {
  const response = await fetch(`${apiBase}${path}`, { ...options, headers: { Authorization: `Bearer ${token}`, ...options.headers } });
  const body = await response.json().catch(() => ({}));
  if (response.status === 401) { localStorage.removeItem(tokenKey); window.location.replace('/auth.html'); }
  if (!response.ok) throw new Error(body.error || 'Request failed.');
  return body;
}

async function boot() {
  try {
    const profile = await request('/auth/me');
    currentUserId = profile.user.id;
    socket = io(apiBase || '/', { auth: { token } });
    socket.on('connect', () => { $('#start-match').disabled = false; });
    socket.on('disconnect', () => {
      $('#start-match').disabled = true;
      resetToIdle('Connection lost · reconnecting');
      if (localStream) localStream.getTracks().forEach((track) => track.stop());
      localStream = null;
      localVideo.srcObject = null;
      $('#camera-toggle').disabled = true;
      $('#mic-toggle').disabled = true;
    });
    socket.on('connect_error', (error) => { setState('error', 'Sign in required'); notify(error.message, 'error'); });
    socket.on('match:status', ({ status }) => {
      if (status === 'searching') setState('searching', 'Finding someone…');
      else if (activeSession) resetToIdle();
      else setState('idle', 'Ready when you are');
    });
    socket.on('match:found', (match) => { void acceptMatch(match).catch((error) => { notify(error.message, 'error'); socket.emit('match:leave'); }); });
    socket.on('match:peer-left', () => {
      resetToIdle('Student left the conversation');
      if (localStream) { localStream.getTracks().forEach((track) => track.stop()); localStream = null; localVideo.srcObject = null; }
      $('#camera-toggle').disabled = true;
      $('#mic-toggle').disabled = true;
      notify('The other student left. Find someone new when you’re ready.');
    });
    socket.on('match:error', (payload) => notify(payload.message || 'Matching failed.', 'error'));
    socket.on('webrtc:offer', ({ description }) => {
      void handleOffer(description).catch(() => { notify('Video negotiation failed. Try the next student.', 'error'); socket.emit('match:leave'); });
    });
    socket.on('webrtc:answer', async ({ description }) => {
      if (peer) await peer.setRemoteDescription(description)
        .then(flushCandidates)
        .catch(() => { notify('Video negotiation failed.', 'error'); socket.emit('match:leave'); });
    });
    socket.on('webrtc:ice-candidate', async ({ candidate }) => {
      if (!candidate) return;
      if (!peer || !peer.remoteDescription) pendingCandidates.push(candidate);
      else await peer.addIceCandidate(candidate).catch(() => undefined);
    });
    socket.on('chat:message-received', appendMessage);
    socket.on('chat:error', (payload) => notify(payload.message, 'error'));
  } catch (error) { notify(error.message, 'error'); }
}

$('#start-match').addEventListener('click', async () => {
  $('#start-match').disabled = true;
  setState('searching', 'Finding someone…');
  try {
    await beginMedia();
    socket.emit('match:join');
  } catch (error) {
    $('#start-match').disabled = false;
    setState('error', 'Camera unavailable');
    notify(error.message, 'error');
  }
});
$('#next-match').addEventListener('click', () => {
  cleanupPeer();
  messageList.replaceChildren();
  setState('searching', 'Finding someone new…');
  socket.emit('match:next');
});
$('#leave-match').addEventListener('click', () => {
  socket.emit('match:leave');
  resetToIdle();
  if (localStream) localStream.getTracks().forEach((track) => track.stop());
  localStream = null;
  localVideo.srcObject = null;
  $('#camera-toggle').disabled = true;
  $('#mic-toggle').disabled = true;
});
$('#camera-toggle').addEventListener('click', (event) => {
  const track = localStream?.getVideoTracks()[0];
  if (!track) return;
  track.enabled = !track.enabled;
  event.currentTarget.textContent = track.enabled ? 'Camera on' : 'Camera off';
});
$('#mic-toggle').addEventListener('click', (event) => {
  const track = localStream?.getAudioTracks()[0];
  if (!track) return;
  track.enabled = !track.enabled;
  event.currentTarget.textContent = track.enabled ? 'Mic on' : 'Mic muted';
});
$('#message-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const input = $('#message-input');
  const text = input.value.trim();
  if (!text || !activeSession) return;
  socket.emit('chat:message', { sessionId: activeSession, text });
  input.value = '';
});
$('#file-input').addEventListener('change', async (event) => {
  const [file] = event.currentTarget.files;
  if (!file || !activeSession) return;
  const preview = $('#attachment-preview');
  preview.hidden = false;
  preview.textContent = `Sharing ${file.name}…`;
  const data = new FormData();
  data.append('file', file);
  try {
    await request(`/chat/sessions/${activeSession}/attachments`, { method: 'POST', body: data, headers: {} });
    preview.hidden = true;
  } catch (error) { preview.textContent = error.message; notify(error.message, 'error'); }
  event.currentTarget.value = '';
});
$('#logout').addEventListener('click', async () => {
  try { await request('/auth/logout', { method: 'POST' }); } catch {}
  if (socket) socket.disconnect();
  if (localStream) localStream.getTracks().forEach((track) => track.stop());
  localStorage.removeItem(tokenKey);
  window.location.replace('/auth.html');
});

setConversationEnabled(false);
void boot();
