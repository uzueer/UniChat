import { Router, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { rateLimit } from 'express-rate-limit';
import mongoose from 'mongoose';
import { Server } from 'socket.io';
import { getPublicUser, requireAuth } from './auth';
import { CommunityPost } from './models/CommunityPost';
import { CommunityReply } from './models/CommunityReply';
import { Follow } from './models/Follow';
import { SavedPost } from './models/SavedPost';
import { DomainCommunity } from './models/DomainCommunity';
import { User } from './models/User';
import { imageStorageKey, imageUpload, isValidImageFile, removeUploadedImage, resolveImagePath } from './imageStorage';
import { assignVerifiedUserToDomainCommunity, initializeDomainCommunities } from './domainCommunities';

declare global {
  namespace Express {
    interface Request { communityId?: string; }
  }
}

const PAGE_SIZE_MAX = 30;
const postMaxLength = 1200;
const replyMaxLength = 800;
const pollQuestionMaxLength = 240;
const pollOptionMaxLength = 100;
const communityImageUpload = imageUpload('community');
const IntlSegmenter = (Intl as any).Segmenter;
const graphemeLength = (value: string): number => IntlSegmenter
  ? [...new IntlSegmenter(undefined, { granularity: 'grapheme' }).segment(value)].length
  : Array.from(value).length;

function asyncHandler(handler: (req: Request, res: Response) => Promise<unknown>) {
  return (req: Request, res: Response, next: (error?: unknown) => void) => {
    void handler(req, res).catch(next);
  };
}

function requireDomainCommunity(req: Request, res: Response, next: (error?: unknown) => void): void {
  void assignVerifiedUserToDomainCommunity(req.userId!)
    .then((community) => {
      if (!community) { res.status(403).json({ error: 'Verify your email to access your community.' }); return; }
      req.communityId = String(community._id);
      next();
    })
    .catch(next);
}

function objectId(value: unknown): value is string {
  return typeof value === 'string' && mongoose.isValidObjectId(value);
}

function pageNumber(value: unknown, fallback: number): number {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return fallback;
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : fallback;
}

function rateLimitForUser(limit: number, message: string) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => req.userId!,
    message: { error: message },
  });
}

const createPostLimit = rateLimitForUser(8, 'You have posted a lot recently. Try again in a little while.');
const createReplyLimit = rateLimitForUser(20, 'You have replied a lot recently. Try again in a little while.');

async function publicAuthor(userId: string) {
  const user = await getPublicUser(userId);
  return user ? { id: user.id, displayName: user.displayName, avatar: user.avatar } : { id: userId, displayName: 'Student', avatar: null };
}

async function formatPost(post: any, viewerId: string, followingIds: Set<string>, savedIds: Set<string>) {
  const authorId = String(post.authorId?._id ?? post.authorId);
  const postId = String(post._id);
  const author = post.authorId?.displayName
    ? { id: authorId, displayName: post.authorId.displayName, avatar: post.authorId.avatar ?? null }
    : await publicAuthor(authorId);
  return {
    id: postId,
    content: post.content,
    image: post.image?.storageKey ? {
      url: `/community/posts/${postId}/image`,
      filename: post.image.originalFilename,
      mimeType: post.image.mimeType,
      size: post.image.size,
    } : null,
    poll: post.poll?.question ? {
      question: post.poll.question,
      options: (post.poll.options ?? []).map((option: any) => ({ id: option.id, text: option.text, votes: option.votes ?? 0 })),
      totalVotes: (post.poll.options ?? []).reduce((sum: number, option: any) => sum + (option.votes ?? 0), 0),
      viewerVoted: (post.poll.voters ?? []).some((id: unknown) => String(id) === viewerId),
    } : null,
    author: { ...author, isFollowing: followingIds.has(authorId) },
    likeCount: Array.isArray(post.likes) ? post.likes.length : 0,
    likedByMe: Array.isArray(post.likes) && post.likes.some((id: unknown) => String(id) === viewerId),
    savedByMe: savedIds.has(postId),
    replyCount: post.replyCount ?? 0,
    createdAt: post.createdAt,
    updatedAt: post.updatedAt,
  };
}

