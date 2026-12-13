import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import multer from 'multer';

const uploadRoot = path.resolve(process.env.UPLOAD_DIR || path.resolve(__dirname, '../uploads'));
const acceptedMimeTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
export const MAX_IMAGE_SIZE = 5 * 1024 * 1024;

export function imageUpload(directory: 'community' | 'profile') {
  const destination = path.join(uploadRoot, directory);
  fs.mkdirSync(destination, { recursive: true });
  return multer({
    storage: multer.diskStorage({
      destination: (_req, _file, callback) => callback(null, destination),
      filename: (_req, _file, callback) => callback(null, randomUUID()),
    }),
    limits: { fileSize: MAX_IMAGE_SIZE, files: 1 },
    fileFilter: (_req, file, callback) => acceptedMimeTypes.has(file.mimetype)
      ? callback(null, true)
      : callback(new Error('Unsupported image type')),
  });
}

export function isValidImageFile(file: Express.Multer.File): boolean {
  const extension = path.extname(file.originalname).toLowerCase();
  if (file.mimetype === 'image/jpeg' && ['.jpg', '.jpeg'].includes(extension)) {
    const bytes = fs.readFileSync(file.path);
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (file.mimetype === 'image/png' && extension === '.png') {
    const bytes = fs.readFileSync(file.path);
    return bytes.length >= 8 && Array.from(bytes.subarray(0, 8)).join(',') === '137,80,78,71,13,10,26,10';
  }
  if (file.mimetype === 'image/webp' && extension === '.webp') {
    const bytes = fs.readFileSync(file.path);
    return bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP';
  }
  return false;
}

export function imageStorageKey(directory: 'community' | 'profile', filename: string): string {
  return `${directory}/${filename}`;
}

export function resolveImagePath(storageKey: string): string | null {
  if (!/^(community|profile)\/[0-9a-f-]{36}$/.test(storageKey)) return null;
  const fullPath = path.resolve(uploadRoot, storageKey);
  return path.dirname(fullPath) === path.join(uploadRoot, storageKey.split('/')[0]) ? fullPath : null;
}

export async function removeImageFile(filePath: string): Promise<void> {
  await fs.promises.unlink(filePath).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
}

export function removeUploadedImage(file: Express.Multer.File): void {
  if (fs.existsSync(file.path)) fs.unlinkSync(file.path);
}
