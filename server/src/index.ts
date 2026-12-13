import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import { connectDatabase, disconnectDatabase, isDatabaseConnected } from './database';
import { authenticatedSocketUserId, validateAuthConfiguration } from './auth';
import { authRouter } from './authRoutes';
import { createRandomChatRouter, endStaleRandomChatSessions, installRandomChat } from './randomChat';
import { communityRouter, initializeCommunityModels, installCommunitySockets } from './community';
import { endStaleSpaces, initializeSpaceModels, installSpaceSockets, spacesRouter } from './spaces';

const app = express();
const httpServer = createServer(app);
const port = Number(process.env.PORT ?? 8000);
const corsOrigins = (process.env.CORS_ORIGINS ?? 'http://localhost:5173,http://127.0.0.1:5173')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

app.use(cors({ origin: corsOrigins }));
app.use(express.json({ limit: '1mb' }));

const io = new Server(httpServer, { cors: { origin: corsOrigins } });
app.locals.io = io;

app.get('/health', (_req, res) => {
  const databaseConnected = isDatabaseConnected();
  res.status(databaseConnected ? 200 : 503).json({
    status: databaseConnected ? 'ok' : 'unavailable',
    database: databaseConnected ? 'connected' : 'disconnected',
  });
});
// simple socket auth middleware
io.use((socket, next) => {
  const token = socket.handshake.auth && socket.handshake.auth.token;
  const userId = authenticatedSocketUserId(token);
  if (!userId) return next(new Error('Authentication error'));
  socket.data.userId = userId;
  next();
});

installRandomChat(io);
installCommunitySockets(io);
installSpaceSockets(io);

app.use('/auth', authRouter);
app.use('/chat', createRandomChatRouter());
app.use('/community', communityRouter);
app.use('/spaces', spacesRouter);

app.use((_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

app.use((error: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const status = error?.status === 413 ? 413 : error?.type === 'entity.parse.failed' ? 400 : 500;
  if (status === 500) {
    console.error('Unhandled request error');
    return res.status(500).json({ error: 'Internal server error' });
  }
  return res.status(status).json({ error: status === 413 ? 'Request body is too large' : 'Invalid JSON body' });
});

let isShuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`Received ${signal}; closing server and database connection.`);

  await new Promise<void>((resolve) => {
    if (httpServer.listening) {
      io.close(() => resolve());
    } else {
      resolve();
    }
  });
  await endStaleSpaces();
  await disconnectDatabase();
}

process.on('SIGINT', () => { void shutdown('SIGINT'); });
process.on('SIGTERM', () => { void shutdown('SIGTERM'); });

async function start(): Promise<void> {
  validateAuthConfiguration();
  await connectDatabase();
  await endStaleRandomChatSessions();
  await initializeCommunityModels();
  await initializeSpaceModels();
  await endStaleSpaces();
  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(port, () => {
      httpServer.off('error', reject);
      console.log(`UniChat API and Socket.IO listening on port ${port}.`);
      resolve();
    });
  });
}

void start().catch(async () => {
  console.error('Could not configure or start the backend. Check MONGODB_URI, JWT_SECRET, UNIVERSITY_EMAIL_DOMAINS, and Atlas network access.');
  await disconnectDatabase();
  process.exitCode = 1;
});
