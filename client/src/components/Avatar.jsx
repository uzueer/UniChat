import { useEffect, useState } from 'react';

const tokenKey = 'unichat_access_token';
const apiBase = ['localhost', '127.0.0.1'].includes(window.location.hostname) ? 'http://localhost:8000' : '';
const privateImage = (src) => typeof src === 'string' && (src.startsWith('/auth/profile-picture/') || /^\/community\/posts\/[^/]+\/image$/.test(src));
const initials = (name) => name?.trim().split(/\s+/).slice(0, 2).map((part) => part[0] || '').join('').toUpperCase() || 'U';

function useImageSource(src) {
  const [source, setSource] = useState('');
  useEffect(() => {
    let active = true;
    let objectUrl;
    if (!src) { setSource(''); return undefined; }
    if (!privateImage(src)) { setSource(src); return undefined; }
    setSource('');
    const token = localStorage.getItem(tokenKey);
    if (!token) return undefined;
    fetch(`${apiBase}${src}`, { headers: { Authorization: `Bearer ${token}` } })
      .then((response) => { if (!response.ok) throw new Error('Image unavailable'); return response.blob(); })
      .then((blob) => {
        objectUrl = URL.createObjectURL(blob);
        if (active) setSource(objectUrl);
        else URL.revokeObjectURL(objectUrl);
      })
      .catch(() => { if (active) setSource(''); });
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [src]);
  return source;
}

export function Avatar({ name, image, className = 'post-avatar', imageClassName = 'post-avatar-image' }) {
  const source = useImageSource(image);
  return <span className={className} aria-hidden="true">{source ? <img className={imageClassName} src={source} alt=""/> : initials(name)}</span>;
}

export function AuthenticatedImage({ src, alt, className, onLoad, onError }) {
  const source = useImageSource(src);
  if (!source) return <span className={`${className || ''} private-image-loading`} role="img" aria-label={alt || 'Image loading'}>{alt || 'Image loading'}</span>;
  return <img className={className} src={source} alt={alt || ''} onLoad={onLoad} onError={onError}/>;
}
