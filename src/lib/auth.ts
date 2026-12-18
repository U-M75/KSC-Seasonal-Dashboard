import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import {
  ALL_SEASONAL_TABS,
  AuthenticatedSeasonalUser,
  canPerform,
  DEFAULT_ROLE_PERMISSIONS,
  normalizePermissions,
  isSeasonalRole,
  isSeasonalStoreScope,
  sanitizeAllowedTabs,
  canAccessTab,
  SeasonalRole,
  SeasonalStoreScope,
} from './permissions';
import { getSupabaseServerClient } from './supabase';

export const SESSION_COOKIE_NAME = 'seasonal_session';
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days
export const EMAIL_REGEX = /^[^\s@\"']+@[^\s@\"']+\.[^\s@\"']+$/;
export const MAX_OTP_ATTEMPTS = 5;
export const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes

function getSecret(): string {
  const secret = String(process.env.SESSION_SECRET || '').trim();
  if (secret) return secret;
  if (process.env.NODE_ENV !== 'production' && !process.env.VERCEL) {
    return 'local-only-seasonal-session-secret';
  }
  throw new Error('SESSION_SECRET is required in production.');
}

function getOtpSecret(): string {
  const secret = String(
    process.env.OTP_SECRET || process.env.SESSION_SECRET || ''
  ).trim();
  if (secret) return secret;
  if (process.env.NODE_ENV !== 'production' && !process.env.VERCEL) {
    return 'local-only-seasonal-otp-secret';
  }
  throw new Error('OTP_SECRET or SESSION_SECRET is required in production.');
}

/**
 * Clean local preview fallback ONLY when running local development (`next dev`)
 * with neither SUPABASE_SERVICE_ROLE_KEY nor SEASONAL_SLACK_BOT_TOKEN configured.
 * Production / Vercel builds strictly enforce Slack DM OTP + public.seasonal_app_users.
 */
export function isAuthBypassActive(): boolean {
  if (process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL)) {
    return false;
  }
  const hasSupaService = Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY?.trim());
  const hasSlackBot = Boolean(process.env.SEASONAL_SLACK_BOT_TOKEN?.trim());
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

export type OtpPurpose = 'signin' | 'elevation';

export interface OtpChallengePayload {
  challengeId: string;
  email: string;
  userId: string;
  name: string;
  avatar: string | null;
  codeHash: string;
  slackChannel?: string | null;
  slackMessageTs?: string | null;
  exp: number;
  purpose: OtpPurpose;
}

interface OtpTracker {
  userId: string;
  attempts: number;
  used: boolean;
  exp: number;
  email: string;
  codeHash: string;
  purpose: OtpPurpose;
}

// Durable Supabase storage is used whenever configured. This map is exclusively
// for local preview/bypass mode, where no external services are configured.
const otpChallengeStore = new Map<string, OtpTracker>();
const usedOtpChallengeIds = new Set<string>();

function isLocalOnlyRuntime(): boolean {
  return process.env.NODE_ENV !== 'production' && !process.env.VERCEL;
}

function getOtpPersistenceClient() {
  const client = getSupabaseServerClient();
  if (!client && !isLocalOnlyRuntime()) {
    throw new Error(
      'Persistent OTP storage is not configured. Set Supabase and run 20261218000000_seasonal_qc.sql.'
    );
  }
  return client;
}

export function pruneOtpChallenges() {
  const now = Date.now();
  otpChallengeStore.forEach((record, id) => {
    if (!record || record.exp < now || record.used) otpChallengeStore.delete(id);
  });
}

function signPayload(payloadString: string, secret = getSecret()): string {
  return crypto.createHmac('sha256', secret).update(payloadString, 'utf8').digest('base64url');
}

