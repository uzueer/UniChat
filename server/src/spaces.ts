import { Router, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import mongoose from 'mongoose';
import { Server, Socket } from 'socket.io';
import { requireAuth } from './auth';
import { Space } from './models/Space';
import { SpaceParticipant } from './models/SpaceParticipant';
import { User } from './models/User';

const MAX_PARTICIPANTS = 6;
const MAX_SIGNAL_BYTES = 100_000;

function asyncHandler(handler: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response, next: (error?: unknown) => void) => { void handler(req, res).catch(next); };
}

function validId(value: unknown): value is string {
  return typeof value === 'string' && mongoose.isValidObjectId(value);
}

function roomName(spaceId: string): string { return `space:${spaceId}`; }

function roomError(socket: Socket, message: string): void {
  socket.emit('space:error', { message });
}

function formatParticipant(value: any) {
  const user = value.userId && typeof value.userId === 'object' ? value.userId : null;
  return {
    userId: String(user?._id ?? value.userId),
    displayName: user?.displayName ?? 'Student',
    avatar: user?.avatar ?? null,
    role: value.role,
    requestStatus: value.requestStatus,
    muted: value.muted,
    joinedAt: value.joinedAt,
  };
}

async function roomSnapshot(spaceId: string) {
  const space = await Space.findOne({ _id: spaceId, status: 'live' }).populate('hostId', 'displayName avatar').lean();
  if (!space) return null;
  const participants = await SpaceParticipant.find({ spaceId, leftAt: null })
    .sort({ role: 1, joinedAt: 1 })
    .populate('userId', 'displayName avatar')
    .lean();
  const host = space.hostId as any;
  return {
    space: {
      id: String(space._id),
      title: space.title,
      status: space.status,
      hostId: String(host?._id ?? space.hostId),
      hostName: host?.displayName ?? 'Student',
      createdAt: space.createdAt,
    },
    participants: participants.map(formatParticipant),
    participantCount: participants.length,
  };
}

async function broadcastState(io: Server, spaceId: string): Promise<void> {
  const snapshot = await roomSnapshot(spaceId);
  if (snapshot) io.to(roomName(spaceId)).emit('space:state', snapshot);
}

export const spacesRouter = Router();

const createSpaceLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.userId!,
  message: { error: 'You have started several rooms recently. Try again later.' },
});

spacesRouter.get('/', requireAuth, asyncHandler(async (_req, res) => {
  const spaces = await Space.find({ status: 'live' }).sort({ createdAt: -1 }).limit(30).populate('hostId', 'displayName avatar').lean();
  if (!spaces.length) { res.json({ spaces: [] }); return; }
  const ids = spaces.map((space) => space._id);
  const active = await SpaceParticipant.aggregate([
    { $match: { spaceId: { $in: ids }, leftAt: null } },
    { $group: { _id: '$spaceId', count: { $sum: 1 } } },
  ]);
  const counts = new Map(active.map((item) => [String(item._id), item.count]));
  res.json({ spaces: spaces.map((space: any) => ({
    id: String(space._id),
    title: space.title,
    host: { id: String(space.hostId?._id ?? space.hostId), displayName: space.hostId?.displayName ?? 'Student', avatar: space.hostId?.avatar ?? null },
    participantCount: counts.get(String(space._id)) ?? 0,
    createdAt: space.createdAt,
  })) });
}));

spacesRouter.get('/:spaceId', requireAuth, asyncHandler(async (req, res) => {
  if (!validId(req.params.spaceId)) { res.status(400).json({ error: 'Invalid room.' }); return; }
  const snapshot = await roomSnapshot(req.params.spaceId);
  if (!snapshot) { res.status(404).json({ error: 'Live room not found.' }); return; }
  res.json(snapshot);
}));

spacesRouter.post('/', requireAuth, createSpaceLimit, asyncHandler(async (req, res) => {
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  if (title.length < 3 || title.length > 70) { res.status(400).json({ error: 'Room titles must contain 3 to 70 characters.' }); return; }

  const existing = await SpaceParticipant.findOne({ userId: req.userId, leftAt: null });
  if (existing) { res.status(409).json({ error: 'Leave your current live room before starting another.' }); return; }

  const space = await Space.create({ title, hostId: req.userId, status: 'live', participantCount: 1 });
  try {
    await SpaceParticipant.create({ spaceId: space._id, userId: req.userId, role: 'host', requestStatus: 'none', muted: true });
  } catch (error) {
    await space.deleteOne();
    throw error;
  }
  res.status(201).json({ space: { id: String(space._id), title: space.title, status: space.status, createdAt: space.createdAt } });
}));

