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

export type SlackOtpPurpose = 'signin' | 'elevation';

export interface SlackOtpMessageRef {
  slackChannel?: string | null;
  slackMessageTs?: string | null;
  purpose?: SlackOtpPurpose;
  email?: string;
}

export const USED_SLACK_PIN_MESSAGE = 'This PIN has been used.';

function slackOtpHeading(purpose: SlackOtpPurpose, targetEmail?: string): string {
  return purpose === 'elevation'
    ? `Your Seasonal Operations Hub Super User verification code (${String(targetEmail || '').trim()}):`
    : 'Your Seasonal Operations Hub sign-in code:';
}

/** Build the Slack DM without ever putting the raw PIN in a challenge token or log. */
export function buildSlackOtpMessage(opts: {
  code: string;
  purpose?: SlackOtpPurpose;
  targetEmail?: string;
}): string {
  const code = String(opts.code || '').trim();
  if (!/^\d{6}$/.test(code)) throw new Error('A 6-digit OTP is required.');
  const purpose = opts.purpose === 'elevation' ? 'elevation' : 'signin';
  return [
    slackOtpHeading(purpose, opts.targetEmail),
    '',
    `${code.slice(0, 3)} ${code.slice(3)}`,
    '',
    "Expires in 10 minutes. If you didn't ask for this, ignore it and please contact the app developer.",
  ].join('\n');
}

/** Keep the original DM visible while removing the consumed PIN from it. */
export function buildUsedSlackOtpMessage(
  ref: Pick<SlackOtpMessageRef, 'purpose' | 'email'>
): string {
  const purpose = ref.purpose === 'elevation' ? 'elevation' : 'signin';
  return [
    slackOtpHeading(purpose, ref.email),
    '',
    USED_SLACK_PIN_MESSAGE,
    '',
    'This code is no longer valid. Request a new code from Seasonal Operations Hub if you need one.',
  ].join('\n');
}

let cachedSlackUsers: SlackDirectoryMember[] | null = null;
let slackUsersCacheExpiry = 0;

export function isStagingMode(): boolean {
  if (process.env.STAGING_MODE === 'true') return true;
  if (process.env.VERCEL_ENV && process.env.VERCEL_ENV !== 'production') return true;
  if (process.env.NODE_ENV !== 'production' && !process.env.VERCEL) return true;
  return false;
}

/**
 * Uses the existing SLACK_BOT_TOKEN Vercel variable—no new variable is required.
 * Its value must be the dedicated Seasonal Dashboard app's xoxb token, not an
 * old KSC Tickets token. Browser-supplied tokens are never accepted.
 */
export function getSeasonalSlackBotToken(): string {
  return String(process.env.SLACK_BOT_TOKEN || '').trim();
}

export function requireSeasonalSlackBotToken(): string {
  const token = getSeasonalSlackBotToken();
  if (!token) {
    throw new Error(
      'SLACK_BOT_TOKEN is not configured. Set this existing variable to the Seasonal Dashboard app Bot User OAuth Token.'
    );
  }
  return token;
}