async function formatPosts(posts: any[], viewerId: string) {
  if (!posts.length) return [];
  const authorIds = [...new Set(posts.map((post) => String(post.authorId?._id ?? post.authorId)))];
  const postIds = posts.map((post) => post._id);
  const [follows, saves] = await Promise.all([
    Follow.find({ followerId: viewerId, followingId: { $in: authorIds } }).select('followingId').lean(),
    SavedPost.find({ userId: viewerId, postId: { $in: postIds } }).select('postId').lean(),
  ]);
  const followingIds = new Set(follows.map((item) => String(item.followingId)));
  const savedIds = new Set(saves.map((item) => String(item.postId)));
  return Promise.all(posts.map((post) => formatPost(post, viewerId, followingIds, savedIds)));
}

function imageUploadMiddleware(req: Request, res: Response, next: (error?: unknown) => void): void {
  communityImageUpload.single('image')(req, res, (error) => {
    if (error) {
      const tooLarge = (error as any).code === 'LIMIT_FILE_SIZE';
      res.status(tooLarge ? 413 : 400).json({ error: tooLarge ? 'Images must be 5 MB or smaller.' : 'Choose a JPG, PNG, or WEBP image.' });
      return;
    }
    next();
  });
}

function safeFilename(filename: string): string {
  return path.basename(filename.replace(/\\/g, '/')).replace(/[\x00-\x1f\x7f";]/g, '').slice(0, 180) || 'community-image';
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function studentSummaries(userIds: unknown[], viewerId: string) {
  const ids = userIds.map(String);
  if (!ids.length) return [];
  const [users, followed, followerCounts, followingCounts] = await Promise.all([
    User.find({ _id: { $in: ids }, emailVerified: true }).select('displayName avatar').lean(),
    Follow.find({ followerId: viewerId, followingId: { $in: ids } }).select('followingId').lean(),
    Follow.aggregate([
      { $match: { followingId: { $in: userIds.map((id) => new mongoose.Types.ObjectId(String(id))) } } },
      { $group: { _id: '$followingId', count: { $sum: 1 } } },
    ]),
    Follow.aggregate([
      { $match: { followerId: { $in: userIds.map((id) => new mongoose.Types.ObjectId(String(id))) } } },
      { $group: { _id: '$followerId', count: { $sum: 1 } } },
    ]),
  ]);
  const followedIds = new Set(followed.map((item) => String(item.followingId)));
  const followersById = new Map(followerCounts.map((item) => [String(item._id), item.count]));
  const followingById = new Map(followingCounts.map((item) => [String(item._id), item.count]));
  return users.map((user) => ({
    id: String(user._id), displayName: user.displayName, avatar: user.avatar ?? null,
    isFollowing: followedIds.has(String(user._id)),
    followerCount: followersById.get(String(user._id)) ?? 0,
    followingCount: followingById.get(String(user._id)) ?? 0,
  }));
}

async function formatReply(reply: any) {
  const authorId = String(reply.authorId?._id ?? reply.authorId);
  return {
    id: String(reply._id),
    postId: String(reply.postId),
    content: reply.content,
    author: reply.authorId?.displayName
      ? { id: authorId, displayName: reply.authorId.displayName, avatar: reply.authorId.avatar ?? null }
      : await publicAuthor(authorId),
    createdAt: reply.createdAt,
  };
}

function broadcast(req: Request, event: string, payload: unknown): void {
  if (req.communityId) (req.app.locals.io as Server).to(`community:${req.communityId}`).emit(event, payload);
}

export const communityRouter = Router();

communityRouter.get('/students', requireAuth, requireDomainCommunity, asyncHandler(async (req, res) => {
  const page = pageNumber(req.query.page, 1);
  const limit = Math.min(pageNumber(req.query.limit, 20), PAGE_SIZE_MAX);
  const query = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 60) : '';
  const criteria: Record<string, unknown> = { _id: { $ne: req.userId }, emailVerified: true };
  if (query) {
    const search = { $regex: escapeRegex(query), $options: 'i' };
    criteria.$or = [{ displayName: search }, { email: search }];
  }
  const users = await User.find(criteria).select('displayName avatar').sort({ displayName: 1, _id: 1 }).skip((page - 1) * limit).limit(limit + 1).lean();
  const hasMore = users.length > limit;
  const students = await studentSummaries(users.slice(0, limit).map((user) => user._id), req.userId!);
  res.json({ students, page, hasMore });
}));

communityRouter.get('/students/:userId', requireAuth, requireDomainCommunity, asyncHandler(async (req, res) => {
  if (!objectId(req.params.userId)) { res.status(400).json({ error: 'Invalid student.' }); return; }
  if (req.params.userId === req.userId) { res.status(400).json({ error: 'Use your own account profile.' }); return; }
  const student = await User.findOne({ _id: req.params.userId, emailVerified: true }).select('displayName avatar').lean();
  if (!student) { res.status(404).json({ error: 'Student not found.' }); return; }
  const [summary] = await studentSummaries([student._id], req.userId!);
  const posts = await CommunityPost.find({ authorId: student._id, communityId: req.communityId }).sort({ createdAt: -1, _id: -1 }).limit(10).populate('authorId', 'displayName avatar').lean();
  res.json({ student: summary, posts: await formatPosts(posts, req.userId!) });
}));

communityRouter.get('/following', requireAuth, requireDomainCommunity, asyncHandler(async (req, res) => {
  const follows = await Follow.find({ followerId: req.userId }).sort({ createdAt: -1 }).select('followingId').lean();
  const students = await studentSummaries(follows.map((item) => item.followingId), req.userId!);
  res.json({ students });
}));

async function updateFollow(req: Request, res: Response, follow: boolean): Promise<void> {
  if (!objectId(req.params.userId)) { res.status(400).json({ error: 'Invalid student.' }); return; }
  if (req.params.userId === req.userId) { res.status(400).json({ error: 'You cannot follow yourself.' }); return; }
  const target = await User.findOne({ _id: req.params.userId, emailVerified: true }).select('_id');
  if (!target) { res.status(404).json({ error: 'Student not found.' }); return; }
  if (follow) {
    try { await Follow.updateOne({ followerId: req.userId, followingId: target._id }, { $setOnInsert: { followerId: req.userId, followingId: target._id } }, { upsert: true }); }
    catch (error: any) { if (error?.code !== 11000) throw error; }
  } else await Follow.deleteOne({ followerId: req.userId, followingId: target._id });
  const [followerCount, followingCount] = await Promise.all([
    Follow.countDocuments({ followingId: target._id }),
    Follow.countDocuments({ followerId: target._id }),
  ]);
  const payload = { followerId: req.userId, userId: String(target._id), isFollowing: follow, followerCount, followingCount };
  broadcast(req, 'community:follow-updated', payload);
  res.json({ isFollowing: follow, followerCount, followingCount });
}

communityRouter.put('/students/:userId/follow', requireAuth, requireDomainCommunity, asyncHandler(async (req, res) => updateFollow(req, res, true)));
communityRouter.delete('/students/:userId/follow', requireAuth, requireDomainCommunity, asyncHandler(async (req, res) => updateFollow(req, res, false)));

communityRouter.get('/posts/following', requireAuth, requireDomainCommunity, asyncHandler(async (req, res) => {
  const page = pageNumber(req.query.page, 1);
  const limit = Math.min(pageNumber(req.query.limit, 20), PAGE_SIZE_MAX);
  const follows = await Follow.find({ followerId: req.userId }).select('followingId').lean();
  if (!follows.length) { res.json({ posts: [], page, hasMore: false }); return; }
  const posts = await CommunityPost.find({ communityId: req.communityId, authorId: { $in: follows.map((item) => item.followingId) } })
    .sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit + 1)
    .populate('authorId', 'displayName avatar').lean();
  const hasMore = posts.length > limit;
  res.json({ posts: await formatPosts(posts.slice(0, limit), req.userId!), page, hasMore });
}));

communityRouter.get('/posts/saved', requireAuth, requireDomainCommunity, asyncHandler(async (req, res) => {
  const page = pageNumber(req.query.page, 1);
  const limit = Math.min(pageNumber(req.query.limit, 20), PAGE_SIZE_MAX);
  const saved = await SavedPost.find({ userId: req.userId }).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit + 1).select('postId').lean();
  const hasMore = saved.length > limit;
  const ids = saved.slice(0, limit).map((item) => item.postId);
  const found = await CommunityPost.find({ _id: { $in: ids }, communityId: req.communityId }).populate('authorId', 'displayName avatar').lean();
  const byId = new Map(found.map((post) => [String(post._id), post]));
  const ordered = ids.map((id) => byId.get(String(id))).filter(Boolean);
  res.json({ posts: await formatPosts(ordered, req.userId!), page, hasMore });
}));

