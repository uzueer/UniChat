import mongoose, { Schema } from 'mongoose';

const communityPostSchema = new Schema({
  communityId: { type: Schema.Types.ObjectId, ref: 'DomainCommunity', required: true, index: true },
  authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  content: { type: String, default: '', trim: true },
  image: {
    storageKey: { type: String, default: null },
    originalFilename: { type: String, default: null, maxlength: 180 },
    mimeType: { type: String, default: null, enum: [null, 'image/jpeg', 'image/png', 'image/webp'] },
    size: { type: Number, default: null, min: 1, max: 5 * 1024 * 1024 },
  },
  poll: {
    question: { type: String, trim: true, maxlength: 240 },
    options: [{
      id: { type: String, required: true },
      text: { type: String, required: true, trim: true, maxlength: 100 },
      votes: { type: Number, default: 0, min: 0 },
    }],
    voters: [{ type: Schema.Types.ObjectId, ref: 'User' }],
  },
  likes: [{ type: Schema.Types.ObjectId, ref: 'User' }],
  replyCount: { type: Number, default: 0, min: 0, required: true },
}, { timestamps: true });

communityPostSchema.index({ createdAt: -1, _id: -1 });
communityPostSchema.index({ communityId: 1, createdAt: -1, _id: -1 });

export const CommunityPost = mongoose.models.CommunityPost
  ?? mongoose.model('CommunityPost', communityPostSchema);