async function slackJsonRequest(method: string, token: string, body?: Record<string, unknown>) {
  const res = await fetch(`${SLACK_API_BASE}/${method}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { 'Content-Type': 'application/json; charset=utf-8' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(15_000),
  });
  const data = await res.json().catch(() => ({}));
  return { res, data };
}

export async function sendSlackDirectMessage(opts: {
  email: string;
  text: string;
  isSecurityOtp?: boolean;
}) {
  const token = requireSeasonalSlackBotToken();
  const lookup = await slackJsonRequest(
    `users.lookupByEmail?email=${encodeURIComponent(opts.email)}`,
    token
  );
  if (!lookup.res.ok || !lookup.data.ok || !lookup.data.user?.id) {
    throw new Error(
      `Slack user lookup failed for ${opts.email}: ${lookup.data.error || 'Not found'}`
    );
  }

  const open = await slackJsonRequest('conversations.open', token, {
    users: lookup.data.user.id,
  });
  if (!open.res.ok || !open.data.ok || !open.data.channel?.id) {
    throw new Error(
      `Failed to open Slack DM with ${opts.email}: ${open.data.error || 'Unknown error'}`
    );
  }

  const post = await slackJsonRequest('chat.postMessage', token, {
    channel: open.data.channel.id,
    text: opts.text,
    mrkdwn: true,
  });
  if (!post.res.ok || !post.data.ok) {
    throw new Error(
      `Failed to send Slack DM to ${opts.email}: ${post.data.error || 'Unknown error'}`
    );
  }
  return {
    ...post.data,
    channel: post.data.channel || open.data.channel.id,
    ts: post.data.ts,
  };
}

/**
 * Mark a successfully consumed OTP without deleting the surrounding Slack DM.
 * chat.update uses the existing chat:write scope; no history scope or new variable.
 */
export async function markSlackOtpMessageUsed(
  ref: SlackOtpMessageRef
): Promise<{ ok: boolean; error?: string }> {
  const channel = String(ref.slackChannel || '').trim();
  const ts = String(ref.slackMessageTs || '').trim();
  // Local demo/bypass challenges have no Slack message.
  if (!channel || !ts) return { ok: true };

  try {
    const token = requireSeasonalSlackBotToken();
    const { res, data } = await slackJsonRequest('chat.update', token, {
      channel,
      ts,
      text: buildUsedSlackOtpMessage(ref),
      mrkdwn: true,
    });
    if (res.ok && data.ok) return { ok: true };
    // If somebody already removed the DM, no usable PIN remains visible.
    if (data.error === 'message_not_found' || data.error === 'channel_not_found') {
      return { ok: true };
    }
    return {
      ok: false,
      error: `Slack could not mark the used PIN: ${data.error || `HTTP ${res.status}`}. Please contact the app developer.`,
    };
  } catch (error) {
    return {
      ok: false,
      error: `${error instanceof Error ? error.message : 'Slack update failed'} Please contact the app developer.`,
    };
  }
}

/** Delete only an unused OTP message after challenge-setup failure. */
export async function deleteSlackOtpMessage(
  ref: SlackOtpMessageRef
): Promise<{ ok: boolean; error?: string }> {
  const channel = String(ref.slackChannel || '').trim();
  const ts = String(ref.slackMessageTs || '').trim();
  // Local demo/bypass challenges have no Slack message.
  if (!channel || !ts) return { ok: true };

  try {
    const token = requireSeasonalSlackBotToken();
    const { res, data } = await slackJsonRequest('chat.delete', token, { channel, ts });
    if (res.ok && data.ok) return { ok: true };
    // Already removed is equivalent to the desired end state.
    if (data.error === 'message_not_found' || data.error === 'channel_not_found') {
      return { ok: true };
    }
    return {
      ok: false,
      error: `Slack could not remove the unused code after setup failed: ${data.error || `HTTP ${res.status}`}. Please contact the app developer.`,
    };
  } catch (error) {
    return {
      ok: false,
      error: `${error instanceof Error ? error.message : 'Slack cleanup failed'} Please contact the app developer.`,
    };
  }
}

export function isRecentSavedRecordTimestamp(
  value: unknown,
  now = Date.now(),
  maxAgeMs = 5 * 60 * 1000
): boolean {
  if (typeof value !== 'string' || !value.trim()) return false;
  const timestamp = new Date(value).getTime();
  return Number.isFinite(timestamp) &&
    timestamp <= now + 30_000 &&
    now - timestamp <= maxAgeMs;
}

export function getOpenTeamChecklistItems<
  T extends {
    season_id: string;
    store_scope?: string;
    team: string;
    completed: boolean;
  }
>(items: T[], seasonId: string, storeScope: string, team: string): T[] {
  return items.filter(
    (item) =>
      item.season_id === seasonId &&
      item.store_scope === storeScope &&
      item.team === team &&
      item.completed === false
  );
}

export function limitSlackDirectoryToAppUsers(
  members: SlackDirectoryMember[],
  appUsers: Array<{ email?: string | null; slack_user_id?: string | null }>
): SlackDirectoryMember[] {
  const emails = new Set(
    appUsers.map((user) => String(user.email || '').trim().toLowerCase()).filter(Boolean)
  );
  const slackIds = new Set(
    appUsers.map((user) => String(user.slack_user_id || '').trim()).filter(Boolean)
  );
  return members.filter(
    (member) =>
      (member.email && emails.has(member.email.trim().toLowerCase())) ||
      (member.slack_user_id && slackIds.has(member.slack_user_id.trim()))
  );
}

export async function fetchSlackWorkspaceUsers(opts?: {
  forceRefresh?: boolean;
}): Promise<SlackDirectoryMember[]> {
  const now = Date.now();
  if (!opts?.forceRefresh && cachedSlackUsers && now < slackUsersCacheExpiry) {
    return cachedSlackUsers;
  }

  const token = getSeasonalSlackBotToken();
  if (!token) return [];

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
        signal: AbortSignal.timeout(15_000),
      });
      const data = await res.json();
      if (!res.ok || !data.ok || !Array.isArray(data.members)) {
        throw new Error(`Slack directory failed: ${data.error || `HTTP ${res.status}`}`);
      }

      allMembers = allMembers.concat(data.members);
      const nextCursor = String(data.response_metadata?.next_cursor || '').trim();
      if (nextCursor && nextCursor === cursor) {
        throw new Error('Slack directory returned a repeating cursor.');
      }
      cursor = nextCursor || null;
      if (cursor && pageCount >= 50) {
        throw new Error('Slack directory exceeded 10,000 members; no partial directory was returned.');
      }
    } while (cursor);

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
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : 'Slack directory unavailable.');
  }
}
