import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import {
  ALL_SEASONAL_TABS,
  AuthenticatedSeasonalUser,
  canPerform,
  DEFAULT_ROLE_PERMISSIONS,
  DEFAULT_ROLE_TABS,
  normalizePermissions,
  SeasonalRole,
  SeasonalStoreScope,
} from './permissions';
import { getSupabaseServerClient } from './supabase';

export const SESSION_COOKIE_NAME = 'seasonal_session';
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days
export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const MAX_OTP_ATTEMPTS = 5;
export const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes

function getSecret(): string {
  return process.env.SESSION_SECRET || process.env.DASHBOARD_PASSWORD || 'KscSeasonalOps@2026#';
}

function getOtpSecret(): string {
  return (
    process.env.OTP_SECRET ||
    process.env.SLACK_BOT_TOKEN ||
    process.env.SESSION_SECRET ||
    'ksc_seasonal_otp_secret_2026'
  );
}

/**
 * Clean local preview fallback ONLY when running local development (`next dev`)
 * with neither SUPABASE_SERVICE_ROLE_KEY nor SLACK_BOT_TOKEN configured.
 * Production / Vercel builds strictly enforce Slack DM OTP + public.seasonal_app_users.
 */
export function isAuthBypassActive(): boolean {
  if (process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL)) {
    return false;
  }
  const hasSupaService = Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY?.trim());
  const hasSlackBot = Boolean(process.env.SLACK_BOT_TOKEN?.trim());
  return !hasSupaService && !hasSlackBot;
}

export function getDemoBypassUser(): AuthenticatedSeasonalUser {
  return {
    id: 'local-demo-preview',
    email: null,
    name: 'Local Demo Preview',
    full_name: 'Local Demo Preview',
    avatar: null,
    role: 'admin',
    store_scope: 'ALL',
    allowed_tabs: [...ALL_SEASONAL_TABS],
    permissions: { ...DEFAULT_ROLE_PERMISSIONS.admin },
    permissions_json: { ...DEFAULT_ROLE_PERMISSIONS.admin },
    is_active: true,
    bypassMode: true,
  };
}

