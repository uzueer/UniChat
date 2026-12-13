import mongoose, { Schema } from 'mongoose';

const spaceSchema = new Schema({
  title: { type: String, required: true, trim: true, minlength: 3, maxlength: 70 },
  hostId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  status: { type: String, enum: ['live', 'ended'], default: 'live', required: true, index: true },
  participantCount: { type: Number, default: 0, min: 0, required: true },
  endedAt: { type: Date, default: null },
}, { timestamps: true });

spaceSchema.index({ status: 1, createdAt: -1 });

export const Space = mongoose.models.Space ?? mongoose.model('Space', spaceSchema);