communityRouter.get('/posts', requireAuth, requireDomainCommunity, asyncHandler(async (req, res) => {
  const page = pageNumber(req.query.page, 1);
  const limit = Math.min(pageNumber(req.query.limit, 20), PAGE_SIZE_MAX);
  const posts = await CommunityPost.find({ communityId: req.communityId }).sort({ createdAt: -1, _id: -1 })
    .skip((page - 1) * limit).limit(limit + 1).populate('authorId', 'displayName avatar').lean();
  const hasMore = posts.length > limit;
  res.json({ posts: await formatPosts(posts.slice(0, limit), req.userId!), page, hasMore });
}));

communityRouter.post('/posts', requireAuth, requireDomainCommunity, createPostLimit, imageUploadMiddleware, asyncHandler(async (req, res) => {
  const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
  const file = req.file;
  const pollSupplied = req.body?.poll !== undefined && req.body.poll !== null;
  let pollInput = req.body?.poll;
  let invalidPollPayload = false;
  if (typeof pollInput === 'string') {
    try { pollInput = JSON.parse(pollInput); } catch { invalidPollPayload = true; }
  }
  let poll: { question: string; options: { id: string; text: string; votes: number }[]; voters: string[] } | undefined;
  if (pollSupplied && (invalidPollPayload || !pollInput || typeof pollInput !== 'object' || Array.isArray(pollInput))) {
    if (file) removeUploadedImage(file);
    res.status(400).json({ error: 'Poll data is invalid. Add a question and 2 to 6 options.' });
    return;
  }
  if (pollSupplied) {
    const question = typeof pollInput.question === 'string' ? pollInput.question.trim() : '';
    const options = Array.isArray(pollInput.options) ? pollInput.options.map((value: unknown) => typeof value === 'string' ? value.trim() : '') : [];
    const unique = new Set(options.map((value: string) => value.toLocaleLowerCase()));
    if (!question || graphemeLength(question) > pollQuestionMaxLength || options.length < 2 || options.length > 6
      || options.some((value: string) => !value || graphemeLength(value) > pollOptionMaxLength) || unique.size !== options.length) {
      if (file) removeUploadedImage(file);
      res.status(400).json({ error: 'Polls need a question and 2 to 6 distinct, non-empty options.' });
      return;
    }
    poll = { question, options: options.map((text: string) => ({ id: randomUUID(), text, votes: 0 })), voters: [] };
  }
  if ((!content && !file && !poll) || graphemeLength(content) > postMaxLength) {
    if (file) removeUploadedImage(file);
    res.status(400).json({ error: `Posts must contain up to ${postMaxLength} characters and include text, an image, or a poll.` });
    return;
  }
  if (file && !isValidImageFile(file)) {
    removeUploadedImage(file);
    res.status(400).json({ error: 'The file contents do not match a supported image type.' });
    return;
  }
  const image = file ? {
    storageKey: imageStorageKey('community', file.filename),
    originalFilename: safeFilename(file.originalname),
    mimeType: file.mimetype,
    size: file.size,
  } : undefined;
  try {
    const post = await CommunityPost.create({ communityId: req.communityId, authorId: req.userId, content, image, poll });
    const populated = await CommunityPost.findById(post._id).populate('authorId', 'displayName avatar').lean();
    const [formatted] = await formatPosts([populated], req.userId!);
    broadcast(req, 'community:post-created', formatted);
    res.status(201).json({ post: formatted });
  } catch (error) {
    if (file) removeUploadedImage(file);
    throw error;
  }
}));

