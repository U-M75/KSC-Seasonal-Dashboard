const SLACK_API_BASE = 'https://slack.com/api';

export interface SlackDirectoryMember {
  slack_user_id: string;
  full_name: string;
  email: string;
  avatar_url: string | null;
  title: string;
  display_name: string;
  is_guest: boolean;
}

let cachedSlackUsers: SlackDirectoryMember[] | null = null;
let slackUsersCacheExpiry = 0;

export function isStagingMode(): boolean {
  if (process.env.STAGING_MODE === 'true') return true;
  if (process.env.VERCEL_ENV && process.env.VERCEL_ENV !== 'production') return true;
  if (process.env.NODE_ENV !== 'production' && !process.env.VERCEL) return true;
  return false;
}

export async function sendSlackDirectMessage(opts: {
  email: string;
  text: string;
  token?: string;
  isSecurityOtp?: boolean;
}) {
  const token = (opts.token || process.env.SLACK_BOT_TOKEN || '').trim();
  if (!token) {
    throw new Error('SLACK_BOT_TOKEN is not configured.');
  }

  const lookupRes = await fetch(
    `${SLACK_API_BASE}/users.lookupByEmail?email=${encodeURIComponent(opts.email)}`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  const lookupData = await lookupRes.json();
  if (!lookupData.ok || !lookupData.user?.id) {
    throw new Error(`Slack user lookup failed for ${opts.email}: ${lookupData.error || 'Not found'}`);
  }

  const openRes = await fetch(`${SLACK_API_BASE}/conversations.open`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json; charset=utf-8',
    },
    body: JSON.stringify({ users: lookupData.user.id }),
  });
  const openData = await openRes.json();
  if (!openData.ok || !openData.channel?.id) {
    throw new Error(`Failed to open Slack DM with ${opts.email}: ${openData.error || 'Unknown'}`);
  }

  const postRes = await fetch(`${SLACK_API_BASE}/chat.postMessage`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json; charset=utf-8',
    },
    body: JSON.stringify({
      channel: openData.channel.id,
      text: opts.text,
      mrkdwn: true,
    }),
  });
  const postData = await postRes.json();
  if (!postData.ok) {
    throw new Error(`Failed to send Slack DM to ${opts.email}: ${postData.error || 'Unknown'}`);
  }
  return postData;
}

export async function fetchSlackWorkspaceUsers(opts?: {
  forceRefresh?: boolean;
}): Promise<SlackDirectoryMember[]> {
  const now = Date.now();
  if (!opts?.forceRefresh && cachedSlackUsers && now < slackUsersCacheExpiry) {
    return cachedSlackUsers;
  }

  const token = process.env.SLACK_BOT_TOKEN?.trim();
  if (!token) {
    return [];
  }

  try {
    let allMembers: Array<Record<string, unknown>> = [];
    let cursor: string | null = null;
    let pageCount = 0;

    do {
      pageCount += 1;
      let url = `${SLACK_API_BASE}/users.list?limit=200`;
      if (cursor) url += `&cursor=${encodeURIComponent(cursor)}`;

      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!data.ok || !Array.isArray(data.members)) break;

      allMembers = allMembers.concat(data.members);
      cursor = data.response_metadata?.next_cursor || null;
    } while (cursor && pageCount < 50);

    const filtered: SlackDirectoryMember[] = allMembers
      .filter((m) => !m.deleted && !m.is_bot && m.id !== 'USLACKBOT')
      .map((m) => {
        const profile = (m.profile || {}) as Record<string, unknown>;
        const rawEmail = String(profile.email || '');
        const email = rawEmail.trim().toLowerCase();
        const isGuest = Boolean(m.is_restricted || m.is_ultra_restricted);
        const defaultTitle = isGuest
          ? m.is_ultra_restricted
            ? 'Single-Channel Guest'
            : 'Multi-Channel Guest'
          : 'Team Member';

        return {
          slack_user_id: String(m.id || ''),
          full_name: String(profile.real_name || m.real_name || m.name || 'Team Member'),
          email,
          avatar_url: (profile.image_72 || profile.image_192 || profile.image_48 || null) as
            | string
            | null,
          title: String(profile.title || defaultTitle),
          display_name: String(profile.display_name || m.name || ''),
          is_guest: isGuest,
        };
      });

    cachedSlackUsers = filtered;
    slackUsersCacheExpiry = now + 5 * 60 * 1000;
    return filtered;
  } catch {
    return [];
  }
}
