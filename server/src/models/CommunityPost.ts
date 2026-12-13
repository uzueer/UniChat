import mongoose, { Schema } from 'mongoose';

const communityPostSchema = new Schema({
  authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  content: { type: String, required: true, trim: true, minlength: 1, maxlength: 1200 },
  likes: [{ type: Schema.Types.ObjectId, ref: 'User' }],
  replyCount: { type: Number, default: 0, min: 0, required: true },
}, { timestamps: true });

communityPostSchema.index({ createdAt: -1, _id: -1 });

export const CommunityPost = mongoose.models.CommunityPost
  ?? mongoose.model('CommunityPost', communityPostSchema);