communityRouter.put('/posts/:postId/poll/vote', requireAuth, requireDomainCommunity, asyncHandler(async (req, res) => {
  if (!objectId(req.params.postId) || typeof req.body?.optionId !== 'string') {
    res.status(400).json({ error: 'Choose a valid poll option.' });
    return;
  }
  const postId = new mongoose.Types.ObjectId(req.params.postId);
  const userId = new mongoose.Types.ObjectId(req.userId!);
  const optionId = req.body.optionId;
  const updated = await CommunityPost.findOneAndUpdate(
    { _id: postId, communityId: req.communityId, 'poll.voters': { $ne: userId }, 'poll.options.id': optionId },
    { $push: { 'poll.voters': userId }, $inc: { 'poll.options.$[option].votes': 1 } },
    { arrayFilters: [{ 'option.id': optionId }], returnDocument: 'after' },
  ).populate('authorId', 'displayName avatar').lean();
  if (!updated) {
    const existing = await CommunityPost.findOne({ _id: postId, communityId: req.communityId }).select('poll.question poll.voters poll.options.id').lean();
    if (!existing) { res.status(404).json({ error: 'Post not found.' }); return; }
    if (!existing.poll?.question) { res.status(400).json({ error: 'This post does not contain a poll.' }); return; }
    if ((existing.poll.voters ?? []).some((id: unknown) => String(id) === req.userId)) { res.status(409).json({ error: 'You have already voted in this poll.' }); return; }
    res.status(400).json({ error: 'Choose a valid poll option.' });
    return;
  }
  const [formatted] = await formatPosts([updated], req.userId!);
  broadcast(req, 'community:poll-updated', { postId: formatted.id, poll: formatted.poll, userId: req.userId });
  res.json({ post: formatted });
}));

