import mongoose, { Schema } from 'mongoose';

const chatMessageSchema = new Schema({
  sessionId: { type: Schema.Types.ObjectId, ref: 'RandomChatSession', required: true, index: true },
  senderId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  type: { type: String, enum: ['text', 'file'], required: true },
  text: { type: String, maxlength: 2000, default: null },
  attachmentId: { type: Schema.Types.ObjectId, ref: 'Attachment', default: null },
}, { timestamps: { createdAt: true, updatedAt: false } });

chatMessageSchema.index({ sessionId: 1, createdAt: -1 });

export const ChatMessage = mongoose.models.ChatMessage ?? mongoose.model('ChatMessage', chatMessageSchema);
