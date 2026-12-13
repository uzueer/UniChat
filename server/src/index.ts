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
import { installPresenceSockets } from './presence';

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
installPresenceSockets(io);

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
      httpServer.listen(port, '0.0.0.0', () => {
      httpServer.off('error', reject);
      console.log(`UniChat API and Socket.IO listening on port ${port}.`);
      resolve();
    });
  });
}

function safeStartupError(error: unknown): string {
  const failure = typeof error === 'object' && error !== null ? error as any : {};
  if (failure.name === 'MongooseServerSelectionError') {
    const codes = new Set<string>();
    for (const server of failure.reason?.servers?.values?.() ?? []) {
      let cause = server?.error;
      for (let depth = 0; cause && depth < 4; depth += 1, cause = cause.cause) {
        if (typeof cause.code === 'string' && /^[A-Z0-9_]+$/.test(cause.code)) codes.add(cause.code);
      }
    }
    if (codes.has('ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR')) {
      return 'MongoDB TLS handshake failed. Check that the Atlas cluster is active, your current IP is on its access list, and your network allows outbound TLS on port 27017.';
    }
    if (codes.size) return `MongoDB nodes could not be reached (${[...codes].join(', ')}). Check Atlas network access and cluster status.`;
    return 'MongoDB nodes could not be reached. Check Atlas network access and cluster status.';
  }
  if (typeof failure.message === 'string' && failure.message.includes('JWT_SECRET')) {
    return 'JWT_SECRET is missing or invalid. Set a random secret of at least 32 characters in server/.env.';
  }
  if (typeof failure.message === 'string' && failure.message.includes('MONGODB_URI')) {
    return 'MONGODB_URI is missing or invalid. Set a mongodb+srv URI selecting the unichat database in server/.env.';
  }
  return 'Could not start the backend. Check server configuration and database connectivity.';
}

void start().catch(async (error) => {
  // Keep connection strings and credentials out of startup logs.
  console.error(safeStartupError(error));
  await disconnectDatabase();
  process.exitCode = 1;
});
