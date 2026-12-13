import { Server, Socket } from 'socket.io';
import { User } from './models/User';

interface OnlineStudent { id: string; displayName: string; avatar: string | null; }

const socketsByUser = new Map<string, Set<string>>();
const studentsByUser = new Map<string, OnlineStudent>();
const MAX_BROADCAST_STUDENTS = 100;

function onlineSnapshot(): OnlineStudent[] {
  return [...studentsByUser.values()].slice(-MAX_BROADCAST_STUDENTS);
}

function emitOnline(io: Server): void {
  io.emit('presence:online', { students: onlineSnapshot() });
}

async function addSocket(io: Server, socket: Socket): Promise<void> {
  const userId = String(socket.data.userId);
  const user = await User.findById(userId).select('displayName avatar emailVerified').lean();
  if (!socket.connected || !user || !user.emailVerified) return;

  const userSockets = socketsByUser.get(userId) ?? new Set<string>();
  userSockets.add(socket.id);
  socketsByUser.set(userId, userSockets);
  studentsByUser.set(userId, {
    id: userId,
    displayName: user.displayName,
    avatar: user.avatar ?? null,
  });
  socket.emit('presence:online', { students: onlineSnapshot() });
  emitOnline(io);
}

function removeSocket(io: Server, socket: Socket): void {
  const userId = String(socket.data.userId);
  const userSockets = socketsByUser.get(userId);
  if (!userSockets) return;
  userSockets.delete(socket.id);
  if (userSockets.size) return;
  socketsByUser.delete(userId);
  studentsByUser.delete(userId);
  emitOnline(io);
}

export function broadcastProfilePicture(io: Server, userId: string, avatar: string | null): void {
  const student = studentsByUser.get(userId);
  if (student) studentsByUser.set(userId, { ...student, avatar });
  io.emit('profile:updated', { userId, avatar });
  emitOnline(io);
}

export function installPresenceSockets(io: Server): void {
  io.on('connection', (socket) => {
    void addSocket(io, socket).catch(() => socket.emit('presence:error', { message: 'Could not load online students.' }));
    socket.on('disconnect', () => removeSocket(io, socket));
  });
}
