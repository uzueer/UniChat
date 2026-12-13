import { useEffect, useRef, useState } from 'react';
import { Avatar } from './Avatar.jsx';
import { uploadFormData } from './upload.js';
import './profile-picture.css';

const apiBase = ['localhost', '127.0.0.1'].includes(window.location.hostname) ? 'http://localhost:8000' : '';
const tokenKey = 'unichat_access_token';
const allowedTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);

function drawCrop(canvas, image, zoom, offset, outputSize = 260) {
  if (!canvas || !image) return;
  canvas.width = outputSize; canvas.height = outputSize;
  const context = canvas.getContext('2d');
  const scale = Math.max(outputSize / image.naturalWidth, outputSize / image.naturalHeight) * zoom;
  const width = image.naturalWidth * scale;
  const height = image.naturalHeight * scale;
  const maxX = Math.max(0, (width - outputSize) / 2);
  const maxY = Math.max(0, (height - outputSize) / 2);
  const x = Math.max(-maxX, Math.min(maxX, offset.x));
  const y = Math.max(-maxY, Math.min(maxY, offset.y));
  context.clearRect(0, 0, outputSize, outputSize);
  context.drawImage(image, (outputSize - width) / 2 + x, (outputSize - height) / 2 + y, width, height);
}

export default function ProfilePictureEditor({ user, onClose, onUpdated }) {
  const [file, setFile] = useState(null);
  const [image, setImage] = useState(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const canvasRef = useRef(null);
  const dragRef = useRef(null);
  const fileInputRef = useRef(null);

  useEffect(() => {
    if (!file) { setImage(null); return undefined; }
    const imageUrl = URL.createObjectURL(file);
    const preview = new Image();
    preview.onload = () => { setImage(preview); setZoom(1); setOffset({ x: 0, y: 0 }); };
    preview.onerror = () => setError('This image could not be opened. Try a different file.');
    preview.src = imageUrl;
    return () => URL.revokeObjectURL(imageUrl);
  }, [file]);

  useEffect(() => { drawCrop(canvasRef.current, image, zoom, offset); }, [image, zoom, offset]);

  const selectImage = (event) => {
    const nextFile = event.target.files?.[0];
    event.target.value = '';
    if (!nextFile) return;
    if (!allowedTypes.has(nextFile.type)) { setError('Choose a JPG, PNG, or WEBP image.'); return; }
    if (nextFile.size > 5 * 1024 * 1024) { setError('Choose an image smaller than 5 MB.'); return; }
    setError(''); setFile(nextFile);
  };

  const dragStart = (event) => {
    if (!image) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { x: event.clientX, y: event.clientY, offset };
  };
  const dragMove = (event) => {
    if (!dragRef.current) return;
    const ratio = canvasRef.current.width / canvasRef.current.clientWidth;
    setOffset({
      x: dragRef.current.offset.x + (event.clientX - dragRef.current.x) * ratio,
      y: dragRef.current.offset.y + (event.clientY - dragRef.current.y) * ratio,
    });
  };

  const save = async () => {
    if (!image || busy) return;
    setBusy(true); setProgress(0); setError('');
    try {
      const output = document.createElement('canvas');
      drawCrop(output, image, zoom, offset, 512);
      const blob = await new Promise((resolve) => output.toBlob(resolve, 'image/jpeg', 0.92));
      if (!blob) throw new Error('The cropped image could not be prepared.');
      const form = new FormData(); form.append('image', blob, 'profile-picture.jpg');
      const result = await uploadFormData('/auth/me/profile-picture', form, setProgress, 'PUT');
      onUpdated(result.user); onClose();
    } catch (reason) { setError(reason.message || 'Profile picture could not be saved.'); }
    finally { setBusy(false); }
  };

  const remove = async () => {
    if (busy || !user?.avatar) return;
    setBusy(true); setError('');
    try {
      const token = localStorage.getItem(tokenKey);
      const response = await fetch(`${apiBase}/auth/me/profile-picture`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Profile picture could not be removed.');
      onUpdated(result.user); onClose();
    } catch (reason) { setError(reason.message); }
    finally { setBusy(false); }
  };

  return <div className="profile-picture-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <section className="profile-picture-dialog" role="dialog" aria-modal="true" aria-labelledby="profile-picture-title">
      <button className="profile-picture-close" type="button" aria-label="Close profile picture editor" disabled={busy} onClick={onClose}>×</button>
      <p className="profile-picture-kicker">YOUR PROFILE</p><h2 id="profile-picture-title">Profile picture</h2>
      <p className="profile-picture-description">Choose a photo, then drag to reposition and zoom to crop.</p>
      <div className="profile-picture-preview">
        {image ? <canvas ref={canvasRef} onPointerDown={dragStart} onPointerMove={dragMove} onPointerUp={() => { dragRef.current = null; }} onPointerCancel={() => { dragRef.current = null; }} aria-label="Drag to reposition your crop"/> : <Avatar name={user?.displayName} image={user?.avatar} className="profile-picture-current" imageClassName="profile-picture-current-image"/>}
      </div>
      {image && <label className="profile-picture-zoom">Zoom <input type="range" min="1" max="3" step="0.01" value={zoom} onChange={(event) => setZoom(Number(event.target.value))}/></label>}
      <input ref={fileInputRef} className="profile-picture-file" type="file" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp" onChange={selectImage}/>
      {progress > 0 && <div className="profile-picture-progress" role="status"><span style={{ width: `${progress}%` }}/><small>Uploading {progress}%</small></div>}
      {error && <p className="profile-picture-error" role="alert">{error}</p>}
      <div className="profile-picture-actions"><button type="button" onClick={() => fileInputRef.current?.click()} disabled={busy}>{file ? 'Choose another' : user?.avatar ? 'Replace picture' : 'Choose picture'}</button>{user?.avatar && <button className="profile-picture-remove" type="button" onClick={() => void remove()} disabled={busy}>Remove</button>}{image && <button className="profile-picture-save" type="button" onClick={() => void save()} disabled={busy}>{busy ? 'Saving…' : 'Save picture'}</button>}</div>
      <small className="profile-picture-formats">JPG, PNG or WEBP · 5 MB max</small>
    </section>
  </div>;
}
