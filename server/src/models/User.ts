import mongoose, { Schema } from 'mongoose';

const userSchema = new Schema({
  displayName: { type: String, required: true, trim: true, minlength: 2, maxlength: 40 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 254 },
  passwordHash: { type: String, required: true, select: false },
  universityDomain: { type: String, required: true, lowercase: true, trim: true, index: true },
  emailVerified: { type: Boolean, default: false, required: true },
  avatar: { type: String, default: null },
}, { timestamps: true });

export const User = mongoose.models.User ?? mongoose.model('User', userSchema);
