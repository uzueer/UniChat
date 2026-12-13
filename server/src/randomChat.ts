import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { rateLimit } from 'express-rate-limit';
import { Server, Socket } from 'socket.io';
import mongoose from 'mongoose';
import { requireAuth, getPublicUser } from './auth';
import { RandomChatSession } from './models/RandomChatSession';
import { ChatMessage } from './models/ChatMessage';
import { Attachment } from './models/Attachment';

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const MAX_TEXT_LENGTH = 2000;
const uploadDirectory = path.resolve(process.env.UPLOAD_DIR || path.resolve(__dirname, '../uploads'));
const formats: Record<string, { mime: string; extensions: string[]; signature: (b: Buffer) => boolean }> = {
  jpg: { mime: 'image/jpeg', extensions: ['.jpg', '.jpeg'], signature: (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  png: { mime: 'image/png', extensions: ['.png'], signature: (b) => Array.from(b.subarray(0, 8)).join(',') === '137,80,78,71,13,10,26,10' },
  gif: { mime: 'image/gif', extensions: ['.gif'], signature: (b) => b.subarray(0, 6).toString('ascii').match(/^GIF8[79]a$/) !== null },
  webp: { mime: 'image/webp', extensions: ['.webp'], signature: (b) => b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP' },
  pdf: { mime: 'application/pdf', extensions: ['.pdf'], signature: (b) => b.subarray(0, 5).toString('ascii') === '%PDF-' },
  txt: { mime: 'text/plain', extensions: ['.txt'], signature: (b) => !b.subarray(0, 4096).includes(0) },
};
const allowedMimeTypes = new Set(Object.values(formats).map((format) => format.mime));

interface Presence { socketId: string; sessionId?: string; }
const waiting = new Map<string, string>();
const presence = new Map<string, Presence>();
const recentMessages = new Map<string, number[]>();

function isObjectId(value: unknown): value is string {
  return typeof value === 'string' && mongoose.isValidObjectId(value);
}

function sessionForSocket(socket: Socket, sessionId?: unknown): string | null {
  const userId = socket.data.userId as string;
  const active = presence.get(userId);
  if (!active?.sessionId || active.socketId !== socket.id || (sessionId !== undefined && sessionId !== active.sessionId)) return null;
  return active.sessionId;
}

async function finishSession(io: Server, userId: string, reason: 'left' | 'next' | 'disconnect' | 'negotiation-failed'): Promise<string | null> {
  const current = presence.get(userId);
  if (!current?.sessionId) return null;
  const sessionId = current.sessionId;
  const session = await RandomChatSession.findOneAndUpdate(
    { _id: sessionId, participants: userId, status: 'active' },
    { $set: { status: 'ended', endedAt: new Date(), endReason: reason } },
    { returnDocument: 'after' },
  ).select('participants');
  presence.set(userId, { socketId: current.socketId });
  if (session) {
    const peerId = session.participants.map((id: unknown) => String(id)).find((id: string) => id !== userId);
    if (peerId) {
      const peer = presence.get(peerId);
      if (peer?.sessionId === sessionId) {
        presence.set(peerId, { socketId: peer.socketId });
        io.to(peer.socketId).emit('match:peer-left', { reason });
      }
    }
  }
  return sessionId;
}

async function findPublicName(userId: string): Promise<string> {
  const user = await getPublicUser(userId);
  return user?.displayName ?? 'Student';
}

async function joinQueue(io: Server, socket: Socket): Promise<void> {
  const userId = socket.data.userId as string;
  const own = presence.get(userId);
  if (own?.sessionId) {
    socket.emit('match:error', { message: 'Leave your current conversation before matching again.' });
    return;
  }
  if (own && own.socketId !== socket.id && waiting.has(userId)) {
    waiting.delete(userId);
    io.to(own.socketId).emit('match:cancelled', { message: 'Matching moved to another open tab.' });
  }
  for (const [queuedUserId, queuedSocketId] of waiting) {
    if (queuedUserId === userId || queuedSocketId === socket.id) waiting.delete(queuedUserId);
  }
  const counterpart = [...waiting.entries()].find(([candidateId, candidateSocket]) =>
    candidateId !== userId && candidateSocket !== socket.id && presence.get(candidateId)?.socketId === candidateSocket);
  if (!counterpart) {
    waiting.set(userId, socket.id);
    presence.set(userId, { socketId: socket.id });
    socket.emit('match:status', { status: 'searching' });
    return;
  }

  const [peerId, peerSocketId] = counterpart;
  waiting.delete(peerId);
  const peerPresence = presence.get(peerId);
  if (!peerPresence || peerPresence.socketId !== peerSocketId || peerPresence.sessionId) return joinQueue(io, socket);

  try {
    const session = await RandomChatSession.create({ participants: [peerId, userId], status: 'active' });
    const sessionId = String(session._id);
    const peerSocket = io.sockets.sockets.get(peerSocketId);
    if (!socket.connected || !peerSocket || !peerSocket.connected) {
      await RandomChatSession.updateOne({ _id: session._id }, { $set: { status: 'ended', endedAt: new Date(), endReason: 'disconnect' } });
      if (peerSocket?.connected) {
        presence.set(peerId, { socketId: peerSocketId });
        waiting.set(peerId, peerSocketId);
        peerSocket.emit('match:status', { status: 'searching' });
      } else {
        presence.delete(peerId);
      }
      if (!socket.connected) {
        presence.delete(userId);
        return;
      }
      return joinQueue(io, socket);
    }
    await Promise.all([peerSocket.join(sessionId), socket.join(sessionId)]);
    presence.set(peerId, { socketId: peerSocketId, sessionId });
    presence.set(userId, { socketId: socket.id, sessionId });
    const [peerName, userName] = await Promise.all([findPublicName(peerId), findPublicName(userId)]);
    peerSocket.emit('match:found', { sessionId, peer: { displayName: userName }, initiator: true });
    socket.emit('match:found', { sessionId, peer: { displayName: peerName }, initiator: false });
  } catch (error) {
    if ((error as { code?: number })?.code === 11000) {
      socket.emit('match:error', { message: 'Your account is already in an active conversation.' });
      return;
    }
    throw error;
  }
}

export function createRandomChatRouter(): express.Router {
  const router = express.Router();
  fs.mkdirSync(uploadDirectory, { recursive: true });
  const upload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, callback) => callback(null, uploadDirectory),
      filename: (_req, _file, callback) => callback(null, randomUUID()),
    }),
    limits: { fileSize: MAX_FILE_SIZE, files: 1 },
    fileFilter: (_req, file, callback) => callback(null, allowedMimeTypes.has(file.mimetype)),
  });
  const attachmentRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 12,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => req.userId!,
    message: { error: 'Too many shared files. Try again later.' },
  });

  router.get('/sessions/:sessionId/messages', requireAuth, async (req, res, next) => {
    try {
      if (!isObjectId(req.params.sessionId)) return res.status(400).json({ error: 'Invalid session.' });
      const session = await RandomChatSession.findOne({ _id: req.params.sessionId, participants: req.userId });
      if (!session) return res.status(404).json({ error: 'Conversation not found.' });
      const messages = await ChatMessage.find({ sessionId: session._id })
        .sort({ createdAt: 1 }).limit(100)
        .populate('attachmentId', 'originalFilename mimeType size')
        .lean();
      const senderIds = [...new Set(messages.map((message) => String(message.senderId)))];
      const users = await Promise.all(senderIds.map(async (id) => [id, await findPublicName(id)] as const));
      const names = new Map(users);
      return res.json({ messages: messages.map((message) => ({
        id: String(message._id), type: message.type, text: message.text,
        senderId: String(message.senderId),
        senderName: names.get(String(message.senderId)) ?? 'Student',
        attachment: message.attachmentId && typeof message.attachmentId === 'object'
          ? {
            id: String((message.attachmentId as any)._id),
            filename: (message.attachmentId as any).originalFilename,
            mimeType: (message.attachmentId as any).mimeType,
            size: (message.attachmentId as any).size,
            url: `/chat/attachments/${String((message.attachmentId as any)._id)}`,
          }
          : null,
        createdAt: message.createdAt,
      })) });
    } catch (error) { return next(error); }
  });

  router.post('/sessions/:sessionId/attachments', requireAuth, attachmentRateLimit, (req, res, next) => {
    upload.single('file')(req, res, (uploadError) => {
      if (uploadError) {
        const tooLarge = (uploadError as multer.MulterError).code === 'LIMIT_FILE_SIZE';
        return res.status(tooLarge ? 413 : 400).json({ error: tooLarge ? 'Files must be 10 MB or smaller.' : 'Choose one supported file: JPG, PNG, GIF, WEBP, PDF, or TXT.' });
      }
      void (async () => {
        const file = req.file;
        if (!file) return res.status(400).json({ error: 'Choose a supported file.' });
        try {
          if (!isObjectId(req.params.sessionId)) {
            fs.unlinkSync(file.path);
            return res.status(400).json({ error: 'Invalid session.' });
          }
          const session = await RandomChatSession.findOne({ _id: req.params.sessionId, participants: req.userId });
          if (!session || session.status !== 'active' || !presence.get(req.userId!)?.sessionId || String(session._id) !== presence.get(req.userId!)?.sessionId) {
            fs.unlinkSync(file.path);
            return res.status(403).json({ error: 'Files can only be shared in your active conversation.' });
          }
          const detected = Object.values(formats).find((format) => format.mime === file.mimetype
            && format.extensions.includes(path.extname(file.originalname).toLowerCase())
            && format.signature(fs.readFileSync(file.path, { flag: 'r' })));
          if (!detected) {
            fs.unlinkSync(file.path);
            return res.status(400).json({ error: 'The file contents do not match a supported file type.' });
          }
          const attachment = await Attachment.create({
            sessionId: session._id,
            originalFilename: path.basename(file.originalname.replace(/\\/g, '/')).replace(/[\x00-\x1f\x7f]/g, '').slice(0, 180) || 'shared-file',
            storageKey: file.filename,
            mimeType: detected.mime,
            size: file.size,
            uploaderId: req.userId,
          });
          const message = await ChatMessage.create({ sessionId: session._id, senderId: req.userId, type: 'file', attachmentId: attachment._id });
          const io = req.app.locals.io as Server;
          const payload = { id: String(message._id), type: 'file', senderId: req.userId, senderName: await findPublicName(req.userId!), attachment: {
            id: String(attachment._id), filename: attachment.originalFilename, mimeType: attachment.mimeType, size: attachment.size,
            url: `/chat/attachments/${attachment.id}`,
          }, createdAt: message.createdAt };
          io.to(String(session._id)).emit('chat:message-received', payload);
          return res.status(201).json({ message: payload });
        } catch (error) {
          if (fs.existsSync(file.path)) fs.unlinkSync(file.path);
          return next(error);
        }
      })();
    });
  });

  router.get('/attachments/:attachmentId', requireAuth, async (req, res, next) => {
    try {
      if (!isObjectId(req.params.attachmentId)) return res.status(404).json({ error: 'File not found.' });
      const attachment = await Attachment.findById(req.params.attachmentId).select('+storageKey');
      if (!attachment) return res.status(404).json({ error: 'File not found.' });
      const authorized = await RandomChatSession.exists({ _id: attachment.sessionId, participants: req.userId });
      if (!authorized) return res.status(404).json({ error: 'File not found.' });
      const fullPath = path.resolve(uploadDirectory, attachment.storageKey);
      if (path.dirname(fullPath) !== uploadDirectory || !fs.existsSync(fullPath)) return res.status(404).json({ error: 'File not found.' });
      res.setHeader('Content-Type', attachment.mimeType);
      res.setHeader('Content-Disposition', `${attachment.mimeType.startsWith('image/') ? 'inline' : 'attachment'}; filename="${attachment.originalFilename.replace(/["\\\r\n]/g, '_')}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      return res.sendFile(fullPath);
    } catch (error) { return next(error); }
  });

  return router;
}

export async function endStaleRandomChatSessions(): Promise<void> {
  await Promise.all([RandomChatSession.init(), ChatMessage.init(), Attachment.init()]);
  await RandomChatSession.updateMany(
    { status: 'active' },
    { $set: { status: 'ended', endedAt: new Date(), endReason: 'disconnect' } },
  );
}

export function installRandomChat(io: Server): void {
  io.on('connection', (socket) => {
    const userId = String(socket.data.userId);
    const current = presence.get(userId);
    if (current?.sessionId) socket.emit('match:status', { status: 'already-in-chat' });

    socket.on('match:join', () => { void joinQueue(io, socket).catch(() => socket.emit('match:error', { message: 'Could not start matching. Please try again.' })); });
    socket.on('match:leave', async () => {
      try {
        if (presence.get(userId)?.socketId !== socket.id) {
          socket.emit('match:status', { status: 'idle' });
          return;
        }
        waiting.delete(userId);
        await finishSession(io, userId, 'left');
        socket.emit('match:status', { status: 'idle' });
      } catch {
        socket.emit('match:error', { message: 'Could not leave cleanly. Please disconnect and reconnect.' });
      }
    });
    socket.on('match:next', async () => {
      try {
        if (presence.get(userId)?.socketId !== socket.id) {
          socket.emit('match:error', { message: 'This tab does not own the active conversation.' });
          return;
        }
        waiting.delete(userId);
        await finishSession(io, userId, 'next');
        await joinQueue(io, socket);
      } catch {
        socket.emit('match:error', { message: 'Could not find another student. Please try again.' });
      }
    });
    socket.on('webrtc:offer', (input: unknown) => {
      const payload = input && typeof input === 'object' ? input as { sessionId?: unknown; description?: RTCSessionDescriptionInit } : {};
      const sessionId = sessionForSocket(socket, payload.sessionId);
      if (sessionId && payload.description?.type === 'offer' && typeof payload.description.sdp === 'string' && payload.description.sdp.length < 100_000) {
        socket.to(sessionId).emit('webrtc:offer', { description: payload.description });
      }
    });
    socket.on('webrtc:answer', (input: unknown) => {
      const payload = input && typeof input === 'object' ? input as { sessionId?: unknown; description?: RTCSessionDescriptionInit } : {};
      const sessionId = sessionForSocket(socket, payload.sessionId);
      if (sessionId && payload.description?.type === 'answer' && typeof payload.description.sdp === 'string' && payload.description.sdp.length < 100_000) {
        socket.to(sessionId).emit('webrtc:answer', { description: payload.description });
      }
    });
    socket.on('webrtc:ice-candidate', (input: unknown) => {
      const payload = input && typeof input === 'object' ? input as { sessionId?: unknown; candidate?: RTCIceCandidateInit } : {};
      const sessionId = sessionForSocket(socket, payload.sessionId);
      if (sessionId && typeof payload.candidate?.candidate === 'string' && payload.candidate.candidate.length < 4096) {
        socket.to(sessionId).emit('webrtc:ice-candidate', { candidate: payload.candidate });
      }
    });
    socket.on('chat:message', async (input: unknown) => {
      const payload = input && typeof input === 'object' ? input as { sessionId?: unknown; text?: unknown } : {};
      const sessionId = sessionForSocket(socket, payload.sessionId);
      const text = typeof payload.text === 'string' ? payload.text.trim() : '';
      if (!sessionId || !text || text.length > MAX_TEXT_LENGTH) {
        socket.emit('chat:error', { message: `Messages must contain 1 to ${MAX_TEXT_LENGTH} characters in your active conversation.` });
        return;
      }
      const now = Date.now();
      const recent = (recentMessages.get(userId) ?? []).filter((time) => now - time < 10_000);
      if (recent.length >= 10) {
        socket.emit('chat:error', { message: 'Please slow down before sending another message.' });
        return;
      }
      recent.push(now);
      recentMessages.set(userId, recent);
      try {
        const session = await RandomChatSession.findOne({ _id: sessionId, participants: userId, status: 'active' });
        if (!session) return socket.emit('chat:error', { message: 'This conversation has ended.' });
        const message = await ChatMessage.create({ sessionId, senderId: userId, type: 'text', text });
        const item = { id: String(message._id), type: 'text', text, senderId: userId, senderName: await findPublicName(userId), createdAt: message.createdAt };
        io.to(sessionId).emit('chat:message-received', item);
      } catch { socket.emit('chat:error', { message: 'Message could not be sent.' }); }
    });
    socket.on('disconnect', async () => {
      if (presence.get(userId)?.socketId !== socket.id) return;
      waiting.delete(userId);
      await finishSession(io, userId, 'disconnect').catch(() => undefined);
      presence.delete(userId);
      recentMessages.delete(userId);
    });
  });
}