async function activeParticipant(spaceId: string, userId: string) {
  return SpaceParticipant.findOne({ spaceId, userId, leftAt: null });
}

async function endSpace(io: Server, spaceId: string, endedBy: string): Promise<void> {
  const ended = await Space.findOneAndUpdate({ _id: spaceId, status: 'live' }, { $set: { status: 'ended', endedAt: new Date() } }, { returnDocument: 'after' });
  if (!ended) return;
  const now = new Date();
  await SpaceParticipant.updateMany({ spaceId, leftAt: null }, { $set: { leftAt: now, socketId: null, requestStatus: 'none' } });
  await Space.updateOne({ _id: spaceId }, { $set: { participantCount: 0 } });
  const sockets = await io.in(roomName(spaceId)).fetchSockets();
  for (const roomSocket of sockets) {
    roomSocket.data.activeSpaceId = null;
    await roomSocket.leave(roomName(spaceId));
  }
  // Emit directly because those sockets have already left the Socket.IO room.
  for (const roomSocket of sockets) roomSocket.emit('space:ended', { spaceId, endedBy });
}

async function leaveSpace(socket: Socket, io: Server, disconnected = false): Promise<void> {
  const spaceId = socket.data.activeSpaceId as string | null;
  if (!spaceId) return;
  socket.data.activeSpaceId = null;
  const participant = await activeParticipant(spaceId, String(socket.data.userId));
  if (participant?.socketId !== socket.id) { if (!disconnected) await socket.leave(roomName(spaceId)); return; }
  const space = await Space.findById(spaceId).select('hostId status');
  if (!space || space.status !== 'live') { await socket.leave(roomName(spaceId)); return; }
  if (participant.role === 'host' || String(space.hostId) === String(socket.data.userId)) {
    await endSpace(io, spaceId, String(socket.data.userId));
    return;
  }
  participant.leftAt = new Date(); participant.socketId = null; participant.requestStatus = 'none';
  await participant.save();
  await Space.updateOne({ _id: spaceId, participantCount: { $gt: 0 } }, { $inc: { participantCount: -1 } });
  await socket.leave(roomName(spaceId));
  io.to(roomName(spaceId)).emit('space:participant-left', { spaceId, userId: String(socket.data.userId) });
  await broadcastState(io, spaceId);
}

async function joinSpace(socket: Socket, io: Server, rawSpaceId: unknown): Promise<void> {
  if (!validId(rawSpaceId)) { roomError(socket, 'Invalid room.'); return; }
  const spaceId = rawSpaceId;
  const userId = String(socket.data.userId);
  if (socket.data.activeSpaceId) {
    if (socket.data.activeSpaceId === spaceId) {
      const snapshot = await roomSnapshot(spaceId);
      if (snapshot) socket.emit('space:state', snapshot);
      return;
    }
    roomError(socket, 'Leave your current live room before joining another.'); return;
  }
  const space = await Space.findOne({ _id: spaceId, status: 'live' });
  if (!space) { roomError(socket, 'This room has ended or does not exist.'); return; }

  let active = await SpaceParticipant.findOne({ userId, leftAt: null });
  if (active?.socketId) {
    const activeSocket = io.sockets.sockets.get(active.socketId);
    if (activeSocket && active.socketId !== socket.id) { roomError(socket, 'You already have this UniChat account open in a live room.'); return; }
    if (active.socketId === socket.id && String(active.spaceId) === spaceId) {
      socket.data.activeSpaceId = spaceId; await socket.join(roomName(spaceId));
      const snapshot = await roomSnapshot(spaceId); if (snapshot) socket.emit('space:state', snapshot);
      return;
    }
    active.leftAt = new Date(); active.socketId = null; await active.save();
    await Space.updateOne({ _id: active.spaceId, participantCount: { $gt: 0 } }, { $inc: { participantCount: -1 } });
  } else if (active && String(active.spaceId) !== spaceId) {
    roomError(socket, 'Leave your reserved live room before joining another.'); return;
  }

  const isHost = String(space.hostId) === userId;
  const existingInRoom = await SpaceParticipant.findOne({ spaceId, userId });
  const alreadyCounted = Boolean(existingInRoom && existingInRoom.leftAt === null);
  if (!alreadyCounted) {
    const reserved = await Space.findOneAndUpdate(
      { _id: spaceId, status: 'live', participantCount: { $lt: MAX_PARTICIPANTS } },
      { $inc: { participantCount: 1 } },
      { returnDocument: 'after' },
    );
    if (!reserved) { roomError(socket, `This local audio room is full (maximum ${MAX_PARTICIPANTS} participants).`); return; }
  }

  try {
    await SpaceParticipant.findOneAndUpdate({ spaceId, userId }, {
      $set: { socketId: socket.id, role: isHost ? 'host' : 'listener', requestStatus: 'none', muted: true, joinedAt: new Date(), leftAt: null },
      $setOnInsert: { spaceId, userId },
    }, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true });
  } catch (error: any) {
    if (!alreadyCounted) await Space.updateOne({ _id: spaceId, participantCount: { $gt: 0 } }, { $inc: { participantCount: -1 } });
    if (error?.code === 11000) { roomError(socket, 'You already have this UniChat account in another live room.'); return; }
    throw error;
  }
  socket.data.activeSpaceId = spaceId;
  await socket.join(roomName(spaceId));
  const snapshot = await roomSnapshot(spaceId);
  if (snapshot) {
    socket.emit('space:state', snapshot);
    socket.to(roomName(spaceId)).emit('space:participant-joined', { spaceId, participant: snapshot.participants.find((item) => item.userId === userId) });
    await broadcastState(io, spaceId);
  }
}

