import { Router, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import { EmailVerification } from './models/EmailVerification';
import { User } from './models/User';
import {
  getApprovedDomains,
  getPublicUser,
  hashVerificationCode,
  isDevelopmentOtpEnabled,
  makeVerificationCode,
  requireAuth,
  signAccessToken,
  verificationCodeMatches,
  verificationSettings,
} from './auth';

export const authRouter = Router();

const authRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 12,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Try again later.' },
});

function asyncHandler(handler: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response, next: (error?: unknown) => void) => {
    void handler(req, res).catch(next);
  };
}

function normalizedEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return email;
}

function validPassword(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const bytes = Buffer.byteLength(value, 'utf8');
  return bytes >= 12 && bytes <= 72;
}

function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
}

authRouter.post('/register', authRateLimit, asyncHandler(async (req, res) => {
  const displayName = typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : '';
  const email = normalizedEmail(req.body?.email);
  const password = req.body?.password;

  if (displayName.length < 2 || displayName.length > 40 || !email || !validPassword(password)) {
    res.status(400).json({ error: 'Enter a display name, valid university email, and password of 12 to 72 bytes.' });
    return;
  }

  const domain = email.slice(email.lastIndexOf('@') + 1);
  if (!getApprovedDomains().includes(domain)) {
    res.status(403).json({ error: 'Registration requires an approved university email address.' });
    return;
  }

  if (!isDevelopmentOtpEnabled()) {
    res.status(503).json({ error: 'Email delivery is not configured. Development OTP mode is available only outside production.' });
    return;
  }

  const existingUser = await User.findOne({ email });
  if (existingUser?.emailVerified) {
    res.status(409).json({ error: 'An account already exists for this email.' });
    return;
  }

  const passwordHash = await bcrypt.hash(password, 12);
  let user;
  try {
    if (existingUser) {
      existingUser.displayName = displayName;
      existingUser.passwordHash = passwordHash;
      existingUser.universityDomain = domain;
      user = await existingUser.save();
    } else {
      user = await User.create({ displayName, email, passwordHash, universityDomain: domain });
    }
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      res.status(409).json({ error: 'An account already exists for this email.' });
      return;
    }
    throw error;
  }

  const code = makeVerificationCode();
  await EmailVerification.findOneAndUpdate({ email }, {
    email,
    userId: user._id,
    tokenHash: hashVerificationCode(email, code),
    attempts: 0,
    expiresAt: new Date(Date.now() + verificationSettings.otpLifetimeMs),
  }, { upsert: true, setDefaultsOnInsert: true });

  res.status(existingUser ? 200 : 201).json({
    message: 'Development verification code created. No email was sent.',
    deliveryMode: 'development',
    verificationCode: code,
  });
}));

authRouter.post('/verify-email', authRateLimit, asyncHandler(async (req, res) => {
  const email = normalizedEmail(req.body?.email);
  const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
  if (!email || !/^\d{6}$/.test(code)) {
    res.status(400).json({ error: 'Enter a valid email and six-digit verification code.' });
    return;
  }

  const verification = await EmailVerification.findOne({ email });
  if (!verification || verification.expiresAt.getTime() <= Date.now()) {
    if (verification) await verification.deleteOne();
    res.status(400).json({ error: 'Verification code is invalid or expired. Register again to request a new code.' });
    return;
  }

  if (!verificationCodeMatches(email, code, verification.tokenHash)) {
    verification.attempts += 1;
    if (verification.attempts >= verificationSettings.maxOtpAttempts) await verification.deleteOne();
    else await verification.save();
    res.status(400).json({ error: 'Verification code is invalid or expired.' });
    return;
  }

  const updateResult = await User.updateOne({ _id: verification.userId, email }, { $set: { emailVerified: true } });
  if (updateResult.matchedCount !== 1) {
    await verification.deleteOne();
    res.status(400).json({ error: 'Verification code is invalid or expired.' });
    return;
  }
  await verification.deleteOne();
  res.json({ message: 'Email verified. You can now log in.' });
}));

authRouter.post('/login', authRateLimit, asyncHandler(async (req, res) => {
  const email = normalizedEmail(req.body?.email);
  const password = req.body?.password;
  if (!email || typeof password !== 'string' || !password) {
    res.status(400).json({ error: 'Enter a valid email and password.' });
    return;
  }

  const user = await User.findOne({ email }).select('+passwordHash');
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }
  if (!user.emailVerified) {
    res.status(403).json({ error: 'Verify your university email before logging in.' });
    return;
  }

  const token = signAccessToken(user.id);
  res.json({ token, user: await getPublicUser(user.id) });
}));

authRouter.get('/me', requireAuth, asyncHandler(async (req, res) => {
  const user = await getPublicUser(req.userId!);
  if (!user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  res.json({ user });
}));

authRouter.post('/logout', requireAuth, (_req, res) => {
  res.json({ message: 'Logged out. Remove the access token from this browser.' });
});
