import mongoose, { Schema } from 'mongoose';

const domainCommunitySchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 80 },
  domain: { type: String, required: true, lowercase: true, trim: true, maxlength: 253 },
  description: { type: String, required: true, trim: true, maxlength: 240 },
  memberCount: { type: Number, default: 0, min: 0, required: true },
}, { timestamps: true });

domainCommunitySchema.index({ domain: 1 }, { unique: true });

export const DomainCommunity = mongoose.models.DomainCommunity
  ?? mongoose.model('DomainCommunity', domainCommunitySchema);