async function requireHost(socket: Socket): Promise<{ spaceId: string; space: any } | null> {
  const spaceId = socket.data.activeSpaceId as string | null;
  if (!spaceId) { roomError(socket, 'Join a live room first.'); return null; }
  const space = await Space.findOne({ _id: spaceId, status: 'live' });
  if (!space || String(space.hostId) !== String(socket.data.userId)) { roomError(socket, 'Only the room host can do that.'); return null; }
  return { spaceId, space };
}

async function updateSpeakerRole(socket: Socket, io: Server, rawUserId: unknown, role: 'speaker' | 'listener'): Promise<void> {
  const host = await requireHost(socket); if (!host) return;
  if (!validId(rawUserId) || rawUserId === String(socket.data.userId)) { roomError(socket, 'Choose a valid participant.'); return; }
  const participant = await activeParticipant(host.spaceId, rawUserId);
  if (!participant || participant.role !== 'listener') { roomError(socket, 'That listener is no longer in the room.'); return; }
  if (role === 'speaker' && participant.requestStatus !== 'pending') { roomError(socket, 'That student has no pending request to speak.'); return; }
  participant.role = role;
  participant.requestStatus = role === 'speaker' ? 'none' : 'rejected';
  participant.muted = true;
  await participant.save();
  const target = participant.socketId ? io.sockets.sockets.get(participant.socketId) : null;
  if (target) target.emit(role === 'speaker' ? 'space:speaker-approved' : 'space:speaker-rejected', { spaceId: host.spaceId });
  io.to(roomName(host.spaceId)).emit('space:participant-updated', { spaceId: host.spaceId, userId: rawUserId, role, requestStatus: participant.requestStatus, muted: true });
  await broadcastState(io, host.spaceId);
}

