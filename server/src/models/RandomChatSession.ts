import mongoose, { Schema } from 'mongoose';

const randomChatSessionSchema = new Schema({
  participants: [{ type: Schema.Types.ObjectId, ref: 'User', required: true }],
  status: { type: String, enum: ['active', 'ended'], required: true, default: 'active' },
  startedAt: { type: Date, default: Date.now, required: true },
  endedAt: { type: Date, default: null },
  endReason: { type: String, enum: ['left', 'next', 'disconnect', 'negotiation-failed'], default: null },
}, { timestamps: true });

randomChatSessionSchema.index({ participants: 1, status: 1 }, {
  unique: true,
  partialFilterExpression: { status: 'active' },
});

export const RandomChatSession = mongoose.models.RandomChatSession
  ?? mongoose.model('RandomChatSession', randomChatSessionSchema);
