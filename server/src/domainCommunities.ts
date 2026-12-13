import { CommunityPost } from './models/CommunityPost';
import { DomainCommunity } from './models/DomainCommunity';
import { User } from './models/User';

export function emailDomain(email: string): string {
  return email.slice(email.lastIndexOf('@') + 1).trim().toLowerCase();
}

function defaultCommunityName(domain: string): string {
  const knownNames: Record<string, string> = {
    'srmap.edu.in': 'SRM AP',
  };
  if (knownNames[domain]) return `${knownNames[domain]} Community`;
  const firstLabel = domain.split('.')[0].replace(/[-_]+/g, ' ').trim();
  const name = firstLabel ? firstLabel[0].toUpperCase() + firstLabel.slice(1) : domain;
  return `${name} Community`.slice(0, 80);
}

export async function ensureDomainCommunity(domainValue: string): Promise<any> {
  const domain = domainValue.trim().toLowerCase();
  try {
    return await DomainCommunity.findOneAndUpdate(
      { domain },
      { $setOnInsert: {
        domain,
        name: defaultCommunityName(domain),
        description: `Community for verified ${domain} email users.`,
        memberCount: 0,
      } },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
    );
  } catch (error: any) {
    if (error?.code !== 11000) throw error;
    const existing = await DomainCommunity.findOne({ domain });
    if (!existing) throw error;
    return existing;
  }
}

export async function assignVerifiedUserToDomainCommunity(userId: string): Promise<any | null> {
  const user = await User.findOne({ _id: userId, emailVerified: true }).select('email emailDomain universityDomain communityId communityMembershipStatus');
  if (!user) return null;

  const domain = emailDomain(user.email);
  const community = await ensureDomainCommunity(domain);
  const oldCommunityId = user.communityId ? String(user.communityId) : null;
  const newCommunityId = String(community._id);
  const needsAssignment = oldCommunityId !== newCommunityId
    || user.emailDomain !== domain
    || user.universityDomain !== domain
    || user.communityMembershipStatus !== 'active';

  if (needsAssignment) {
    // Compare the values we read so concurrent requests cannot both count the
    // same user as a new community member.
    const result = await User.updateOne({
      _id: user._id,
      emailVerified: true,
      emailDomain: user.emailDomain ?? null,
      universityDomain: user.universityDomain,
      communityId: user.communityId ?? null,
      communityMembershipStatus: user.communityMembershipStatus,
    }, {
      $set: {
        emailDomain: domain,
        universityDomain: domain,
        communityId: community._id,
        communityMembershipStatus: 'active',
      },
    });
    if (result.modifiedCount) {
      if (oldCommunityId !== newCommunityId) {
        await DomainCommunity.updateOne({ _id: community._id }, { $inc: { memberCount: 1 } });
      }
      if (oldCommunityId && oldCommunityId !== newCommunityId) {
        await DomainCommunity.updateOne({ _id: oldCommunityId, memberCount: { $gt: 0 } }, { $inc: { memberCount: -1 } });
      }
    }
  }

  return community;
}

export async function initializeDomainCommunities(): Promise<void> {
  await DomainCommunity.init();
  const users = await User.find({ emailVerified: true }).select('_id email').lean();
  const usersByDomain = new Map<string, typeof users>();

  for (const user of users) {
    const domain = emailDomain(user.email);
    const group = usersByDomain.get(domain) ?? [];
    group.push(user);
    usersByDomain.set(domain, group);
  }

  for (const [domain, domainUsers] of usersByDomain) {
    const community = await ensureDomainCommunity(domain);
    const userIds = domainUsers.map((user) => user._id);
    await User.updateMany({ _id: { $in: userIds } }, {
      $set: {
        emailDomain: domain,
        universityDomain: domain,
        communityId: community._id,
        communityMembershipStatus: 'active',
      },
    });
    await CommunityPost.updateMany(
      { authorId: { $in: userIds }, communityId: { $exists: false } },
      { $set: { communityId: community._id } },
    );
    const memberCount = await User.countDocuments({ communityId: community._id, emailVerified: true });
    await DomainCommunity.updateOne({ _id: community._id }, { $set: { memberCount } });
  }
}
