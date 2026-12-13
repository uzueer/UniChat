import mongoose, { Schema } from 'mongoose';

const attachmentSchema = new Schema({
  sessionId: { type: Schema.Types.ObjectId, ref: 'RandomChatSession', required: true, index: true },
  originalFilename: { type: String, required: true, maxlength: 180 },
  storageKey: { type: String, required: true, unique: true, select: false },
  mimeType: { type: String, required: true },
  size: { type: Number, required: true, min: 1, max: 10 * 1024 * 1024 },
  uploaderId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  storageProvider: { type: String, enum: ['local'], default: 'local', required: true },
}, { timestamps: { createdAt: true, updatedAt: false } });

export const Attachment = mongoose.models.Attachment ?? mongoose.model('Attachment', attachmentSchema);
