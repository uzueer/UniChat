import mongoose, { Schema } from 'mongoose';

const emailVerificationSchema = new Schema({
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  tokenHash: { type: String, required: true },
  attempts: { type: Number, default: 0, required: true },
  expiresAt: { type: Date, required: true, index: { expires: 0 } },
}, { timestamps: { createdAt: true, updatedAt: false } });

export const EmailVerification = mongoose.models.EmailVerification
  ?? mongoose.model('EmailVerification', emailVerificationSchema);
