import { createHmac } from 'node:crypto';

function commaSeparatedValues(value: string | undefined): string[] {
  return (value ?? '').split(',').map((item) => item.trim()).filter(Boolean);
}

export function getIceServers(userId: string): { iceServers: Array<Record<string, string | string[]>>; turnAvailable: boolean } {
  const stunUrls = commaSeparatedValues(process.env.STUN_URLS || 'stun:stun.l.google.com:19302');
  const turnUrls = commaSeparatedValues(process.env.TURN_URLS);
  const sharedSecret = process.env.TURN_SHARED_SECRET?.trim();
  const iceServers: Array<Record<string, string | string[]>> = stunUrls.length ? [{ urls: stunUrls }] : [];

  if (!turnUrls.length || !sharedSecret) return { iceServers, turnAvailable: false };

  // Coturn's REST authentication format accepts short-lived credentials:
  // username is an expiry timestamp plus user identifier; password is HMAC-SHA1.
  const expiresAt = Math.floor(Date.now() / 1000) + 60 * 60;
  const username = `${expiresAt}:${userId}`;
  const credential = createHmac('sha1', sharedSecret).update(username).digest('base64');
  iceServers.push({ urls: turnUrls, username, credential });
  return { iceServers, turnAvailable: true };
}
