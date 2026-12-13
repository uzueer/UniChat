import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { Avatar } from '../components/Avatar.jsx';
import { API_BASE_URL, apiUrl } from '../config/api.js';
import { fallbackIceServers, loadIceServers } from '../config/iceServers.js';
import '../styles/spaces.css';

const tokenKey = 'unichat_access_token';
const token = localStorage.getItem(tokenKey);

async function request(path, options = {}) {
  const response = await fetch(apiUrl(path), { ...options, headers: { Authorization: `Bearer ${token}`, ...options.headers } });
  const payload = await response.json().catch(() => ({}));
  if (response.status === 401) { localStorage.removeItem(tokenKey); window.location.replace('/auth.html'); }
  if (!response.ok) throw new Error(payload.error || 'Could not complete that request.');
  return payload;
}

function stopStream(stream) { stream?.getTracks().forEach((track) => track.stop()); }

function RemoteAudio({ stream, name }) {
  const audioRef = useRef(null);
  useEffect(() => { if (audioRef.current) audioRef.current.srcObject = stream; }, [stream]);
  return <audio ref={audioRef} autoPlay aria-label={`Audio from ${name}`}/>;
}

export default function SpacesPage() {
  const [user, setUser] = useState(null);
  const userRef = useRef(null);
  const iceServersRef = useRef(fallbackIceServers);
  const [rooms, setRooms] = useState([]);
  const [activeRoom, setActiveRoom] = useState(null);
  const activeRoomRef = useRef(null);
  const [localStream, setLocalStream] = useState(null);
  const localStreamRef = useRef(null);
  const [remoteStreams, setRemoteStreams] = useState([]);
  const [connected, setConnected] = useState(false);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [muted, setMuted] = useState(true);
  const socketRef = useRef(null);
  const peersRef = useRef(new Map());
  const pendingIceRef = useRef(new Map());
  const makePeerRef = useRef(null);
  const notifyTimer = useRef(null);
  activeRoomRef.current = activeRoom;
  localStreamRef.current = localStream;
  userRef.current = user;

  const notify = useCallback((message, kind = 'info') => {
    setNotice(`${kind}:${message}`);
    clearTimeout(notifyTimer.current);
    notifyTimer.current = setTimeout(() => setNotice(''), 4000);
  }, []);
  const loadRooms = useCallback(async () => {
    try { const result = await request('/spaces'); setRooms(result.spaces); setError(''); }
    catch (reason) { setError(reason.message); }
  }, []);

  const closePeers = useCallback(() => {
    for (const { connection } of peersRef.current.values()) connection.close();
    peersRef.current.clear(); pendingIceRef.current.clear(); setRemoteStreams([]);
  }, []);

  const makePeer = useCallback((remoteUserId) => {
    const existing = peersRef.current.get(remoteUserId);
    if (existing) return existing.connection;
    const room = activeRoomRef.current;
    const currentUser = userRef.current;
    if (!room || !currentUser) return null;
    const mine = room.participants.find((person) => person.userId === currentUser.id);
    const other = room.participants.find((person) => person.userId === remoteUserId);
    if (!mine || !other) return null;
    const iCanSpeak = mine.role !== 'listener' && localStreamRef.current;
    const theyCanSpeak = other.role !== 'listener';
    if (!iCanSpeak && !theyCanSpeak) return null;

    const connection = new RTCPeerConnection({ iceServers: iceServersRef.current });
    peersRef.current.set(remoteUserId, { connection, name: other.displayName });
    if (iCanSpeak) localStreamRef.current.getAudioTracks().forEach((track) => connection.addTrack(track, localStreamRef.current));
    else connection.addTransceiver('audio', { direction: 'recvonly' });
    connection.ontrack = (event) => {
      const stream = event.streams[0];
      if (stream) setRemoteStreams((current) => [...current.filter((item) => item.userId !== remoteUserId), { userId: remoteUserId, name: other.displayName, stream }]);
    };
    connection.onicecandidate = (event) => {
      if (event.candidate) socketRef.current?.emit('space:signal', { spaceId: room.space.id, toUserId: remoteUserId, signalType: 'ice', payload: event.candidate.toJSON() });
    };
    connection.onconnectionstatechange = () => {
      if (connection.connectionState === 'failed' || connection.connectionState === 'closed') {
        setRemoteStreams((current) => current.filter((item) => item.userId !== remoteUserId));
      }
    };

    const offerer = iCanSpeak && (!theyCanSpeak || currentUser.id.localeCompare(remoteUserId) < 0);
    if (offerer) void connection.createOffer().then(async (offer) => {
      if (peersRef.current.get(remoteUserId)?.connection !== connection) return;
      await connection.setLocalDescription(offer);
      socketRef.current?.emit('space:signal', { spaceId: room.space.id, toUserId: remoteUserId, signalType: 'offer', payload: connection.localDescription });
    }).catch(() => notify('Could not start the audio connection to one participant.', 'error'));
    return connection;
  }, [notify]);
  makePeerRef.current = makePeer;

  useEffect(() => {
    const room = activeRoom;
    if (!room || !user) return undefined;
    closePeers();
    const mine = room.participants.find((person) => person.userId === user.id);
    if (!mine) return undefined;
    for (const person of room.participants) {
      if (person.userId !== user.id) makePeer(person.userId);
    }
    return () => closePeers();
  }, [activeRoom?.participants.map((person) => `${person.userId}:${person.role}`).sort().join('|'), user?.id, localStream, closePeers, makePeer]);

  useEffect(() => {
    if (!token) { window.location.replace('/auth.html'); return undefined; }
    let mounted = true;
    Promise.all([
      request('/auth/me'),
      request('/spaces'),
      loadIceServers(token).catch(() => fallbackIceServers),
    ]).then(([profile, roomList, iceServers]) => {
      if (!mounted) return;
      iceServersRef.current = iceServers;
      setUser(profile.user); setRooms(roomList.spaces);
      const socket = io(API_BASE_URL || '/', { auth: { token } }); socketRef.current = socket;
      socket.on('connect', () => { setConnected(true); setError(''); void loadRooms(); });
      socket.on('disconnect', () => {
        setConnected(false); setBusy(false); closePeers();
        if (activeRoomRef.current) {
          stopStream(localStreamRef.current); localStreamRef.current = null; setLocalStream(null);
          activeRoomRef.current = null; setActiveRoom(null); setMuted(true);
          notify('Your live connection ended. Rejoin a room when you are connected again.', 'error');
        }
        void loadRooms();
      });
      socket.on('connect_error', () => setError('Live room connection is unavailable. Reconnect and try again.'));
      socket.on('profile:updated', ({ userId, avatar }) => {
        setUser((current) => current?.id === userId ? { ...current, avatar } : current);
        setActiveRoom((current) => current ? { ...current, participants: current.participants.map((person) => person.userId === userId ? { ...person, avatar } : person) } : current);
      });
      socket.on('space:error', (payload) => { setBusy(false); setError(payload.message); });
      socket.on('space:state', (snapshot) => {
        activeRoomRef.current = snapshot; setActiveRoom(snapshot); setBusy(false); setError('');
        const own = snapshot.participants.find((person) => person.userId === profile.user.id);
        setMuted(own?.muted ?? true); void loadRooms();
      });
      socket.on('space:speaker-approved', () => notify('The host approved your request. Your microphone is muted until you turn it on.'));
      socket.on('space:speaker-rejected', () => notify('The host declined your request to speak.'));
      socket.on('space:speaker-request', (payload) => notify(`${payload.displayName} would like to speak.`));
      socket.on('space:removed', () => { closePeers(); stopStream(localStreamRef.current); localStreamRef.current = null; setLocalStream(null); setActiveRoom(null); notify('The host removed you from the room.', 'error'); void loadRooms(); });
      socket.on('space:ended', () => { closePeers(); stopStream(localStreamRef.current); localStreamRef.current = null; setLocalStream(null); setActiveRoom(null); setMuted(true); notify('The host ended this room.'); void loadRooms(); });
      socket.on('space:participant-left', () => { void loadRooms(); });
      socket.on('space:signal', async ({ fromUserId, signalType, payload }) => {
        const room = activeRoomRef.current;
        if (!room) return;
        const connection = makePeerRef.current?.(fromUserId);
        if (!connection) return;
        try {
          if (signalType === 'offer') {
            await connection.setRemoteDescription(payload);
            const queued = pendingIceRef.current.get(fromUserId) || [];
            pendingIceRef.current.delete(fromUserId);
            for (const candidate of queued) await connection.addIceCandidate(candidate).catch(() => undefined);
            const answer = await connection.createAnswer(); await connection.setLocalDescription(answer);
            socket.emit('space:signal', { spaceId: room.space.id, toUserId: fromUserId, signalType: 'answer', payload: connection.localDescription });
          } else if (signalType === 'answer') {
            await connection.setRemoteDescription(payload);
            const queued = pendingIceRef.current.get(fromUserId) || [];
            pendingIceRef.current.delete(fromUserId);
            for (const candidate of queued) await connection.addIceCandidate(candidate).catch(() => undefined);
          } else if (signalType === 'ice') {
            if (connection.remoteDescription) await connection.addIceCandidate(payload).catch(() => undefined);
            else pendingIceRef.current.set(fromUserId, [...(pendingIceRef.current.get(fromUserId) || []), payload]);
          }
        } catch { notify('The audio connection failed to negotiate with one participant.', 'error'); }
      });
    }).catch((reason) => { if (mounted) setError(reason.message); });
    return () => {
      mounted = false; socketRef.current?.disconnect(); closePeers(); stopStream(localStreamRef.current); clearTimeout(notifyTimer.current);
    };
  }, [closePeers, loadRooms, notify]);

  const joinRoom = (spaceId) => {
    if (!connected || busy) return;
    setBusy(true); setError('Joining room…'); socketRef.current?.emit('space:join', spaceId);
  };
  const createRoom = async (event) => {
    event.preventDefault();
    if (!connected || busy) return;
    const cleanTitle = title.trim();
    if (cleanTitle.length < 3 || cleanTitle.length > 70) { setError('Give your room a title between 3 and 70 characters.'); return; }
    setBusy(true); setError('Allow microphone access to start your room.');
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      stream.getAudioTracks().forEach((track) => { track.enabled = false; });
      const result = await request('/spaces', { method: 'POST', body: JSON.stringify({ title: cleanTitle }), headers: { 'Content-Type': 'application/json' } });
      setLocalStream(stream); localStreamRef.current = stream; setTitle(''); setError('Connecting to your room…');
      socketRef.current?.emit('space:join', result.space.id);
      void loadRooms();
    } catch (reason) {
      stopStream(stream); setBusy(false); setError(reason.message || 'Could not start the room.');
    }
  };
  const requestToSpeak = async () => {
    if (!connected || !activeRoom) return;
    setBusy(true);
    try {
      if (!localStreamRef.current) {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        stream.getAudioTracks().forEach((track) => { track.enabled = false; });
        setLocalStream(stream); localStreamRef.current = stream;
      }
      socketRef.current?.emit('space:speaker-request');
      setBusy(false); notify('Request sent. Wait for the host to respond.');
    } catch (reason) { setBusy(false); notify(reason.message || 'Microphone access is required to request a speaking turn.', 'error'); }
  };
  const toggleMute = () => {
    const track = localStreamRef.current?.getAudioTracks()[0];
    if (!track || !activeRoom) return;
    const nextMuted = !muted;
    track.enabled = !nextMuted; setMuted(nextMuted);
    socketRef.current?.emit('space:mute-state', nextMuted);
  };
  const leaveRoom = () => {
    socketRef.current?.emit('space:leave'); closePeers(); stopStream(localStreamRef.current); localStreamRef.current = null; setLocalStream(null); setActiveRoom(null); setMuted(true); setBusy(false); void loadRooms();
  };
  const endRoom = () => {
    socketRef.current?.emit('space:end'); closePeers(); stopStream(localStreamRef.current); localStreamRef.current = null; setLocalStream(null); setActiveRoom(null); setMuted(true); void loadRooms();
  };
  const hostId = activeRoom?.space.hostId;
  const isHost = Boolean(user && activeRoom && hostId === user.id);
  const ownParticipant = activeRoom?.participants.find((person) => person.userId === user?.id);
  const pendingRequests = useMemo(() => activeRoom?.participants.filter((person) => person.requestStatus === 'pending') || [], [activeRoom]);

  return <div className="spaces-page">
    <header className="spaces-header"><a className="spaces-wordmark" href="/dashboard.html">UNI<span>CHAT</span><i>®</i></a><nav aria-label="Main navigation"><a href="/dashboard.html">Home</a><a href="/random-chat.html">Discover</a><a href="/community.html">Community</a><a href="/spaces.html" aria-current="page">Spaces</a></nav><span className={`spaces-connection${connected ? ' online' : ''}`}><i/>{connected ? 'LIVE CONNECTION' : 'CONNECTING'}</span></header>
    <main className="spaces-main">
      <div className="spaces-intro"><p className="spaces-eyebrow"><i/> UNI CHAT AUDIO</p><h1>LIVE CAMPUS <em>ROOMS.</em></h1><p>Drop in, listen along, or take the mic when the host invites you.</p></div>
      {error && <p className="spaces-message error" role="status">{error}</p>}
      {!activeRoom ? <div className="spaces-columns"><section className="spaces-create panel"><div className="panel-kicker">HOST A CONVERSATION</div><h2>Start a room.</h2><p>Your microphone stays muted until you choose to speak.</p><form onSubmit={createRoom}><label htmlFor="space-title">Room title</label><input id="space-title" maxLength={70} minLength={3} placeholder="What are we talking about?" value={title} onChange={(event) => setTitle(event.target.value)} required/><button className="space-primary" type="submit" disabled={!connected || busy}>{busy ? 'Starting…' : 'Start a room ↗'}</button></form><small>Audio-only · Up to 6 participants · Small local mesh room</small></section>
        <section className="spaces-list"><div className="spaces-list-heading"><div><div className="panel-kicker">ON CAMPUS RIGHT NOW</div><h2>Open rooms</h2></div><button type="button" onClick={() => void loadRooms()}>Refresh ↻</button></div>{rooms.length ? <div className="space-cards">{rooms.map((room) => <article className="space-room-card" key={room.id}><div className="space-room-mark" aria-hidden="true">◖))</div><div className="space-room-copy"><h3>{room.title}</h3><p>Hosted by {room.host.displayName}</p><small>{room.participantCount} / 6 listening and speaking</small></div><button type="button" disabled={!connected || busy} onClick={() => joinRoom(room.id)}>Join ↗</button></article>)}</div> : <div className="spaces-empty">No live rooms yet. Start one for your campus.</div>}</section></div>
        : <section className="active-space panel"><div className="active-space-top"><div><div className="panel-kicker">LIVE AUDIO ROOM</div><h2>{activeRoom.space.title}</h2><p>Hosted by {activeRoom.space.hostName} · {activeRoom.participantCount} / 6 participants</p></div><span className="live-badge"><i/> LIVE</span></div>
          <div className="space-participants"><h3>People in the room</h3>{activeRoom.participants.map((person) => <article className="space-person" key={person.userId}><span className="space-person-avatar"><Avatar name={person.displayName} image={person.avatar} className="space-avatar-inner" imageClassName="space-avatar-image"/></span><span className="space-person-name"><strong>{person.displayName}{person.userId === user?.id ? ' · You' : ''}</strong><small>{person.role === 'host' ? 'Host' : person.role === 'speaker' ? (person.muted ? 'Speaker · muted' : 'Speaking') : person.requestStatus === 'pending' ? 'Requesting to speak' : 'Listener'}</small></span>{person.role !== 'listener' && <span className="person-mic" aria-label={person.muted ? 'Muted' : 'Microphone on'}>{person.muted ? 'MIC OFF' : 'MIC ON'}</span>}{person.requestStatus === 'pending' && isHost && <div className="request-actions"><button type="button" onClick={() => socketRef.current?.emit('space:speaker-approve', person.userId)}>Approve</button><button type="button" onClick={() => socketRef.current?.emit('space:speaker-reject', person.userId)}>Decline</button></div>}{isHost && person.userId !== user?.id && <button className="remove-person" type="button" onClick={() => socketRef.current?.emit('space:participant-remove', person.userId)}>Remove</button>}</article>)}</div>
          <div className="space-controls">{ownParticipant?.role === 'listener' ? <button className="space-primary" type="button" disabled={busy || ownParticipant.requestStatus === 'pending'} onClick={() => void requestToSpeak()}>{ownParticipant.requestStatus === 'pending' ? 'Request pending…' : ownParticipant.requestStatus === 'rejected' ? 'Request to speak again' : 'Request to speak'}</button> : <button className={`space-primary${muted ? '' : ' unmute'}`} type="button" disabled={!localStream} onClick={toggleMute}>{muted ? 'Unmute microphone' : 'Mute microphone'}</button>}{isHost ? <button className="space-end" type="button" onClick={endRoom}>End room</button> : <button className="space-leave" type="button" onClick={leaveRoom}>Leave room</button>}</div>
          <div className="audio-streams" aria-label="Room audio">{remoteStreams.map((item) => <RemoteAudio key={item.userId} stream={item.stream} name={item.name}/>)}</div>
        </section>}
      <aside className="spaces-note"><strong>Small-room audio preview</strong><span>This local MVP uses peer-to-peer WebRTC mesh and is capped at 6 people. It is for small campus conversations, not large events.</span></aside>
    </main>
    {notice && <div className={`spaces-toast ${notice.startsWith('error:') ? 'error' : ''}`} role="status">{notice.slice(notice.indexOf(':') + 1)}</div>}
  </div>;
}