export function timingSafeCompare(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

interface OtpTracker {
  attempts: number;
  used: boolean;
  exp: number;
  email: string;
}

const otpChallengeStore = new Map<string, OtpTracker>();
const usedOtpChallengeIds = new Set<string>();

export function pruneOtpChallenges() {
  const now = Date.now();
  otpChallengeStore.forEach((record, id) => {
    if (!record || record.exp < now || record.used) {
      otpChallengeStore.delete(id);
    }
  });
}

function signPayload(payloadString: string, secret = getSecret()): string {
  return crypto.createHmac('sha256', secret).update(payloadString, 'utf8').digest('base64url');
}

export function createSessionToken(user: Partial<AuthenticatedSeasonalUser>): string {
  const secret = getSecret();
  const normalizedEmail = user.email ? String(user.email).trim().toLowerCase() : null;
  const role: SeasonalRole = user.role || 'viewer';

  const payload = {
    role,
    name: user.name || user.full_name || 'KSC Seasonal Team Member',
    email: normalizedEmail,
    avatar: user.avatar || null,
    store_scope: user.store_scope || 'ALL',
    allowed_tabs: user.allowed_tabs || DEFAULT_ROLE_TABS[role] || DEFAULT_ROLE_TABS.viewer,
    permissions: user.permissions || user.permissions_json || DEFAULT_ROLE_PERMISSIONS[role],
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
  };

  const payloadStr = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = signPayload(payloadStr, secret);
  return `${payloadStr}.${signature}`;
}

export function createOtpChallengeToken(opts: {
  email: string;
  userId: string;
  name: string;
  avatar: string | null;
  code: string;
}): string {
  pruneOtpChallenges();
  const secret = getOtpSecret();
  const normalizedEmail = String(opts.email || '').trim().toLowerCase();
  const challengeId = crypto.randomUUID();
  const exp = Date.now() + OTP_TTL_MS;

  otpChallengeStore.forEach((record, id) => {
    if (record.email === normalizedEmail) {
      otpChallengeStore.delete(id);
    }
  });

  const codeHash = crypto
    .createHmac('sha256', secret)
    .update(`${normalizedEmail}:${String(opts.code).trim()}`)
    .digest('hex');

  const payload = {
    challengeId,
    email: normalizedEmail,
    userId: String(opts.userId || ''),
    name: opts.name || 'Team Member',
    avatar: opts.avatar || null,
    codeHash,
    exp,
  };

  otpChallengeStore.set(challengeId, {
    attempts: 0,
    used: false,
    exp,
    email: normalizedEmail,
  });

  const payloadStr = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto
    .createHmac('sha256', secret)
    .update(payloadStr, 'utf8')
    .digest('base64url');
  return `${payloadStr}.${signature}`;
}

export function verifyOtpChallengeToken(
  challengeToken: string,
  email: string,
  code: string
): {
  valid: boolean;
  error?: string;
  payload?: {
    challengeId: string;
    email: string;
    userId: string;
    name: string;
    avatar: string | null;
    codeHash: string;
    exp: number;
  };
} {
  if (!challengeToken || typeof challengeToken !== 'string') {
    return { valid: false, error: 'Challenge token is missing.' };
  }

  const secret = getOtpSecret();
  const parts = challengeToken.split('.');
  if (parts.length !== 2) {
    return { valid: false, error: 'Malformed challenge token.' };
  }

  const expectedSig = Buffer.from(
    crypto.createHmac('sha256', secret).update(parts[0], 'utf8').digest('base64url'),
    'utf8'
  );
  const givenSig = Buffer.from(parts[1], 'utf8');

  if (expectedSig.length !== givenSig.length || !crypto.timingSafeEqual(expectedSig, givenSig)) {
    return { valid: false, error: 'Invalid challenge signature.' };
  }

  let payload;
  try {
    payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
  } catch {
    return { valid: false, error: 'Invalid challenge payload.' };
  }

  if (!payload.exp || Date.now() > payload.exp) {
    if (payload.challengeId) otpChallengeStore.delete(payload.challengeId);
    return { valid: false, error: 'Verification code has expired. Please request a new code.' };
  }

  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (payload.email !== normalizedEmail) {
    return { valid: false, error: 'Email does not match challenge token.' };
  }

  const challengeId = payload.challengeId as string;
  const tracker = challengeId ? otpChallengeStore.get(challengeId) : null;

  if (challengeId && ((tracker && tracker.used) || usedOtpChallengeIds.has(challengeId))) {
    return {
      valid: false,
      error: 'This verification code has already been used. Please request a new code.',
    };
  }

  if (tracker && tracker.attempts >= MAX_OTP_ATTEMPTS) {
    otpChallengeStore.delete(challengeId);
    return {
      valid: false,
      error:
        'Too many failed verification attempts (max 5). This code has been invalidated. Please request a new code.',
    };
  }

  const normalizedCode = String(code || '').trim();
  const expectedCodeHash = crypto
    .createHmac('sha256', secret)
    .update(`${normalizedEmail}:${normalizedCode}`)
    .digest('hex');

  const expectedHashBuf = Buffer.from(expectedCodeHash, 'hex');
  const givenHashBuf = Buffer.from(String(payload.codeHash || ''), 'hex');

  const isCodeMatch =
    expectedHashBuf.length > 0 &&
    expectedHashBuf.length === givenHashBuf.length &&
    crypto.timingSafeEqual(expectedHashBuf, givenHashBuf);

  if (!isCodeMatch) {
    if (tracker) {
      tracker.attempts += 1;
      const remaining = MAX_OTP_ATTEMPTS - tracker.attempts;
      if (tracker.attempts >= MAX_OTP_ATTEMPTS) {
        otpChallengeStore.delete(challengeId);
        return {
          valid: false,
          error:
            'Too many failed verification attempts (max 5). This code has been invalidated. Please request a new code.',
        };
      }
      return {
        valid: false,
        error: `Invalid 6-digit verification code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`,
      };
    }
    return { valid: false, error: 'Invalid 6-digit verification code.' };
  }

  if (challengeId) {
    if (tracker) tracker.used = true;
    usedOtpChallengeIds.add(challengeId);
    otpChallengeStore.delete(challengeId);
  }

  return { valid: true, payload };
}

export function verifySessionToken(token?: string | null): {
  email?: string;
  name?: string;
  avatar?: string | null;
  role?: SeasonalRole;
  exp?: number;
} | null {
  if (!token || typeof token !== 'string') return null;
  const secret = getSecret();
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const expectedSig = Buffer.from(signPayload(parts[0], secret), 'utf8');
  const givenSig = Buffer.from(parts[1], 'utf8');

  if (expectedSig.length !== givenSig.length || !crypto.timingSafeEqual(expectedSig, givenSig)) {
    return null;
  }

  try {
    const payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function setSessionCookieOnResponse(res: NextResponse, token: string) {
  const isProd = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
  res.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProd,
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
  });
}

export function clearSessionCookieOnResponse(res: NextResponse) {
  res.cookies.set(SESSION_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
}

export interface SessionVerificationResult {
  authenticated: boolean;
  bypassMode: boolean;
  role: SeasonalRole | null;
  user: AuthenticatedSeasonalUser | null;
  error?: string;
}

async function resolveSessionTokenAgainstDb(token?: string | null): Promise<SessionVerificationResult> {
  if (!token) {
    if (isAuthBypassActive()) {
      const demoUser = getDemoBypassUser();
      return {
        authenticated: true,
        bypassMode: true,
        role: demoUser.role,
        user: demoUser,
      };
    }
    return {
      authenticated: false,
      bypassMode: false,
      role: null,
      user: null,
      error: 'No active session or credentials provided.',
    };
  }

  const verified = verifySessionToken(token);
  if (!verified || !verified.email) {
    return {
      authenticated: false,
      bypassMode: false,
      role: null,
      user: null,
      error: 'Session token is invalid or has expired.',
    };
  }

  const normalizedEmail = String(verified.email).trim().toLowerCase();
  const supabase = getSupabaseServerClient();
  if (!supabase) {
    if (isAuthBypassActive()) {
      const demoUser = getDemoBypassUser();
      return { authenticated: true, bypassMode: true, role: demoUser.role, user: demoUser };
    }
    return {
      authenticated: false,
      bypassMode: false,
      role: null,
      user: null,
      error: 'Supabase authentication client unavailable.',
    };
  }

  const { data: dbUser, error } = await supabase
    .from('seasonal_app_users')
    .select('*')
    .ilike('email', normalizedEmail)
    .maybeSingle();

  if (error || !dbUser || dbUser.is_active !== true) {
    return {
      authenticated: false,
      bypassMode: false,
      role: null,
      user: null,
      error: 'Access restricted. Your email is not authorized for Seasonal Operations Hub.',
    };
  }

  const role: SeasonalRole = (dbUser.role || 'viewer') as SeasonalRole;
  const allowed_tabs = Array.isArray(dbUser.allowed_tabs)
    ? dbUser.allowed_tabs
    : DEFAULT_ROLE_TABS[role] || DEFAULT_ROLE_TABS.viewer;
  const permissions = normalizePermissions(dbUser, role);

  return {
    authenticated: true,
    bypassMode: false,
    role,
    user: {
      id: dbUser.id,
      email: String(dbUser.email || normalizedEmail).trim().toLowerCase(),
      name: dbUser.full_name || verified.name || 'KSC Seasonal Member',
      full_name: dbUser.full_name || verified.name || 'KSC Seasonal Member',
      role,
      store_scope: (dbUser.store_scope || 'ALL') as SeasonalStoreScope,
      allowed_tabs,
      permissions,
      permissions_json: permissions,
      avatar: dbUser.avatar_url || verified.avatar || null,
      is_active: true,
      bypassMode: false,
    },
  };
}

export async function verifySession(req: NextRequest): Promise<SessionVerificationResult> {
  const cookieToken = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const authHeader = req.headers.get('authorization') || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

  if (
    bearerToken &&
    process.env.SESSION_SECRET &&
    timingSafeCompare(bearerToken, process.env.SESSION_SECRET)
  ) {
    const apiAdmin = getDemoBypassUser();
    return {
      authenticated: true,
      bypassMode: false,
      role: 'admin',
      user: { ...apiAdmin, name: 'API Client', bypassMode: false },
    };
  }

  return resolveSessionTokenAgainstDb(cookieToken || bearerToken);
}

export async function verifySessionFromCookies(): Promise<SessionVerificationResult> {
  const cookieStore = cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value || null;
  return resolveSessionTokenAgainstDb(token);
}

export async function verifyAdmin(req: NextRequest): Promise<{
  authorized: boolean;
  status: number;
  error?: string;
  session: SessionVerificationResult;
}> {
  const session = await verifySession(req);
  if (!session.authenticated || !session.user) {
    return {
      authorized: false,
      status: 401,
      error: session.error || 'Unauthorized. Slack OTP sign-in required.',
      session,
    };
  }

  const hasAdmin =
    session.user.is_active !== false &&
    (session.role === 'admin' || canPerform(session.user, 'manage_user_access'));

  if (!hasAdmin) {
    return {
      authorized: false,
      status: 403,
      error: 'Forbidden. Super User (manage_user_access) privileges required.',
      session,
    };
  }

  return {
    authorized: true,
    status: 200,
    session,
  };
}
