import mongoose, { Schema } from 'mongoose';

const spaceParticipantSchema = new Schema({
  spaceId: { type: Schema.Types.ObjectId, ref: 'Space', required: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  socketId: { type: String, default: null },
  role: { type: String, enum: ['host', 'speaker', 'listener'], required: true },
  requestStatus: { type: String, enum: ['none', 'pending', 'rejected'], default: 'none', required: true },
  muted: { type: Boolean, default: true, required: true },
  joinedAt: { type: Date, default: Date.now, required: true },
  leftAt: { type: Date, default: null },
}, { timestamps: true });

spaceParticipantSchema.index({ spaceId: 1, leftAt: 1, joinedAt: 1 });
spaceParticipantSchema.index({ spaceId: 1, userId: 1 }, { unique: true });
spaceParticipantSchema.index({ userId: 1 }, { unique: true, partialFilterExpression: { leftAt: null } });

export const SpaceParticipant = mongoose.models.SpaceParticipant
  ?? mongoose.model('SpaceParticipant', spaceParticipantSchema);
