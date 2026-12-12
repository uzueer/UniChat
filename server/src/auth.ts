import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import jwt, { type JwtPayload } from 'jsonwebtoken';
import { User } from './models/User';

const accessTokenLifetime = '8h';
const otpLifetimeMs = 10 * 60 * 1000;
const maxOtpAttempts = 5;

export function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET?.trim();
  if (!secret || secret.length < 32 || /replace-with|change-me|dev-secret|example/i.test(secret)) {
    throw new Error('JWT_SECRET must be set to a random value of at least 32 characters.');
  }
  return secret;
}

export function getApprovedDomains(): string[] {
  return (process.env.UNIVERSITY_EMAIL_DOMAINS ?? '')
    .split(',')
    .map((domain) => domain.trim().toLowerCase().replace(/^@/, ''))
    .filter(Boolean);
}

export function isDevelopmentOtpEnabled(): boolean {
  return process.env.NODE_ENV === 'development' && process.env.DEV_OTP_MODE === 'true';
}

export function validateAuthConfiguration(): void {
  getJwtSecret();
  if (getApprovedDomains().length === 0) {
    throw new Error('UNIVERSITY_EMAIL_DOMAINS must list at least one approved domain.');
  }
}

export function makeVerificationCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, '0');
}

export function hashVerificationCode(email: string, code: string): string {
  return createHmac('sha256', getJwtSecret()).update(`${email}:${code}`).digest('hex');
}

export function verificationCodeMatches(email: string, code: string, storedHash: string): boolean {
  const actualHash = new Uint8Array([...Buffer.from(hashVerificationCode(email, code), 'hex')]);
  const expectedHash = new Uint8Array([...Buffer.from(storedHash, 'hex')]);
  return actualHash.length === expectedHash.length && timingSafeEqual(actualHash, expectedHash);
}

export function signAccessToken(userId: string): string {
  return jwt.sign({}, getJwtSecret(), { subject: userId, expiresIn: accessTokenLifetime });
}

export function getAccessTokenUserId(token: string): string | null {
  try {
    const payload = jwt.verify(token, getJwtSecret());
    return typeof payload === 'object' && typeof (payload as JwtPayload).sub === 'string'
      ? (payload as JwtPayload).sub as string
      : null;
  } catch {
    return null;
  }
}

export function authenticatedSocketUserId(token: unknown): string | null {
  return typeof token === 'string' ? getAccessTokenUserId(token) : null;
}

declare global {
  namespace Express {
    interface Request {
      userId?: string;
    }
  }
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const authorization = req.header('authorization');
  const match = authorization?.match(/^Bearer\s+(.+)$/i);
  const userId = match ? getAccessTokenUserId(match[1]) : null;
  if (!userId) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  req.userId = userId;
  next();
}

export async function getPublicUser(userId: string) {
  const user = await User.findById(userId).select('displayName avatar emailVerified');
  if (!user) return null;
  return {
    id: user.id,
    displayName: user.displayName,
    avatar: user.avatar ?? null,
    emailVerified: user.emailVerified,
  };
}

export const verificationSettings = { otpLifetimeMs, maxOtpAttempts };
