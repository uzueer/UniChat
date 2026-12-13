import { Router, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import mongoose from 'mongoose';
import { Server } from 'socket.io';
import { getPublicUser, requireAuth } from './auth';
import { CommunityPost } from './models/CommunityPost';
import { CommunityReply } from './models/CommunityReply';

const PAGE_SIZE_MAX = 30;
const postMaxLength = 1200;
const replyMaxLength = 800;

function asyncHandler(handler: (req: Request, res: Response) => Promise<unknown>) {
  return (req: Request, res: Response, next: (error?: unknown) => void) => {
    void handler(req, res).catch(next);
  };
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

async function formatPost(post: any, viewerId: string) {
  const authorId = String(post.authorId?._id ?? post.authorId);
  return {
    id: String(post._id),
    content: post.content,
    author: post.authorId?.displayName
      ? { id: authorId, displayName: post.authorId.displayName, avatar: post.authorId.avatar ?? null }
      : await publicAuthor(authorId),
    likeCount: Array.isArray(post.likes) ? post.likes.length : 0,
    likedByMe: Array.isArray(post.likes) && post.likes.some((id: unknown) => String(id) === viewerId),
    replyCount: post.replyCount ?? 0,
    createdAt: post.createdAt,
    updatedAt: post.updatedAt,
  };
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
  (req.app.locals.io as Server).to('community').emit(event, payload);
}

export const communityRouter = Router();

communityRouter.get('/posts', requireAuth, asyncHandler(async (req, res) => {
  const page = pageNumber(req.query.page, 1);
  const limit = Math.min(pageNumber(req.query.limit, 20), PAGE_SIZE_MAX);
  const posts = await CommunityPost.find()
    .sort({ createdAt: -1, _id: -1 })
    .skip((page - 1) * limit)
    .limit(limit + 1)
    .populate('authorId', 'displayName avatar')
    .lean();
  const hasMore = posts.length > limit;
  const items = await Promise.all(posts.slice(0, limit).map((post) => formatPost(post, req.userId!)));
  res.json({ posts: items, page, hasMore });
}));

communityRouter.post('/posts', requireAuth, createPostLimit, asyncHandler(async (req, res) => {
  const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
  if (!content || content.length > postMaxLength) {
    res.status(400).json({ error: `Posts must contain 1 to ${postMaxLength} characters.` });
    return;
  }
  const post = await CommunityPost.create({ authorId: req.userId, content });
  const populated = await CommunityPost.findById(post._id).populate('authorId', 'displayName avatar').lean();
  const formatted = await formatPost(populated, req.userId!);
  broadcast(req, 'community:post-created', formatted);
  res.status(201).json({ post: formatted });
}));

communityRouter.get('/posts/:postId/replies', requireAuth, asyncHandler(async (req, res) => {
  if (!objectId(req.params.postId)) {
    res.status(400).json({ error: 'Invalid post.' });
    return;
  }
  const page = pageNumber(req.query.page, 1);
  const limit = Math.min(pageNumber(req.query.limit, 20), PAGE_SIZE_MAX);
  const post = await CommunityPost.findById(req.params.postId).select('_id');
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

communityRouter.post('/posts/:postId/replies', requireAuth, createReplyLimit, asyncHandler(async (req, res) => {
  if (!objectId(req.params.postId)) {
    res.status(400).json({ error: 'Invalid post.' });
    return;
  }
  const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
  if (!content || content.length > replyMaxLength) {
    res.status(400).json({ error: `Replies must contain 1 to ${replyMaxLength} characters.` });
    return;
  }
  const post = await CommunityPost.findById(req.params.postId);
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
  const post = await CommunityPost.findByIdAndUpdate(req.params.postId, update, { returnDocument: 'after' });
  if (!post) {
    res.status(404).json({ error: 'Post not found.' });
    return;
  }
  const payload = { postId: String(post._id), likeCount: post.likes.length, userId: req.userId, liked };
  broadcast(req, 'community:reaction-updated', payload);
  res.json({ likeCount: payload.likeCount, likedByMe: liked });
}

communityRouter.put('/posts/:postId/like', requireAuth, asyncHandler(async (req, res) => setLike(req, res, true)));
communityRouter.delete('/posts/:postId/like', requireAuth, asyncHandler(async (req, res) => setLike(req, res, false)));

export function installCommunitySockets(io: Server): void {
  io.on('connection', (socket) => { void socket.join('community'); });
}

export async function initializeCommunityModels(): Promise<void> {
  await Promise.all([CommunityPost.init(), CommunityReply.init()]);
}
