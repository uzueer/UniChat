import { apiUrl } from './api.js';

export const fallbackIceServers = [{ urls: 'stun:stun.l.google.com:19302' }];

export async function loadIceServers(token) {
  const response = await fetch(apiUrl('/auth/ice-servers'), {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw new Error('Could not load media connection settings.');
  const result = await response.json();
  return Array.isArray(result.iceServers) && result.iceServers.length ? result.iceServers : fallbackIceServers;
}
