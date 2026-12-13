import mongoose, { Schema } from 'mongoose';

const savedPostSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  postId: { type: Schema.Types.ObjectId, ref: 'CommunityPost', required: true },
}, { timestamps: { createdAt: true, updatedAt: false } });

savedPostSchema.index({ userId: 1, postId: 1 }, { unique: true });
savedPostSchema.index({ userId: 1, createdAt: -1 });

export const SavedPost = mongoose.models.SavedPost ?? mongoose.model('SavedPost', savedPostSchema);
