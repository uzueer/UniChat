import { Router, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import fs from 'node:fs';
import { OAuth2Client } from 'google-auth-library';
import { User } from './models/User';
import { DomainCommunity } from './models/DomainCommunity';
import { broadcastProfilePicture } from './presence';
import { imageStorageKey, imageUpload, isValidImageFile, removeImageFile, removeUploadedImage, resolveImagePath } from './imageStorage';
import { assignVerifiedUserToDomainCommunity, ensureDomainCommunity, emailDomain } from './domainCommunities';
import { getIceServers } from './iceServers';
import { Server } from 'socket.io';
import { getPublicUser, requireAuth, signAccessToken } from './auth';

export const authRouter = Router();
const profilePictureUpload = imageUpload('profile');
const googleOAuthClient = new OAuth2Client();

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

function duplicateKey(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
}

authRouter.post('/google', authRateLimit, asyncHandler(async (req, res) => {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const credential = typeof req.body?.credential === 'string' ? req.body.credential : '';
  if (!clientId) {
    res.status(503).json({ error: 'Google sign-in is not configured yet.' });
    return;
  }
  if (!credential || credential.length > 10_000) {
    res.status(400).json({ error: 'Google sign-in credential is missing or invalid.' });
    return;
  }

  let payload;
  try {
    const ticket = await googleOAuthClient.verifyIdToken({ idToken: credential, audience: clientId });
    payload = ticket.getPayload();
  } catch {
    res.status(401).json({ error: 'Google sign-in could not be verified. Please try again.' });
    return;
  }

  if (!payload?.sub || !payload.email || payload.email_verified !== true) {
    res.status(401).json({ error: 'Use a Google account with a verified email address.' });
    return;
  }
  const email = payload.email.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    res.status(401).json({ error: 'Google did not provide a valid verified email address.' });
    return;
  }

  const domain = emailDomain(email);
  let user = await User.findOne({ googleId: payload.sub });
  if (!user) user = await User.findOne({ email });

  if (user) {
    if (user.googleId && user.googleId !== payload.sub) {
      res.status(409).json({ error: 'This email is already linked to another Google account.' });
      return;
    }
    // Google is the verified source of identity. A changed primary email is
    // applied through the same domain assignment helper so membership follows it.
    user.email = email;
    user.googleId = payload.sub;
    user.emailVerified = true;
    user.emailDomain = domain;
    user.universityDomain = domain;
    if (!user.avatar && payload.picture) user.avatar = payload.picture;
    try {
      await user.save();
    } catch (error) {
      if (duplicateKey(error)) {
        res.status(409).json({ error: 'This Google account is already linked to another UniChat account.' });
        return;
      }
      throw error;
    }
    await assignVerifiedUserToDomainCommunity(String(user._id));
  } else {
    const community = await ensureDomainCommunity(domain);
    try {
      user = await User.create({
        googleId: payload.sub,
        displayName: (payload.name || email.split('@')[0]).trim().slice(0, 40) || email.split('@')[0],
        email,
        emailVerified: true,
        universityDomain: domain,
        emailDomain: domain,
        communityId: community._id,
        communityMembershipStatus: 'active',
        avatar: payload.picture || null,
      });
      await DomainCommunity.updateOne({ _id: community._id }, { $inc: { memberCount: 1 } });
    } catch (error) {
      if (!duplicateKey(error)) throw error;
      user = await User.findOne({ $or: [{ googleId: payload.sub }, { email }] });
      if (!user) throw error;
      if (user.googleId && user.googleId !== payload.sub) {
        res.status(409).json({ error: 'This email is already linked to another Google account.' });
        return;
      }
      user.googleId = payload.sub;
      user.emailVerified = true;
      await user.save();
      await assignVerifiedUserToDomainCommunity(String(user._id));
    }
  }

  const token = signAccessToken(String(user._id));
  res.json({ token, user: await getPublicUser(String(user._id)) });
}));