export function installSpaceSockets(io: Server): void {
  io.on('connection', (socket) => {
    socket.on('space:join', (spaceId: unknown) => { void joinSpace(socket, io, spaceId).catch(() => roomError(socket, 'Could not join this audio room.')); });
    socket.on('space:leave', () => { void leaveSpace(socket, io).catch(() => roomError(socket, 'Could not leave the audio room cleanly.')); });
    socket.on('space:end', () => { void (async () => { const host = await requireHost(socket); if (host) await endSpace(io, host.spaceId, String(socket.data.userId)); })().catch(() => roomError(socket, 'Could not end the room.')); });
    socket.on('space:speaker-request', () => { void (async () => {
      const spaceId = socket.data.activeSpaceId as string | null;
      if (!spaceId) { roomError(socket, 'Join a live room before requesting to speak.'); return; }
      const participant = await activeParticipant(spaceId, String(socket.data.userId));
      if (!participant || participant.role !== 'listener') { roomError(socket, 'Only listeners can request to speak.'); return; }
      if (participant.requestStatus === 'pending') { roomError(socket, 'Your request is already waiting for the host.'); return; }
      participant.requestStatus = 'pending'; await participant.save();
      const user = await User.findById(socket.data.userId).select('displayName').lean();
      const space = await Space.findById(spaceId).select('hostId');
      if (space) {
        const hostParticipant = await activeParticipant(spaceId, String(space.hostId));
        if (hostParticipant?.socketId) io.to(hostParticipant.socketId).emit('space:speaker-request', { spaceId, userId: String(socket.data.userId), displayName: user?.displayName ?? 'Student' });
      }
      await broadcastState(io, spaceId);
    })().catch(() => roomError(socket, 'Could not send your request to the host.')); });
    socket.on('space:speaker-approve', (userId: unknown) => { void updateSpeakerRole(socket, io, userId, 'speaker').catch(() => roomError(socket, 'Could not approve that speaker.')); });
    socket.on('space:speaker-reject', (userId: unknown) => { void updateSpeakerRole(socket, io, userId, 'listener').catch(() => roomError(socket, 'Could not reject that request.')); });
    socket.on('space:participant-remove', (userId: unknown) => { void (async () => {
      const host = await requireHost(socket); if (!host) return;
      if (!validId(userId) || userId === String(socket.data.userId)) { roomError(socket, 'Choose a participant other than the host.'); return; }
      const participant = await activeParticipant(host.spaceId, userId);
      if (!participant) { roomError(socket, 'That participant has already left.'); return; }
      const targetSocketId = participant.socketId;
      participant.leftAt = new Date(); participant.socketId = null; participant.requestStatus = 'none'; await participant.save();
      await Space.updateOne({ _id: host.spaceId, participantCount: { $gt: 0 } }, { $inc: { participantCount: -1 } });
      const target = targetSocketId ? io.sockets.sockets.get(targetSocketId) : null;
      if (target) { target.emit('space:removed', { spaceId: host.spaceId }); target.data.activeSpaceId = null; await target.leave(roomName(host.spaceId)); }
      io.to(roomName(host.spaceId)).emit('space:participant-left', { spaceId: host.spaceId, userId });
      await broadcastState(io, host.spaceId);
    })().catch(() => roomError(socket, 'Could not remove that participant.')); });
    socket.on('space:mute-state', (muted: unknown) => { void (async () => {
      const spaceId = socket.data.activeSpaceId as string | null;
      if (!spaceId || typeof muted !== 'boolean') { roomError(socket, 'Invalid microphone state.'); return; }
      const participant = await activeParticipant(spaceId, String(socket.data.userId));
      if (!participant || !['host', 'speaker'].includes(participant.role)) { roomError(socket, 'Listeners cannot transmit audio.'); return; }
      participant.muted = muted; await participant.save();
      io.to(roomName(spaceId)).emit('space:mute-state', { spaceId, userId: String(socket.data.userId), muted });
      await broadcastState(io, spaceId);
    })().catch(() => roomError(socket, 'Could not update your microphone state.')); });
    socket.on('space:signal', (input: unknown) => { void (async () => {
      const data = input && typeof input === 'object' ? input as Record<string, unknown> : {};
      const spaceId = socket.data.activeSpaceId as string | null;
      const targetUserId = data.toUserId;
      const signalType = data.signalType;
      const payload = data.payload;
      if (!spaceId || !validId(targetUserId) || !['offer', 'answer', 'ice'].includes(String(signalType)) || !payload) { roomError(socket, 'Invalid room audio signal.'); return; }
      if (JSON.stringify(payload).length > MAX_SIGNAL_BYTES) { roomError(socket, 'Audio signal is too large.'); return; }
      const [sender, target] = await Promise.all([
        activeParticipant(spaceId, String(socket.data.userId)),
        activeParticipant(spaceId, targetUserId),
      ]);
      if (!sender || sender.socketId !== socket.id || !target || !target.socketId) { roomError(socket, 'Audio signaling requires two current room participants.'); return; }
      if (signalType === 'offer' && !['host', 'speaker'].includes(sender.role)) { roomError(socket, 'Listeners cannot start audio streams.'); return; }
      const targetSocket = io.sockets.sockets.get(target.socketId);
      if (targetSocket) targetSocket.emit('space:signal', { spaceId, fromUserId: String(socket.data.userId), signalType, payload });
    })().catch(() => roomError(socket, 'Could not relay the room audio signal.')); });
    socket.on('disconnect', () => { void leaveSpace(socket, io, true).catch(() => undefined); });
  });
}

export async function initializeSpaceModels(): Promise<void> {
  await Promise.all([Space.init(), SpaceParticipant.init()]);
}

export async function endStaleSpaces(): Promise<void> {
  const now = new Date();
  await Space.updateMany({ status: 'live' }, { $set: { status: 'ended', endedAt: now } });
  await SpaceParticipant.updateMany({ leftAt: null }, { $set: { leftAt: now, socketId: null, requestStatus: 'none' } });
  await Space.updateMany({}, { $set: { participantCount: 0 } });
}
