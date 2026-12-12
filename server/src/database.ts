import mongoose from 'mongoose';

const expectedDatabaseName = 'unichat';

export function validateAtlasUri(uri: string | undefined): string {
  if (!uri?.trim()) {
    throw new Error('MONGODB_URI is required. Set it in server/.env before starting the backend.');
  }

  let parsedUri: URL;
  try {
    parsedUri = new URL(uri);
  } catch {
    throw new Error('MONGODB_URI is not a valid MongoDB connection string.');
  }

  if (parsedUri.protocol !== 'mongodb+srv:') {
    throw new Error('MONGODB_URI must use the mongodb+srv Atlas connection protocol.');
  }

  if (parsedUri.pathname.replace(/^\/+/, '') !== expectedDatabaseName) {
    throw new Error(`MONGODB_URI must select the ${expectedDatabaseName} database.`);
  }

  return uri;
}

export async function connectDatabase(uri = process.env.MONGODB_URI): Promise<void> {
  await mongoose.connect(validateAtlasUri(uri), { serverSelectionTimeoutMS: 10000 });
}

export function isDatabaseConnected(): boolean {
  return mongoose.connection.readyState === 1;
}

export async function disconnectDatabase(): Promise<void> {
  await mongoose.disconnect();
}
