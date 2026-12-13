import mongoose, { Schema } from 'mongoose';

const communityReplySchema = new Schema({
  postId: { type: Schema.Types.ObjectId, ref: 'CommunityPost', required: true },
  authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  content: { type: String, required: true, trim: true, minlength: 1, maxlength: 800 },
}, { timestamps: true });

communityReplySchema.index({ postId: 1, createdAt: 1, _id: 1 });

export const CommunityReply = mongoose.models.CommunityReply
  ?? mongoose.model('CommunityReply', communityReplySchema);
