import { useCallback, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { API_BASE_URL, apiUrl } from '../config/api.js';
import { fallbackIceServers, loadIceServers } from '../config/iceServers.js';
import '../styles/random-chat.css';

const tokenKey = 'unichat_access_token';

async function api(path, token, options = {}) {
  const response = await fetch(apiUrl(path), { ...options, headers: { Authorization: `Bearer ${token}`, ...options.headers } });
  const body = await response.json().catch(() => ({}));
  if (response.status === 401) { localStorage.removeItem(tokenKey); window.location.replace('/auth.html'); }
  if (!response.ok) throw new Error(body.error || 'Request failed.');
  return body;
}

export default function RandomChatPage() {
  const token = localStorage.getItem(tokenKey);
  const [connection, setConnection] = useState({ state: 'idle', text: 'Ready when you are' });
  const [connected, setConnected] = useState(false);
  const [messages, setMessages] = useState([]);
  const [peerName, setPeerName] = useState('');
  const [remoteReady, setRemoteReady] = useState(false);
  const [toast, setToast] = useState(null);
  const [preview, setPreview] = useState('');
  const [cameraAvailable, setCameraAvailable] = useState(false);
  const [microphoneAvailable, setMicrophoneAvailable] = useState(false);
  const [cameraOn, setCameraOn] = useState(true);
  const [micOn, setMicOn] = useState(true);
  const [busy, setBusy] = useState(true);
  const [messageText, setMessageText] = useState('');
  const [selectedFile, setSelectedFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const messagesRef = useRef(messages);
  const socketRef = useRef(null);
  const peerRef = useRef(null);
  const iceServersRef = useRef(fallbackIceServers);
  const localStreamRef = useRef(null);
  const activeSessionRef = useRef(null);
  const currentUserIdRef = useRef(null);
  const pendingOfferRef = useRef(null);
  const pendingCandidatesRef = useRef([]);
  const localVideoRef = useRef(null);
  const remoteVideoRef = useRef(null);
  const messageListRef = useRef(null);
  const toastTimerRef = useRef(null);
  messagesRef.current = messages;

  const notify = useCallback((text, kind = '') => {
    setToast({ text, kind }); clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 4000);
  }, []);
  const setState = useCallback((state, text) => setConnection({ state, text }), []);
  const cleanupPeer = useCallback(() => {
    if (peerRef.current) {
      peerRef.current.ontrack = null; peerRef.current.onicecandidate = null; peerRef.current.onconnectionstatechange = null;
      peerRef.current.close(); peerRef.current = null;
    }
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = null;
    setRemoteReady(false);
    setPeerName('');
  }, []);
  const stopMedia = useCallback(() => {
    localStreamRef.current?.getTracks().forEach((track) => track.stop());
    localStreamRef.current = null;
    if (localVideoRef.current) localVideoRef.current.srcObject = null;
    setCameraAvailable(false); setMicrophoneAvailable(false);
    setCameraOn(true); setMicOn(true);
  }, []);
  const resetToIdle = useCallback((text = 'Ready when you are') => {
    activeSessionRef.current = null; pendingOfferRef.current = null; pendingCandidatesRef.current = [];
    cleanupPeer(); stopMedia(); setConnected(false); setBusy(false); setState('idle', text);
  }, [cleanupPeer, setState, stopMedia]);
  const beginMedia = useCallback(async () => {
    if (localStreamRef.current) return localStreamRef.current;
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraOn(false); setMicOn(false);
      notify('Camera and microphone require localhost or a secure HTTPS site. You can still match and use text chat.', 'error');
      return null;
    }
    let stream;
    let cameraError;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
    } catch (error) {
      cameraError = error;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        setCameraOn(false);
        notify('The camera could not start. Continuing with audio and text; close other apps using the camera to restore video.', 'error');
      } catch {
        setCameraOn(false); setMicOn(false);
        const detail = cameraError?.name === 'NotAllowedError'
          ? 'Allow camera and microphone access in your browser settings.'
          : cameraError?.name === 'NotFoundError'
            ? 'No camera is available. You can still match and use text chat.'
            : 'The camera may be busy in another tab or app. You can still match and use text chat.';
        notify(detail, 'error');
        return null;
      }
    }
    localStreamRef.current = stream;
    if (localVideoRef.current) localVideoRef.current.srcObject = stream;
    setCameraAvailable(stream.getVideoTracks().length > 0);
    setMicrophoneAvailable(stream.getAudioTracks().length > 0);
    return stream;
  }, [notify]);
  const flushCandidates = useCallback(async () => {
    const peer = peerRef.current;
    if (!peer?.remoteDescription) return;
    const candidates = pendingCandidatesRef.current; pendingCandidatesRef.current = [];
    for (const candidate of candidates) await peer.addIceCandidate(candidate).catch(() => undefined);
  }, []);
  const handleOffer = useCallback(async (description) => {
    const peer = peerRef.current;
    if (!peer || !activeSessionRef.current) { pendingOfferRef.current = description; return; }
    await peer.setRemoteDescription(description); await flushCandidates();
    const answer = await peer.createAnswer(); await peer.setLocalDescription(answer);
    socketRef.current?.emit('webrtc:answer', { sessionId: activeSessionRef.current, description: peer.localDescription });
  }, [flushCandidates]);
  const buildPeer = useCallback((sessionId, initiator) => {
    cleanupPeer();
    const peer = new RTCPeerConnection({ iceServers: iceServersRef.current });
    peerRef.current = peer;
    const localTracks = localStreamRef.current?.getTracks() ?? [];
    localTracks.forEach((track) => peer.addTrack(track, localStreamRef.current));
    const localKinds = new Set(localTracks.map((track) => track.kind));
    if (!localKinds.has('audio')) peer.addTransceiver('audio', { direction: 'recvonly' });
    if (!localKinds.has('video')) peer.addTransceiver('video', { direction: 'recvonly' });
    peer.ontrack = (event) => {
      if (remoteVideoRef.current) remoteVideoRef.current.srcObject = event.streams[0];
      const hasVideo = event.streams[0]?.getVideoTracks().some((track) => track.readyState === 'live');
      setRemoteReady(Boolean(hasVideo));
      setState('connected', hasVideo ? 'Connected' : 'Audio/text connected · video unavailable');
    };
    peer.onicecandidate = (event) => { if (event.candidate) socketRef.current?.emit('webrtc:ice-candidate', { sessionId, candidate: event.candidate.toJSON() }); };
    peer.onconnectionstatechange = () => {
      if (peerRef.current !== peer) return;
      if (peer.connectionState === 'connected') {
        const remoteHasVideo = remoteVideoRef.current?.srcObject?.getVideoTracks().some((track) => track.readyState === 'live');
        setState('connected', remoteHasVideo ? 'Connected' : 'Audio/text connected · video unavailable');
      }
      else if (peer.connectionState === 'disconnected') {
        setState('connecting', 'Reconnecting…');
        setTimeout(() => { if (peerRef.current === peer && peer.connectionState === 'disconnected') { socketRef.current?.emit('match:leave'); notify('The video connection could not be restored. Find another student to continue.', 'error'); } }, 8000);
      } else if (peer.connectionState === 'failed') { setState('error', 'Connection failed'); notify('The video connection failed. Try the next student.', 'error'); socketRef.current?.emit('match:leave'); }
    };
    if (initiator) void peer.createOffer().then(async (offer) => {
      if (peerRef.current !== peer || activeSessionRef.current !== sessionId) return;
      await peer.setLocalDescription(offer); socketRef.current?.emit('webrtc:offer', { sessionId, description: peer.localDescription });
    }).catch(() => notify('Could not start video. You can still use text chat.', 'error'));
  }, [cleanupPeer, notify, setState]);

  const resolveAttachment = async (item) => {
    if (!item.attachment) return item;
    try {
      const response = await fetch(apiUrl(item.attachment.url), { headers: { Authorization: `Bearer ${token}` } });
      if (!response.ok) throw new Error('This shared file is no longer available.');
      return { ...item, attachment: { ...item.attachment, blobUrl: URL.createObjectURL(await response.blob()) } };
    } catch (error) { notify(error.message, 'error'); return item; }
  };
  const addMessage = useCallback(async (item) => {
    const resolved = await resolveAttachment(item);
    setMessages((current) => [...current, resolved]);
  }, [token, notify]);
  const loadHistory = useCallback(async (sessionId) => {
    setMessages([]);
    try {
      const response = await fetch(apiUrl(`/chat/sessions/${sessionId}/messages`), { headers: { Authorization: `Bearer ${token}` } });
      if (!response.ok) return;
      const data = await response.json();
      const history = await Promise.all(data.messages.map(resolveAttachment));
      setMessages(history);
    } catch { notify('Could not load the earlier messages.', 'error'); }
  }, [token, notify]);
  const acceptMatch = useCallback(async (match) => {
    pendingOfferRef.current = null; pendingCandidatesRef.current = []; activeSessionRef.current = match.sessionId;
    setPeerName(match.peer?.displayName || 'Student'); setBusy(false); setConnected(true); setState('connecting', 'Matched · connecting');
    await loadHistory(match.sessionId);
    buildPeer(match.sessionId, match.initiator);
    setPeerName(match.peer?.displayName || 'Student');
    if (!match.initiator && pendingOfferRef.current) { const offer = pendingOfferRef.current; pendingOfferRef.current = null; await handleOffer(offer); }
  }, [buildPeer, handleOffer, loadHistory, notify, setState]);

  useEffect(() => {
    if (!token) { window.location.replace('/auth.html'); return undefined; }
    let mounted = true;
    Promise.all([
      api('/auth/me', token),
      loadIceServers(token).catch(() => fallbackIceServers),
    ]).then(([profile, iceServers]) => {
      if (!mounted) return;
      iceServersRef.current = iceServers;
      currentUserIdRef.current = profile.user.id;
      const socket = io(API_BASE_URL || '/', { auth: { token } }); socketRef.current = socket;
      socket.on('connect', () => setBusy(false));
      socket.on('disconnect', () => { resetToIdle('Connection lost · reconnecting'); setBusy(true); });
      socket.on('connect_error', (error) => { setBusy(true); setState('error', 'Connection unavailable'); notify(error.message, 'error'); });
      socket.on('match:status', ({ status }) => { if (status === 'searching') { setBusy(true); setState('searching', 'Finding someone…'); } else if (activeSessionRef.current) resetToIdle(); else { setBusy(false); setState('idle', 'Ready when you are'); } });
      socket.on('match:found', (match) => { void acceptMatch(match).catch((error) => { notify(error.message, 'error'); socket.emit('match:leave'); }); });
      socket.on('match:peer-left', () => { resetToIdle('Student left the conversation'); notify('The other student left. Find someone new when you’re ready.'); });
      socket.on('match:error', (payload) => { setBusy(false); notify(payload.message || 'Matching failed.', 'error'); });
      socket.on('webrtc:offer', ({ description }) => { void handleOffer(description).catch(() => { notify('Video negotiation failed. Try the next student.', 'error'); socket.emit('match:leave'); }); });
      socket.on('webrtc:answer', async ({ description }) => { if (peerRef.current) await peerRef.current.setRemoteDescription(description).then(flushCandidates).catch(() => { notify('Video negotiation failed.', 'error'); socket.emit('match:leave'); }); });
      socket.on('webrtc:ice-candidate', async ({ candidate }) => { if (!candidate) return; const peer = peerRef.current; if (!peer || !peer.remoteDescription) pendingCandidatesRef.current.push(candidate); else await peer.addIceCandidate(candidate).catch(() => undefined); });
      socket.on('chat:message-received', (message) => { void addMessage(message); });
      socket.on('chat:error', (payload) => notify(payload.message, 'error'));
    }).catch((error) => notify(error.message, 'error'));
    return () => {
      mounted = false;
      socketRef.current?.disconnect();
      peerRef.current?.close(); peerRef.current = null;
      localStreamRef.current?.getTracks().forEach((track) => track.stop()); localStreamRef.current = null;
      messagesRef.current.forEach((message) => { if (message.attachment?.blobUrl) URL.revokeObjectURL(message.attachment.blobUrl); });
      clearTimeout(toastTimerRef.current);
    };
  }, [acceptMatch, addMessage, cleanupPeer, flushCandidates, handleOffer, notify, resetToIdle, setState, stopMedia, token]);

  useEffect(() => { const list = messageListRef.current; if (list) list.scrollTop = list.scrollHeight; }, [messages]);

  const startMatch = async () => {
    setBusy(true); setState('searching', 'Finding someone…');
    try { await beginMedia(); }
    catch { notify('Media could not start. You can still match and use text chat.', 'error'); }
    socketRef.current?.emit('match:join');
  };
  const nextMatch = () => { cleanupPeer(); setMessages([]); setBusy(true); setState('searching', 'Finding someone new…'); socketRef.current?.emit('match:next'); };
  const leaveMatch = () => { socketRef.current?.emit('match:leave'); resetToIdle(); };
  const toggleTrack = (kind) => {
    const track = kind === 'video' ? localStreamRef.current?.getVideoTracks()[0] : localStreamRef.current?.getAudioTracks()[0];
    if (!track) return;
    track.enabled = !track.enabled;
    if (kind === 'video') setCameraOn(track.enabled); else setMicOn(track.enabled);
  };
  const sendMessage = (event) => {
    event.preventDefault(); const text = messageText.trim(); if (!text || !activeSessionRef.current) return;
    socketRef.current?.emit('chat:message', { sessionId: activeSessionRef.current, text }); setMessageText('');
  };
  const uploadFile = async (event) => {
    const file = event.target.files?.[0]; if (!file || !activeSessionRef.current) return;
    setSelectedFile(file); setUploading(true); setPreview(`Sharing ${file.name}…`);
    const data = new FormData(); data.append('file', file);
    try { await api(`/chat/sessions/${activeSessionRef.current}/attachments`, token, { method: 'POST', body: data, headers: {} }); setPreview(''); setSelectedFile(null); }
    catch (error) { setPreview(error.message); notify(error.message, 'error'); }
    finally { setUploading(false); event.target.value = ''; }
  };
  const logout = async () => { try { await api('/auth/logout', token, { method: 'POST' }); } catch { /* Clear the browser session even if the API is offline. */ } socketRef.current?.disconnect(); stopMedia(); localStorage.removeItem(tokenKey); window.location.replace('/auth.html'); };

  return <div className="random-chat-page">
    <header className="chat-header"><a className="wordmark" href="/dashboard.html">UNI<span>CHAT</span><i>®</i></a><div className="chat-header-right"><span className="privacy-label">UNIVERSITY STUDENTS ONLY</span><button className="text-button" type="button" onClick={logout}>Log out ↗</button></div></header>
    <main className="chat-layout">
      <section className="stage" aria-label="Video conversation"><div className="stage-top"><a href="/dashboard.html" className="back-link">← Home</a><span className="state-pill" data-state={connection.state}><i/><span>{connection.text}</span></span></div><div className="video-grid"><div className="remote-video"><video ref={remoteVideoRef} autoPlay playsInline/><div className="video-placeholder" hidden={remoteReady}><span className="placeholder-mark">✳</span><strong>{connection.state === 'connected' ? `${peerName || 'YOUR STUDENT'} IS HERE.` : <>YOUR NEXT<br/>HELLO IS OUT THERE.</>}</strong><span>{connection.state === 'connected' ? 'Your audio and text connection is active. Their camera is unavailable.' : 'Start matching to meet another student.'}</span></div>{peerName && <span className="video-name">{peerName}</span>}</div><div className="local-video"><video ref={localVideoRef} autoPlay muted playsInline/><span>YOU</span></div></div>
        <div className="call-controls"><button className="control-button" type="button" disabled={!cameraAvailable} onClick={() => toggleTrack('video')}>{cameraAvailable ? (cameraOn ? 'Camera on' : 'Camera off') : 'Camera unavailable'}</button><button className="control-button" type="button" disabled={!microphoneAvailable} onClick={() => toggleTrack('audio')}>{microphoneAvailable ? (micOn ? 'Mic on' : 'Mic muted') : 'Mic unavailable'}</button><button className="primary-button" type="button" disabled={busy || connection.state === 'connected'} onClick={() => void startMatch()}>Find a student ↗</button><button className="control-button" type="button" disabled={!connected} onClick={nextMatch}>Next student ↗</button><button className="leave-button" type="button" disabled={!connected} onClick={leaveMatch}>Leave</button></div><p className="secure-note">If the camera is busy in another tab, UniChat will continue with audio/text where available. Camera and microphone need localhost or HTTPS.</p>
      </section>
      <aside className="conversation" aria-label="Conversation"><div className="conversation-heading"><div><p className="eyebrow">SAY HELLO</p><h1>THE CHAT.</h1></div><span className="chat-spark">✳</span></div><div ref={messageListRef} className="messages" aria-live="polite">{messages.length ? messages.map((item, index) => <article className={`message${item.senderId === currentUserIdRef.current ? ' mine' : ''}`} key={`${item.id || item.createdAt}-${index}`}><span className="message-author">{item.senderName || 'Student'}</span>{item.type === 'text' ? <span>{item.text || ''}</span> : item.attachment && <Attachment attachment={item.attachment}/>}<time className="message-time" dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time></article>) : <div className="empty-chat">Messages with your new connection will show up here.</div>}</div>{preview && <div className="attachment-preview">{preview}</div>}<form className="message-form" onSubmit={sendMessage}><input maxLength={2000} placeholder="Write a message…" autoComplete="off" disabled={!connected} aria-label="Message" value={messageText} onChange={(event) => setMessageText(event.target.value)}/><button type="submit" disabled={!connected || !messageText.trim()} aria-label="Send message">↗</button></form><div className="share-row"><label htmlFor="file-input" className="share-button" aria-disabled={!connected || uploading}>＋ Share a file <small>10 MB max</small></label><input id="file-input" type="file" accept=".jpg,.jpeg,.png,.gif,.webp,.pdf,.txt,image/jpeg,image/png,image/gif,image/webp,application/pdf,text/plain" disabled={!connected || uploading} onChange={uploadFile}/><span>JPG, PNG, GIF, WEBP, PDF, TXT</span>{selectedFile && <span>{selectedFile.name}</span>}</div></aside>
    </main>
    {toast && <p className="app-message visible" data-kind={toast.kind} role="status" aria-live="polite">{toast.text}</p>}
  </div>;
}

function Attachment({ attachment }) {
  if (!attachment.blobUrl) return <span>{attachment.filename} (unavailable)</span>;
  return <>{attachment.mimeType.startsWith('image/') && <img src={attachment.blobUrl} alt={attachment.filename}/>}<a className="download-link" href={attachment.blobUrl} download={attachment.filename}>Download {attachment.filename} ({Math.ceil(attachment.size / 1024)} KB)</a></>;
}