communityRouter.get('/posts/:postId/image', requireAuth, requireDomainCommunity, asyncHandler(async (req, res) => {
  if (!objectId(req.params.postId)) { res.status(404).json({ error: 'Image not found.' }); return; }
  const post = await CommunityPost.findOne({ _id: req.params.postId, communityId: req.communityId }).select('image').lean();
  const filePath = post?.image?.storageKey ? resolveImagePath(post.image.storageKey) : null;
  if (!post?.image?.mimeType || !filePath || !fs.existsSync(filePath)) { res.status(404).json({ error: 'Image not found.' }); return; }
  res.setHeader('Content-Type', post.image.mimeType);
  res.setHeader('Content-Disposition', `inline; filename="${safeFilename(post.image.originalFilename)}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.sendFile(filePath);
}));

communityRouter.put('/posts/:postId/save', requireAuth, requireDomainCommunity, asyncHandler(async (req, res) => {
  if (!objectId(req.params.postId)) { res.status(400).json({ error: 'Invalid post.' }); return; }
  if (!(await CommunityPost.exists({ _id: req.params.postId, communityId: req.communityId }))) { res.status(404).json({ error: 'Post not found.' }); return; }
  try { await SavedPost.updateOne({ userId: req.userId, postId: req.params.postId }, { $setOnInsert: { userId: req.userId, postId: req.params.postId } }, { upsert: true }); }
  catch (error: any) { if (error?.code !== 11000) throw error; }
  res.json({ saved: true });
}));

communityRouter.delete('/posts/:postId/save', requireAuth, requireDomainCommunity, asyncHandler(async (req, res) => {
  if (!objectId(req.params.postId)) { res.status(400).json({ error: 'Invalid post.' }); return; }
  if (!(await CommunityPost.exists({ _id: req.params.postId, communityId: req.communityId }))) { res.status(404).json({ error: 'Post not found.' }); return; }
  await SavedPost.deleteOne({ userId: req.userId, postId: req.params.postId });
  res.json({ saved: false });
}));

communityRouter.get('/posts/:postId/replies', requireAuth, requireDomainCommunity, asyncHandler(async (req, res) => {
  if (!objectId(req.params.postId)) {
    res.status(400).json({ error: 'Invalid post.' });
    return;
  }
  const page = pageNumber(req.query.page, 1);
  const limit = Math.min(pageNumber(req.query.limit, 20), PAGE_SIZE_MAX);
  const post = await CommunityPost.findOne({ _id: req.params.postId, communityId: req.communityId }).select('_id');
  if (!post) {
    res.status(404).json({ error: 'Post not found.' });
    return;
  }
  const replies = await CommunityReply.find({ postId: post._id })
    .sort({ createdAt: 1, _id: 1 })
    .skip((page - 1) * limit)
    .limit(limit + 1)
    .populate('authorId', 'displayName avatar')
    .lean();
  const hasMore = replies.length > limit;
  const items = await Promise.all(replies.slice(0, limit).map(formatReply));
  res.json({ replies: items, page, hasMore });
}));

communityRouter.post('/posts/:postId/replies', requireAuth, requireDomainCommunity, createReplyLimit, asyncHandler(async (req, res) => {
  if (!objectId(req.params.postId)) {
    res.status(400).json({ error: 'Invalid post.' });
    return;
  }
  const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
  if (!content || content.length > replyMaxLength) {
    res.status(400).json({ error: `Replies must contain 1 to ${replyMaxLength} characters.` });
    return;
  }
  const post = await CommunityPost.findOne({ _id: req.params.postId, communityId: req.communityId });
  if (!post) {
    res.status(404).json({ error: 'Post not found.' });
    return;
  }
  const reply = await CommunityReply.create({ postId: post._id, authorId: req.userId, content });
  const updatedPost = await CommunityPost.findByIdAndUpdate(post._id, { $inc: { replyCount: 1 } }, { returnDocument: 'after' }).select('replyCount');
  const populated = await CommunityReply.findById(reply._id).populate('authorId', 'displayName avatar').lean();
  const formatted = await formatReply(populated);
  const payload = { ...formatted, replyCount: updatedPost?.replyCount ?? post.replyCount + 1 };
  broadcast(req, 'community:reply-created', payload);
  res.status(201).json({ reply: payload });
}));

async function setLike(req: Request, res: Response, liked: boolean): Promise<void> {
  if (!objectId(req.params.postId)) {
    res.status(400).json({ error: 'Invalid post.' });
    return;
  }
  const update = liked ? { $addToSet: { likes: req.userId } } : { $pull: { likes: req.userId } };
  const post = await CommunityPost.findOneAndUpdate({ _id: req.params.postId, communityId: req.communityId }, update, { returnDocument: 'after' });
  if (!post) {
    res.status(404).json({ error: 'Post not found.' });
    return;
  }
  const payload = { postId: String(post._id), likeCount: post.likes.length, userId: req.userId, liked };
  broadcast(req, 'community:reaction-updated', payload);
  res.json({ likeCount: payload.likeCount, likedByMe: liked });
}

communityRouter.put('/posts/:postId/like', requireAuth, requireDomainCommunity, asyncHandler(async (req, res) => setLike(req, res, true)));
communityRouter.delete('/posts/:postId/like', requireAuth, requireDomainCommunity, asyncHandler(async (req, res) => setLike(req, res, false)));

export function installCommunitySockets(io: Server): void {
  io.on('connection', (socket) => {
    void assignVerifiedUserToDomainCommunity(String(socket.data.userId))
      .then((community) => community ? socket.join(`community:${community._id}`) : undefined)
      .catch(() => socket.disconnect(true));
  });
}

export async function initializeCommunityModels(): Promise<void> {
  await Promise.all([DomainCommunity.init(), CommunityPost.init(), CommunityReply.init(), Follow.init(), SavedPost.init()]);
  await initializeDomainCommunities();
}
