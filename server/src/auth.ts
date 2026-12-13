import type { NextFunction, Request, Response } from 'express';
import jwt, { type JwtPayload } from 'jsonwebtoken';
import { User } from './models/User';

const accessTokenLifetime = '8h';

export function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET?.trim();
  if (!secret || secret.length < 32 || /replace-with|change-me|dev-secret|example/i.test(secret)) {
    throw new Error('JWT_SECRET must be set to a random value of at least 32 characters.');
  }
  return secret;
}

export function validateAuthConfiguration(): void {
  getJwtSecret();
}

export function signAccessToken(userId: string): string {
  return jwt.sign({}, getJwtSecret(), { issuer: 'unichat-google', subject: userId, expiresIn: accessTokenLifetime });
}

export function getAccessTokenUserId(token: string): string | null {
  try {
    const payload = jwt.verify(token, getJwtSecret(), { issuer: 'unichat-google' });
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
  const user = await User.findById(userId).select('displayName avatar emailVerified emailDomain communityId communityMembershipStatus');
  if (!user) return null;
  return {
    id: user.id,
    displayName: user.displayName,
    avatar: user.avatar ?? null,
    emailVerified: user.emailVerified,
    emailDomain: user.emailDomain ?? null,
    communityId: user.communityId ? String(user.communityId) : null,
    communityMembershipStatus: user.communityMembershipStatus,
  };
}