export function createSessionToken(user: Partial<AuthenticatedSeasonalUser>): string {
  const secret = getSecret();
  const normalizedEmail = user.email ? String(user.email).trim().toLowerCase() : null;
  const role = user.role || 'viewer';
  if (!isSeasonalRole(role)) throw new Error('Cannot create a session with an invalid role.');
  if (!isSeasonalStoreScope(user.store_scope)) {
    throw new Error('Cannot create a session with a missing or invalid website scope.');
  }
  const payload = {
    role,
    name: user.name || user.full_name || 'Seasonal Team Member',
    email: normalizedEmail,
    avatar: user.avatar || null,
    store_scope: user.store_scope,
    allowed_tabs: sanitizeAllowedTabs(user.allowed_tabs, role),
    permissions: normalizePermissions({
      role,
      permissions_json: user.permissions || user.permissions_json || {},
    }, role),
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
  };
  const payloadStr = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${payloadStr}.${signPayload(payloadStr, secret)}`;
}

export async function getLatestOtpRequestAt(
  identifier: string,
  purpose: OtpPurpose = 'signin',
  identifierField: 'email' | 'user_id' = 'email'
): Promise<number> {
  const normalized = String(identifier || '').trim().toLowerCase();
  if (!normalized) return 0;
  const supabase = getOtpPersistenceClient();
  if (!supabase) return 0;
  const { data, error } = await supabase
    .from('seasonal_otp_challenges')
    .select('created_at')
    .eq(identifierField, normalized)
    .eq('purpose', purpose)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`Could not check OTP request cooldown: ${error.message}`);
  return data?.created_at ? new Date(data.created_at).getTime() : 0;
}

export async function createOtpChallengeToken(opts: {
  email: string;
  userId: string;
  name: string;
  avatar: string | null;
  code: string;
  slackChannel?: string | null;
  slackMessageTs?: string | null;
  purpose?: OtpPurpose;
}): Promise<string> {
  pruneOtpChallenges();
  const secret = getOtpSecret();
  const normalizedEmail = String(opts.email || '').trim().toLowerCase();
  const normalizedActor = String(opts.userId || '').trim();
  const purpose: OtpPurpose = opts.purpose === 'elevation' ? 'elevation' : 'signin';
  const challengeId = crypto.randomUUID();
  const exp = Date.now() + OTP_TTL_MS;
  const codeHash = crypto
    .createHmac('sha256', secret)
    .update(`${normalizedEmail}:${purpose}:${normalizedActor}:${String(opts.code).trim()}`)
    .digest('hex');
  const payload: OtpChallengePayload = {
    challengeId,
    email: normalizedEmail,
    userId: String(opts.userId || ''),
    name: opts.name || 'Team Member',
    avatar: opts.avatar || null,
    codeHash,
    slackChannel: opts.slackChannel || null,
    slackMessageTs: opts.slackMessageTs || null,
    exp,
    purpose,
  };

  const supabase = getOtpPersistenceClient();
  if (supabase) {
    // Only the newest challenge for an email/purpose remains usable.
    const invalidated = await supabase
      .from('seasonal_otp_challenges')
      .update({ used_at: new Date().toISOString() })
      .eq('email', normalizedEmail)
      .eq('purpose', purpose)
      .is('used_at', null);
    if (invalidated.error) throw new Error(`Could not invalidate old OTP: ${invalidated.error.message}`);
    const inserted = await supabase.from('seasonal_otp_challenges').insert({
      id: challengeId,
      email: normalizedEmail,
      user_id: payload.userId,
      purpose,
      code_hash: codeHash,
      slack_channel: payload.slackChannel,
      slack_message_ts: payload.slackMessageTs,
      expires_at: new Date(exp).toISOString(),
      attempts: 0,
      used_at: null,
    });
    if (inserted.error) throw new Error(`Could not save OTP challenge: ${inserted.error.message}`);
  } else {
    otpChallengeStore.forEach((record, id) => {
      if (record.email === normalizedEmail && record.purpose === purpose) {
        otpChallengeStore.delete(id);
        usedOtpChallengeIds.add(id);
      }
    });
    otpChallengeStore.set(challengeId, {
      attempts: 0,
      used: false,
      exp,
      email: normalizedEmail,
      userId: normalizedActor,
      codeHash,
      purpose,
    });
  }

  const payloadStr = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto.createHmac('sha256', secret).update(payloadStr, 'utf8').digest('base64url');
  return `${payloadStr}.${signature}`;
}

async function loadOtpTracker(challengeId: string, email: string): Promise<OtpTracker | null> {
  const supabase = getOtpPersistenceClient();
  if (!supabase) return otpChallengeStore.get(challengeId) || null;
  const { data, error } = await supabase
    .from('seasonal_otp_challenges')
    .select('email, user_id, code_hash, purpose, attempts, used_at, expires_at')
    .eq('id', challengeId)
    .eq('email', email)
    .maybeSingle();
  if (error) throw new Error(`Could not load OTP challenge: ${error.message}`);
  if (!data) return null;
  return {
    userId: String(data.user_id || ''),
    attempts: Number(data.attempts || 0),
    used: Boolean(data.used_at),
    exp: new Date(data.expires_at).getTime(),
    email: String(data.email),
    codeHash: String(data.code_hash || ''),
    purpose: data.purpose === 'elevation' ? 'elevation' : 'signin',
  };
}

async function recordOtpFailure(challengeId: string, email: string, purpose: OtpPurpose): Promise<number | null> {
  const supabase = getOtpPersistenceClient();
  if (supabase) {
    const { data, error } = await supabase.rpc('register_seasonal_otp_failure', {
      p_challenge_id: challengeId,
      p_email: email,
      p_purpose: purpose,
    });
    if (error) throw new Error(`Could not record OTP attempt: ${error.message}`);
    return typeof data === 'number' ? data : null;
  }
  const tracker = otpChallengeStore.get(challengeId);
  if (!tracker || tracker.used || tracker.exp < Date.now() || tracker.email !== email || tracker.purpose !== purpose) {
    return null;
  }
  tracker.attempts += 1;
  return tracker.attempts;
}

export async function verifyOtpChallengeToken(
  challengeToken: string,
  email: string,
  code: string,
  expectedPurpose: OtpPurpose = 'signin',
  expectedActorId?: string
): Promise<{
  valid: boolean;
  error?: string;
  payload?: OtpChallengePayload;
}> {
  if (!challengeToken || typeof challengeToken !== 'string') {
    return { valid: false, error: 'Challenge token is missing.' };
  }
  const secret = getOtpSecret();
  const parts = challengeToken.split('.');
  if (parts.length !== 2) return { valid: false, error: 'Malformed challenge token.' };
  const expectedSig = Buffer.from(
    crypto.createHmac('sha256', secret).update(parts[0], 'utf8').digest('base64url'),
    'utf8'
  );
  const givenSig = Buffer.from(parts[1], 'utf8');
  if (expectedSig.length !== givenSig.length || !crypto.timingSafeEqual(expectedSig, givenSig)) {
    return { valid: false, error: 'Invalid challenge signature.' };
  }

  let payload: OtpChallengePayload;
  try {
    payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
  } catch {
    return { valid: false, error: 'Invalid challenge payload.' };
  }
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!payload.challengeId || !payload.exp || payload.email !== normalizedEmail) {
    return { valid: false, error: 'Email does not match challenge token.' };
  }
  if (payload.purpose !== expectedPurpose) {
    return { valid: false, error: 'This verification code was issued for a different action.' };
  }
  if (expectedActorId !== undefined && payload.userId !== String(expectedActorId).trim()) {
    return { valid: false, error: 'This verification code was issued to a different actor.' };
  }
  if (Date.now() > payload.exp) {
    return { valid: false, error: 'Verification code has expired. Please request a new code.' };
  }

  const tracker = await loadOtpTracker(payload.challengeId, normalizedEmail);
  if (!tracker) return { valid: false, error: 'Verification challenge was not found. Request a new code.' };
  if (tracker.used || usedOtpChallengeIds.has(payload.challengeId)) {
    return { valid: false, error: 'This verification code has already been used. Please request a new code.' };
  }
  if (
    tracker.exp !== payload.exp ||
    tracker.codeHash !== payload.codeHash ||
    tracker.purpose !== expectedPurpose ||
    tracker.userId !== payload.userId ||
    (expectedActorId !== undefined && tracker.userId !== String(expectedActorId).trim())
  ) {
    return { valid: false, error: 'Verification challenge is no longer valid. Request a new code.' };
  }
  if (tracker.attempts >= MAX_OTP_ATTEMPTS) {
    return { valid: false, error: 'Too many failed verification attempts. Please request a new code.' };
  }

  const expectedCodeHash = crypto
    .createHmac('sha256', secret)
    .update(`${normalizedEmail}:${expectedPurpose}:${String(payload.userId || '').trim()}:${String(code || '').trim()}`)
    .digest('hex');
  const expectedHashBuf = Buffer.from(expectedCodeHash, 'hex');
  const givenHashBuf = Buffer.from(String(payload.codeHash || ''), 'hex');
  const isCodeMatch =
    expectedHashBuf.length > 0 &&
    expectedHashBuf.length === givenHashBuf.length &&
    crypto.timingSafeEqual(expectedHashBuf, givenHashBuf);

  if (!isCodeMatch) {
    const attempts = await recordOtpFailure(payload.challengeId, normalizedEmail, expectedPurpose);
    if (attempts === null) return { valid: false, error: 'Verification challenge is no longer valid.' };
    if (attempts >= MAX_OTP_ATTEMPTS) {
      return { valid: false, error: 'Too many failed verification attempts (max 5). Please request a new code.' };
    }
    const remaining = MAX_OTP_ATTEMPTS - attempts;
    return {
      valid: false,
      error: `Invalid 6-digit verification code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`,
    };
  }

  // Do not consume here. The route first removes the Slack message, then calls
  // consumeOtpChallenge atomically. A cleanup failure therefore remains retryable.
  return { valid: true, payload };
}

export async function consumeOtpChallenge(
  payload: OtpChallengePayload,
  expectedPurpose: OtpPurpose = 'signin'
): Promise<{ ok: boolean; error?: string }> {
  if (payload.purpose !== expectedPurpose) {
    return { ok: false, error: 'Verification code purpose does not match this action.' };
  }
  const supabase = getOtpPersistenceClient();
  if (supabase) {
    const { data, error } = await supabase.rpc('consume_seasonal_otp_challenge', {
      p_challenge_id: payload.challengeId,
      p_email: payload.email,
      p_code_hash: payload.codeHash,
      p_purpose: expectedPurpose,
      p_user_id: payload.userId,
    });
    if (error) throw new Error(`Could not consume OTP challenge: ${error.message}`);
    if (!data) {
      return { ok: false, error: 'This code was already used, expired, or invalidated. Request a new code.' };
    }
    return { ok: true };
  }

  const tracker = otpChallengeStore.get(payload.challengeId);
  if (
    !tracker ||
    tracker.used ||
    usedOtpChallengeIds.has(payload.challengeId) ||
    tracker.exp < Date.now() ||
    tracker.exp !== payload.exp ||
    tracker.email !== payload.email ||
    tracker.codeHash !== payload.codeHash ||
    tracker.purpose !== expectedPurpose ||
    tracker.userId !== payload.userId ||
    tracker.attempts >= MAX_OTP_ATTEMPTS
  ) {
    return { ok: false, error: 'This code was already used, expired, or invalidated. Request a new code.' };
  }
  tracker.used = true;
  usedOtpChallengeIds.add(payload.challengeId);
  otpChallengeStore.delete(payload.challengeId);
  return { ok: true };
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
    secure: process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL),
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
    .eq('email', normalizedEmail)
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

  if (!isSeasonalRole(dbUser.role) || !isSeasonalStoreScope(dbUser.store_scope)) {
    return {
      authenticated: false,
      bypassMode: false,
      role: null,
      user: null,
      error: 'Access restricted. Your account role or website scope is invalid; contact an administrator.',
    };
  }

  const role: SeasonalRole = dbUser.role;
  const allowed_tabs = sanitizeAllowedTabs(dbUser.allowed_tabs, role);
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
      store_scope: dbUser.store_scope,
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

  return resolveSessionTokenAgainstDb(cookieToken || bearerToken);
}

export async function verifySessionFromCookies(): Promise<SessionVerificationResult> {
  const cookieStore = await cookies();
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
    canPerform(session.user, 'manage_user_access') &&
    canAccessTab(session.user, 'user_access');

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
