import mongoose, { Schema } from 'mongoose';

const userSchema = new Schema({
  displayName: { type: String, required: true, trim: true, minlength: 2, maxlength: 40 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 254 },
  googleId: { type: String, unique: true, sparse: true, trim: true },
  universityDomain: { type: String, required: true, lowercase: true, trim: true, index: true },
  emailDomain: { type: String, lowercase: true, trim: true, index: true },
  communityId: { type: Schema.Types.ObjectId, ref: 'DomainCommunity', default: null, index: true },
  communityMembershipStatus: { type: String, enum: ['pending', 'active', 'suspended'], default: 'pending', required: true },
  emailVerified: { type: Boolean, default: false, required: true },
  avatar: { type: String, default: null },
}, { timestamps: true });

export const User = mongoose.models.User ?? mongoose.model('User', userSchema);