authRouter.get('/me', requireAuth, asyncHandler(async (req, res) => {
  const user = await getPublicUser(req.userId!);
  if (!user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  res.json({ user });
}));

authRouter.get('/ice-servers', requireAuth, (req, res) => {
  res.json(getIceServers(req.userId!));
});

authRouter.post('/logout', requireAuth, (_req, res) => {
  res.json({ message: 'Logged out. Remove the access token from this browser.' });
});

function profilePictureParts(avatar: string | null | undefined): { filename: string; extension: string } | null {
  const match = avatar?.match(/^\/auth\/profile-picture\/([0-9a-f-]{36})\.(jpg|png|webp)$/);
  return match ? { filename: match[1], extension: match[2] } : null;
}

function profileUploadError(error: any, res: Response): void {
  const tooLarge = error?.code === 'LIMIT_FILE_SIZE';
  res.status(tooLarge ? 413 : 400).json({ error: tooLarge ? 'Profile images must be 5 MB or smaller.' : 'Choose a JPG, PNG, or WEBP image.' });
}

authRouter.get('/profile-picture/:imageName', requireAuth, asyncHandler(async (req, res) => {
  const match = req.params.imageName.match(/^([0-9a-f-]{36})\.(jpg|png|webp)$/);
  if (!match) { res.status(404).json({ error: 'Profile image not found.' }); return; }
  const avatar = `/auth/profile-picture/${req.params.imageName}`;
  const owner = await User.findOne({ avatar }).select('_id');
  const filePath = resolveImagePath(imageStorageKey('profile', match[1]));
  if (!owner || !filePath || !fs.existsSync(filePath)) { res.status(404).json({ error: 'Profile image not found.' }); return; }
  res.setHeader('Content-Type', match[2] === 'jpg' ? 'image/jpeg' : `image/${match[2]}`);
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.sendFile(filePath);
}));

authRouter.put('/me/profile-picture', requireAuth, (req, res, next) => {
  profilePictureUpload.single('image')(req, res, (error) => {
    if (error) { profileUploadError(error, res); return; }
    void (async () => {
      const file = req.file;
      if (!file) { res.status(400).json({ error: 'Choose a JPG, PNG, or WEBP image.' }); return; }
      if (!isValidImageFile(file)) { removeUploadedImage(file); res.status(400).json({ error: 'The file contents do not match a supported image type.' }); return; }
      const user = await User.findById(req.userId).select('+avatar');
      if (!user) { removeUploadedImage(file); res.status(404).json({ error: 'Account not found.' }); return; }
      const oldPicture = profilePictureParts(user.avatar);
      const extension = file.mimetype === 'image/jpeg' ? 'jpg' : file.mimetype === 'image/png' ? 'png' : 'webp';
      user.avatar = `/auth/profile-picture/${file.filename}.${extension}`;
      try { await user.save(); }
      catch (error) { removeUploadedImage(file); throw error; }
      broadcastProfilePicture(req.app.locals.io as Server, String(user._id), user.avatar);
      if (oldPicture) {
        const oldPath = resolveImagePath(imageStorageKey('profile', oldPicture.filename));
        if (oldPath) await removeImageFile(oldPath);
      }
      res.json({ user: await getPublicUser(String(user._id)) });
    })().catch(next);
  });
});

authRouter.delete('/me/profile-picture', requireAuth, asyncHandler(async (req, res) => {
  const user = await User.findById(req.userId).select('+avatar');
  if (!user) { res.status(404).json({ error: 'Account not found.' }); return; }
  const oldPicture = profilePictureParts(user.avatar);
  user.avatar = null;
  await user.save();
  broadcastProfilePicture(req.app.locals.io as Server, String(user._id), null);
  if (oldPicture) {
    const oldPath = resolveImagePath(imageStorageKey('profile', oldPicture.filename));
    if (oldPath) await removeImageFile(oldPath);
  }
  res.json({ user: await getPublicUser(String(user._id)) });
}));
