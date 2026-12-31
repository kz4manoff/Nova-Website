/**
 * Server-only NOVA MUSIC Invite & Referral System service.
 *
 * Pure Web Crypto + Fetch (zero Node-only imports) — runs identically on
 * Cloudflare Pages Functions and Express server.ts.
 *
 * Firestore schema (strictly alternating collection/document segments):
 *   - referral_codes/{code}                            (server-only permanent code -> ownerUid index)
 *   - referrals/{inviteeUid}                           (server-only atomic uniqueness ledger per new user)
 *   - users/{uid}/private/referral                     (owner read-only; server write-only summary)
 *   - users/{inviterUid}/private/referrals/items/{inviteeUid} (owner read-only; server write-only list)
 *   - users/{inviterUid}/private/payments/items/referral_reward_{inviteeUid} (reuses existing 6-seg ledger)
 *
 * Security & business guarantees:
 *   - Every invite link always uses the real production website domain
 *     (https://nova-website-1tg.pages.dev/register?ref=REFERRAL_CODE).
 *   - Zero mock data, zero link-click counting, zero client writes.
 *   - Rewards strictly 24 hours of Studio PRO per verified new eligible account.
 *   - Atomic Firestore REST transactions prevent race conditions, duplicate codes,
 *     self-referrals, and duplicate rewards.
 *   - Never overwrites or cancels an active PayPal subscription or permanent PRO grant.
 *   - Leaves the Gift Code system completely untouched.
 */
import { inspectFirebaseConfig, type ServiceAccountCreds } from "../broadcast/fcmClient";
import type { VerifiedFirebaseUser } from "../firebase/authVerify";
import {
  FirestoreHttpError,
  firestoreBeginTransaction,
  firestoreCommit,
  firestoreGetDoc,
  firestoreGetDocInTx,
  firestoreListCollection,
  firestoreRollbackTransaction,
  type FirestoreCommitWrite,
} from "../firebase/firestoreRest";
import { resolveProEnvVar, type ProEnv } from "../pro/env";
import {
  buildEmptySubscription,
  evaluateEffectiveMembership,
  getUserPaymentDocPath,
  sanitizeId,
  type AndroidEntitlementDoc,
  type SubscriptionRecordDoc,
  type UserDirectoryRecord,
} from "../pro/membershipService";

export const PRODUCTION_INVITE_ORIGIN = "https://nova-website-1tg.pages.dev";
export const REFERRAL_REWARD_HOURS = 24;
export const REFERRAL_REWARD_MS = REFERRAL_REWARD_HOURS * 60 * 60 * 1000;
export const REFERRAL_PRODUCT_ID = "studio_pro_referral_24h";
/** Accounts older than 24h cannot be attributed as new referrals. */
export const NEW_ACCOUNT_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // Excludes 0/O/1/I
const CODE_RANDOM_LENGTH = 8;
const CODE_REGEX = /^NOVA-[A-HJ-NP-Z2-9]{6,12}$/;
const MAX_TX_ATTEMPTS = 5;

const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const IDENTITY_TOOLKIT_SCOPE = "https://www.googleapis.com/auth/identitytoolkit";

let cachedAuthLookupToken: {
  cacheKey: string;
  token: string;
  expiresAtMs: number;
} | null = null;

export interface ReferralCodeIndexDoc {
  code: string;
  ownerUid: string;
  createdAtEpochMs: number;
}

export interface UserReferralDoc {
  uid: string;
  referralCode: string;
  inviteLink: string;
  referredByUid: string | null;
  referredByCode: string | null;
  attributedAtEpochMs: number | null;
  totalReferrals: number;
  totalRewardsGranted: number;
  totalRewardHoursEarned: number;
  bankedBonusHours: number;
  lastRewardAtEpochMs: number | null;
  createdAtEpochMs: number;
  updatedAtEpochMs: number;
}

export interface ReferralLedgerDoc {
  inviteeUid: string;
  inviteeEmail: string;
  inviteeDisplayName: string;
  inviterUid: string;
  referralCode: string;
  status: "rewarded" | "ineligible_existing_account";
  rewardHours: number;
  rewardGranted: boolean;
  inviterSubscriptionPreserved: boolean;
  pendingRewardCredit: boolean;
  rewardExpiresAtEpochMs: number | null;
  accountCreatedAtEpochMs: number;
  attributedAtEpochMs: number;
  rewardedAtEpochMs: number | null;
  channel: "web" | "android" | "api";
  provider: string | null;
}

export interface InviterReferralHistoryItem {
  id: string;
  inviteeUid: string;
  inviteeDisplayName: string;
  inviteeEmailMasked: string;
  referralCode: string;
  status: "rewarded";
  rewardHours: number;
  rewardGranted: boolean;
  pendingRewardCredit: boolean;
  attributedAtEpochMs: number;
  rewardedAtEpochMs: number;
}

export class ReferralError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = "ReferralError";
    this.status = status;
    this.code = code;
  }
}

export function resolveProductionInviteOrigin(env: ProEnv | undefined): string {
  const configured =
    resolveProEnvVar(env, "APP_ORIGIN") || resolveProEnvVar(env, "APP_URL");
  if (configured) {
    try {
      const parsed = new URL(configured.trim());
      const host = parsed.hostname.toLowerCase();
      const isLocalOrPreview =
        host === "localhost" ||
        host === "127.0.0.1" ||
        host === "0.0.0.0" ||
        host.endsWith(".run.app") ||
        host.endsWith(".local");
      if (parsed.protocol === "https:" && !isLocalOrPreview) {
        return `${parsed.protocol}//${parsed.host}`;
      }
    } catch {
      // Fall through to canonical production origin
    }
  }
  return PRODUCTION_INVITE_ORIGIN;
}

export function buildInviteLink(
  referralCode: string,
  env?: ProEnv
): string {
  const origin = resolveProductionInviteOrigin(env);
  return `${origin}/register?ref=${encodeURIComponent(referralCode)}`;
}

export function getUserReferralDocPath(uid: string): string {
  return `users/${uid}/private/referral`;
}

export function getInviterReferralItemsCollectionPath(inviterUid: string): string {
  return `users/${inviterUid}/private/referrals/items`;
}

export function getInviterReferralItemDocPath(
  inviterUid: string,
  inviteeUid: string
): string {
  return `${getInviterReferralItemsCollectionPath(inviterUid)}/${sanitizeId(inviteeUid)}`;
}

/**
 * Normalizes a referral code consistently across Web, Android, and API calls:
 * removes invisible Unicode characters, normalizes dashes, trims, uppercases,
 * and inserts the canonical `NOVA-` separator if omitted.
 */
export function normalizeReferralCode(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const cleaned = raw
    .replace(/[\u200B-\u200D\uFEFF\u00A0]/g, "")
    .replace(/[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/g, "-")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "");

  if (!cleaned) return "";
  if (cleaned.startsWith("NOVA") && !cleaned.startsWith("NOVA-") && cleaned.length > 4) {
    return `NOVA-${cleaned.slice(4)}`;
  }
  return cleaned;
}

export function isValidReferralCodeFormat(code: string): boolean {
  return CODE_REGEX.test(code);
}

export function generateSecureReferralCode(): string {
  const randomBytes = new Uint8Array(CODE_RANDOM_LENGTH);
  crypto.getRandomValues(randomBytes);
  let suffix = "";
  for (let i = 0; i < CODE_RANDOM_LENGTH; i++) {
    suffix += CODE_ALPHABET[randomBytes[i] % CODE_ALPHABET.length];
  }
  return `NOVA-${suffix}`;
}

export function maskEmailForInviter(email: string): string {
  const trimmed = (email || "").trim().toLowerCase();
  const atIdx = trimmed.indexOf("@");
  if (atIdx <= 0) return "hidden";
  const local = trimmed.slice(0, atIdx);
  const domain = trimmed.slice(atIdx + 1);
  if (!domain) return "hidden";
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}***@${domain}`;
}

function getSafeInviterLabel(displayName: string | null | undefined): string {
  const cleaned = (displayName || "").trim();
  if (!cleaned) return "A NOVA MUSIC listener";
  const firstWord = cleaned.split(/\s+/)[0] || cleaned;
  return firstWord.slice(0, 32);
}

function isProtectedPaidOrPermanentSubscription(
  sub: SubscriptionRecordDoc | null,
  entitlement: AndroidEntitlementDoc | null,
  nowMs: number
): boolean {
  if (!sub) return false;
  if (sub.permanent && sub.isPro && sub.subscriptionStatus !== "revoked") {
    return true;
  }
  if (sub.provider === "paypal" && sub.paypalSubscriptionId && !sub.permanent) {
    const { isPro } = evaluateEffectiveMembership(sub, entitlement, nowMs);
    return (
      isPro &&
      (sub.subscriptionStatus === "active" || sub.subscriptionStatus === "cancelled")
    );
  }
  return false;
}

function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const cleaned = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/\s+/g, "");
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

async function getIdentityToolkitAccessToken(
  creds: ServiceAccountCreds
): Promise<string> {
  const nowMs = Date.now();
  const cacheKey = `${creds.projectId}:${creds.clientEmail}`;
  if (
    cachedAuthLookupToken &&
    cachedAuthLookupToken.cacheKey === cacheKey &&
    nowMs < cachedAuthLookupToken.expiresAtMs - 60_000
  ) {
    return cachedAuthLookupToken.token;
  }

  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(creds.privateKeyPem),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const nowSec = Math.floor(nowMs / 1000);
  const header = base64UrlEncodeBytes(
    new TextEncoder().encode(JSON.stringify({ alg: "RS256", typ: "JWT" }))
  );
  const claim = base64UrlEncodeBytes(
    new TextEncoder().encode(
      JSON.stringify({
        iss: creds.clientEmail,
        scope: IDENTITY_TOOLKIT_SCOPE,
        aud: GOOGLE_TOKEN_URL,
        iat: nowSec,
        exp: nowSec + 3600,
      })
    )
  );
  const unsigned = `${header}.${claim}`;
  const sig = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(unsigned)
  );
  const assertion = `${unsigned}.${base64UrlEncodeBytes(new Uint8Array(sig))}`;

  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  if (!res.ok) {
    throw new Error(`Identity Toolkit OAuth2 token failed (HTTP ${res.status})`);
  }
  const json = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!json.access_token) {
    throw new Error("Missing access_token for Identity Toolkit lookup");
  }
  cachedAuthLookupToken = {
    cacheKey,
    token: json.access_token,
    expiresAtMs: nowMs + (json.expires_in ?? 3600) * 1000,
  };
  return json.access_token;
}

/**
 * Fetches the authoritative Firebase Auth account creation timestamp (`createdAt`)
 * via Identity Toolkit Admin REST API so we never trust client-supplied flags.
 * Returns `null` if unavailable so caller can safely fall back to Firestore profile timestamps.
 */
export async function lookupFirebaseUserCreatedAtMs(
  env: ProEnv | undefined,
  uid: string
): Promise<number | null> {
  const cfg = inspectFirebaseConfig(env);
  if (!cfg.configured || !cfg.credentials) return null;

  try {
    const token = await getIdentityToolkitAccessToken(cfg.credentials);
    const url = `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(
      cfg.credentials.projectId
    )}/accounts:lookup`;
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ localId: [uid] }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      users?: Array<{ createdAt?: string; lastLoginAt?: string }>;
    };
    const createdAtRaw = data.users?.[0]?.createdAt;
    const ms = createdAtRaw ? Number(createdAtRaw) : NaN;
    return Number.isFinite(ms) && ms > 0 ? ms : null;
  } catch {
    return null;
  }
}

/**
 * Ensures the authenticated user has a permanent unique referral code
 * stored atomically in both `referral_codes/{code}` and `users/{uid}/private/referral`.
 */
export async function ensureUserReferralCode(
  env: ProEnv | undefined,
  uid: string
): Promise<UserReferralDoc> {
  const userRefPath = getUserReferralDocPath(uid);
  const existing = await firestoreGetDoc<UserReferralDoc>(env, userRefPath);
  if (existing?.referralCode) {
    const canonicalLink = buildInviteLink(existing.referralCode, env);
    return {
      uid,
      referralCode: existing.referralCode,
      inviteLink: canonicalLink,
      referredByUid: existing.referredByUid ?? null,
      referredByCode: existing.referredByCode ?? null,
      attributedAtEpochMs: existing.attributedAtEpochMs ?? null,
      totalReferrals: Number(existing.totalReferrals || 0),
      totalRewardsGranted: Number(existing.totalRewardsGranted || 0),
      totalRewardHoursEarned: Number(existing.totalRewardHoursEarned || 0),
      bankedBonusHours: Number(existing.bankedBonusHours || 0),
      lastRewardAtEpochMs: existing.lastRewardAtEpochMs ?? null,
      createdAtEpochMs: existing.createdAtEpochMs ?? Date.now(),
      updatedAtEpochMs: existing.updatedAtEpochMs ?? Date.now(),
    };
  }

  for (let attempt = 0; attempt < MAX_TX_ATTEMPTS; attempt++) {
    const candidateCode = generateSecureReferralCode();
    const codeDocPath = `referral_codes/${candidateCode}`;
    const { ctx, transaction } = await firestoreBeginTransaction(env);
    let committed = false;

    try {
      const [existingUserRef, existingCode] = await Promise.all([
        firestoreGetDocInTx<UserReferralDoc>(ctx, transaction, userRefPath),
        firestoreGetDocInTx<ReferralCodeIndexDoc>(ctx, transaction, codeDocPath),
      ]);

      if (existingUserRef?.data?.referralCode) {
        await firestoreRollbackTransaction(ctx, transaction);
        const rec = existingUserRef.data;
        return {
          ...rec,
          uid,
          inviteLink: buildInviteLink(rec.referralCode, env),
          referredByUid: rec.referredByUid ?? null,
          referredByCode: rec.referredByCode ?? null,
          attributedAtEpochMs: rec.attributedAtEpochMs ?? null,
          totalReferrals: Number(rec.totalReferrals || 0),
          totalRewardsGranted: Number(rec.totalRewardsGranted || 0),
          totalRewardHoursEarned: Number(rec.totalRewardHoursEarned || 0),
          bankedBonusHours: Number(rec.bankedBonusHours || 0),
          lastRewardAtEpochMs: rec.lastRewardAtEpochMs ?? null,
        };
      }

      if (existingCode) {
        // Extremely unlikely collision — retry with a fresh secure code
        await firestoreRollbackTransaction(ctx, transaction);
        continue;
      }

      const now = Date.now();
      const inviteLink = buildInviteLink(candidateCode, env);
      const prev = existingUserRef?.data;
      const userReferralDoc: UserReferralDoc = {
        uid,
        referralCode: candidateCode,
        inviteLink,
        referredByUid: prev?.referredByUid ?? null,
        referredByCode: prev?.referredByCode ?? null,
        attributedAtEpochMs: prev?.attributedAtEpochMs ?? null,
        totalReferrals: Number(prev?.totalReferrals || 0),
        totalRewardsGranted: Number(prev?.totalRewardsGranted || 0),
        totalRewardHoursEarned: Number(prev?.totalRewardHoursEarned || 0),
        bankedBonusHours: Number(prev?.bankedBonusHours || 0),
        lastRewardAtEpochMs: prev?.lastRewardAtEpochMs ?? null,
        createdAtEpochMs: prev?.createdAtEpochMs ?? now,
        updatedAtEpochMs: now,
      };

      const indexDoc: ReferralCodeIndexDoc = {
        code: candidateCode,
        ownerUid: uid,
        createdAtEpochMs: now,
      };

      const writes: FirestoreCommitWrite[] = [
        {
          type: "update",
          docPath: codeDocPath,
          data: indexDoc as unknown as Record<string, unknown>,
          currentDocument: { exists: false },
        },
        {
          type: "update",
          docPath: userRefPath,
          data: userReferralDoc as unknown as Record<string, unknown>,
          currentDocument: existingUserRef?.updateTime
            ? { updateTime: existingUserRef.updateTime }
            : { exists: false },
        },
      ];

      await firestoreCommit(ctx, writes, transaction);
      committed = true;
      return userReferralDoc;
    } catch (err) {
      if (!committed) {
        await firestoreRollbackTransaction(ctx, transaction);
      }
      if (
        err instanceof FirestoreHttpError &&
        (err.grpcStatus === "ABORTED" ||
          err.grpcStatus === "FAILED_PRECONDITION" ||
          err.status === 409)
      ) {
        if (attempt < MAX_TX_ATTEMPTS - 1) continue;
      }
      throw err;
    }
  }

  throw new ReferralError(
    "Could not allocate a unique referral code right now. Please try again.",
    503,
    "CODE_ALLOCATION_RETRY"
  );
}

/**
 * Public, read-only referral code validation for the `/register?ref=...` landing page.
 * Strictly NEVER writes to Firestore and NEVER counts clicks as referrals.
 */
export async function validateReferralCodePublic(
  env: ProEnv | undefined,
  rawCode: unknown
): Promise<{
  valid: true;
  code: string;
  rewardHours: number;
  inviterDisplayName: string;
}> {
  const normalized = normalizeReferralCode(rawCode);
  if (!normalized || !isValidReferralCodeFormat(normalized)) {
    throw new ReferralError(
      "This referral code format is invalid.",
      400,
      "INVALID_REFERRAL_CODE"
    );
  }

  const indexDoc = await firestoreGetDoc<ReferralCodeIndexDoc>(
    env,
    `referral_codes/${normalized}`
  );
  if (!indexDoc?.ownerUid) {
    throw new ReferralError(
      "This invite code was not found or is no longer valid.",
      404,
      "REFERRAL_CODE_NOT_FOUND"
    );
  }

  const [profileDoc, dirDoc] = await Promise.all([
    firestoreGetDoc<{ displayName?: string }>(
      env,
      `users/${indexDoc.ownerUid}/private/profile`
    ).catch(() => null),
    firestoreGetDoc<{ displayName?: string }>(
      env,
      `nova_users/${indexDoc.ownerUid}`
    ).catch(() => null),
  ]);

  return {
    valid: true,
    code: normalized,
    rewardHours: REFERRAL_REWARD_HOURS,
    inviterDisplayName: getSafeInviterLabel(
      profileDoc?.displayName || dirDoc?.displayName
    ),
  };
}

/**
 * Returns the authenticated user's complete Invite & Referral dashboard state
 * from real Firestore records (zero mock data).
 */
export async function getMyReferralSummary(
  env: ProEnv | undefined,
  uid: string
): Promise<{
  uid: string;
  referralCode: string;
  inviteLink: string;
  rewardHoursPerReferral: number;
  stats: {
    totalReferrals: number;
    totalRewardsGranted: number;
    totalRewardHoursEarned: number;
    bankedBonusHours: number;
    lastRewardAtEpochMs: number | null;
  };
  referredBy: {
    attributed: boolean;
    referralCode: string | null;
    attributedAtEpochMs: number | null;
  };
  recentReferrals: InviterReferralHistoryItem[];
  membership: {
    isPro: boolean;
    provider: SubscriptionRecordDoc["provider"];
    subscriptionStatus: SubscriptionRecordDoc["subscriptionStatus"];
    expiresAtEpochMs: number | null;
    permanent: boolean;
  };
}> {
  const userRef = await ensureUserReferralCode(env, uid);

  const [rawItems, rawSub, rawEnt] = await Promise.all([
    firestoreListCollection<InviterReferralHistoryItem>(
      env,
      getInviterReferralItemsCollectionPath(uid),
      { pageSize: 50 }
    ).catch(() => []),
    firestoreGetDoc<SubscriptionRecordDoc>(env, `users/${uid}/private/subscription`).catch(
      () => null
    ),
    firestoreGetDoc<AndroidEntitlementDoc>(env, `users/${uid}/private/entitlement`).catch(
      () => null
    ),
  ]);

  const baseSub = rawSub
    ? { ...buildEmptySubscription(uid), ...rawSub, uid }
    : buildEmptySubscription(uid);
  const evalState = evaluateEffectiveMembership(baseSub, rawEnt);

  const recentReferrals = rawItems
    .map((item) => {
      const { _id, ...rest } = item as InviterReferralHistoryItem & { _id?: string };
      return { ...rest, id: rest.id || _id || "" };
    })
    .sort((a, b) => (b.rewardedAtEpochMs || 0) - (a.rewardedAtEpochMs || 0))
    .slice(0, 25);

  return {
    uid,
    referralCode: userRef.referralCode,
    inviteLink: buildInviteLink(userRef.referralCode, env),
    rewardHoursPerReferral: REFERRAL_REWARD_HOURS,
    stats: {
      totalReferrals: userRef.totalReferrals,
      totalRewardsGranted: userRef.totalRewardsGranted,
      totalRewardHoursEarned: userRef.totalRewardHoursEarned,
      bankedBonusHours: userRef.bankedBonusHours,
      lastRewardAtEpochMs: userRef.lastRewardAtEpochMs,
    },
    referredBy: {
      attributed: Boolean(userRef.referredByCode),
      referralCode: userRef.referredByCode,
      attributedAtEpochMs: userRef.attributedAtEpochMs,
    },
    recentReferrals,
    membership: {
      isPro: evalState.isPro,
      provider: baseSub.provider,
      subscriptionStatus: evalState.effectiveStatus,
      expiresAtEpochMs: baseSub.expiresAtEpochMs ?? rawEnt?.expiresAtEpochMs ?? null,
      permanent: Boolean(baseSub.permanent),
    },
  };
}

/**
 * Atomically attributes a newly created Firebase account to an inviter's referral code
 * and rewards the inviter with 24 hours of Studio PRO (or safely banks 24h credit if the
 * inviter already has an active PayPal or permanent PRO subscription).
 *
 * Guarantees:
 *   - Strict server-side Firebase ID token identity (invitee is always `user.uid`).
 *   - Rejects invalid code format, unknown codes, self-referrals, duplicate attributions,
 *     and existing accounts older than 24 hours.
 *   - Uses a Firestore REST read-write transaction with `currentDocument: { exists: false }`
 *     on `referrals/{inviteeUid}` so concurrent requests can never double-reward.
 */
export async function attributeReferralAndRewardAtomic(
  env: ProEnv | undefined,
  invitee: VerifiedFirebaseUser,
  rawCode: unknown,
  channel: "web" | "android" | "api" = "web",
  options?: {
    /** Optional server-only test/override hook for deterministic unit tests; NEVER exposed to HTTP clients. */
    overrideAccountCreatedAtMs?: number | null;
  }
): Promise<{
  attributed: true;
  referralCode: string;
  status: "rewarded";
  rewardGranted: true;
  pendingRewardCredit: boolean;
  rewardHours: number;
  attributedAtEpochMs: number;
  message: string;
}> {
  const normalizedCode = normalizeReferralCode(rawCode);
  if (!normalizedCode || !isValidReferralCodeFormat(normalizedCode)) {
    throw new ReferralError(
      "The referral code is invalid. Please check your invite link and try again.",
      400,
      "INVALID_REFERRAL_CODE"
    );
  }

  // Look up authoritative account creation timestamp outside the transaction to avoid holding locks
  const authCreatedAtMs =
    options?.overrideAccountCreatedAtMs !== undefined
      ? options.overrideAccountCreatedAtMs
      : await lookupFirebaseUserCreatedAtMs(env, invitee.uid);

  const ledgerDocPath = `referrals/${invitee.uid}`;
  const codeDocPath = `referral_codes/${normalizedCode}`;
  const inviteeProfilePath = `users/${invitee.uid}/private/profile`;
  const inviteeSubPath = `users/${invitee.uid}/private/subscription`;
  const inviteeEntPath = `users/${invitee.uid}/private/entitlement`;
  const inviteeReferralPath = getUserReferralDocPath(invitee.uid);

  // Ensure the new user has a permanent code BEFORE committing attribution inside one clean tx
  // only after verifying eligibility below — read-only first to avoid creating junk codes for bad requests.
  for (let attempt = 0; attempt < MAX_TX_ATTEMPTS; attempt++) {
    const { ctx, transaction } = await firestoreBeginTransaction(env);
    let committed = false;

    try {
      const now = Date.now();
      const [
        existingLedger,
        codeEntry,
        inviteeProfile,
        inviteeSub,
        inviteeEnt,
        inviteeReferralEntry,
      ] = await Promise.all([
        firestoreGetDocInTx<ReferralLedgerDoc>(ctx, transaction, ledgerDocPath),
        firestoreGetDocInTx<ReferralCodeIndexDoc>(ctx, transaction, codeDocPath),
        firestoreGetDocInTx<{
          displayName?: string;
          email?: string;
          createdAtEpochMs?: number;
        }>(ctx, transaction, inviteeProfilePath),
        firestoreGetDocInTx<SubscriptionRecordDoc>(ctx, transaction, inviteeSubPath),
        firestoreGetDocInTx<AndroidEntitlementDoc>(ctx, transaction, inviteeEntPath),
        firestoreGetDocInTx<UserReferralDoc>(ctx, transaction, inviteeReferralPath),
      ]);

      if (existingLedger) {
        throw new ReferralError(
          "This account has already been attributed to a referral.",
          409,
          "ALREADY_REFERRED"
        );
      }

      if (!codeEntry?.data?.ownerUid) {
        throw new ReferralError(
          "This referral code was not found or is no longer active.",
          404,
          "REFERRAL_CODE_NOT_FOUND"
        );
      }

      const inviterUid = codeEntry.data.ownerUid;
      if (inviterUid === invitee.uid) {
        throw new ReferralError(
          "You cannot use your own referral code.",
          400,
          "SELF_REFERRAL"
        );
      }

      // Server-side new-account eligibility check:
      // Reject accounts created more than 24 hours ago (checks Firebase Auth createdAt,
      // existing Firestore profile createdAt, and existing activated subscription/entitlement).
      const earliestKnownCreation = [
        authCreatedAtMs,
        typeof inviteeProfile?.data?.createdAtEpochMs === "number"
          ? inviteeProfile.data.createdAtEpochMs
          : null,
        typeof inviteeSub?.data?.activatedAtEpochMs === "number"
          ? inviteeSub.data.activatedAtEpochMs
          : null,
        typeof inviteeEnt?.data?.verifiedAtEpochMs === "number"
          ? inviteeEnt.data.verifiedAtEpochMs
          : null,
      ].filter((v): v is number => typeof v === "number" && v > 0);

      const accountCreatedAtMs =
        earliestKnownCreation.length > 0 ? Math.min(...earliestKnownCreation) : now;

      if (now - accountCreatedAtMs > NEW_ACCOUNT_MAX_AGE_MS) {
        throw new ReferralError(
          "Referral invites apply only to newly created NOVA MUSIC accounts.",
          409,
          "ACCOUNT_NOT_ELIGIBLE"
        );
      }

      const inviterRefPath = getUserReferralDocPath(inviterUid);
      const inviterSubPath = `users/${inviterUid}/private/subscription`;
      const inviterEntPath = `users/${inviterUid}/private/entitlement`;
      const inviterDirPath = `nova_users/${inviterUid}`;
      const inviterProfilePath = `users/${inviterUid}/private/profile`;

      const [inviterRefEntry, inviterSubEntry, inviterEntEntry, inviterDirEntry, inviterProfileEntry] =
        await Promise.all([
          firestoreGetDocInTx<UserReferralDoc>(ctx, transaction, inviterRefPath),
          firestoreGetDocInTx<SubscriptionRecordDoc>(ctx, transaction, inviterSubPath),
          firestoreGetDocInTx<AndroidEntitlementDoc>(ctx, transaction, inviterEntPath),
          firestoreGetDocInTx<UserDirectoryRecord>(ctx, transaction, inviterDirPath),
          firestoreGetDocInTx<{ email?: string; displayName?: string; photoUrl?: string }>(
            ctx,
            transaction,
            inviterProfilePath
          ),
        ]);

      const existingInviterSub = inviterSubEntry?.data
        ? { ...buildEmptySubscription(inviterUid), ...inviterSubEntry.data, uid: inviterUid }
        : buildEmptySubscription(inviterUid);
      const existingInviterEnt = inviterEntEntry?.data ?? null;

      const preservePaidOrPermanent = isProtectedPaidOrPermanentSubscription(
        existingInviterSub,
        existingInviterEnt,
        now
      );

      let nextInviterExpiresAtMs: number | null = existingInviterSub.expiresAtEpochMs;
      let writes: FirestoreCommitWrite[] = [];

      if (!preservePaidOrPermanent) {
        const evalState = evaluateEffectiveMembership(
          existingInviterSub,
          existingInviterEnt,
          now
        );
        const currentTempExpiry =
          evalState.isPro &&
          existingInviterSub.expiresAtEpochMs &&
          existingInviterSub.expiresAtEpochMs > now
            ? existingInviterSub.expiresAtEpochMs
            : evalState.isPro &&
              existingInviterEnt?.expiresAtEpochMs &&
              existingInviterEnt.expiresAtEpochMs > now
            ? existingInviterEnt.expiresAtEpochMs
            : null;

        const baseMs = currentTempExpiry ?? now;
        nextInviterExpiresAtMs = Math.round(baseMs + REFERRAL_REWARD_MS);

        const updatedInviterSub: SubscriptionRecordDoc = {
          ...existingInviterSub,
          uid: inviterUid,
          isPro: true,
          plan:
            existingInviterSub.isPro &&
            existingInviterSub.plan !== "none" &&
            existingInviterSub.provider === "manual"
              ? existingInviterSub.plan
              : "manual",
          productId:
            existingInviterSub.isPro && existingInviterSub.productId
              ? existingInviterSub.productId
              : REFERRAL_PRODUCT_ID,
          provider: "manual",
          subscriptionStatus: "active",
          cancelAtPeriodEnd: false,
          permanent: false,
          activatedAtEpochMs: existingInviterSub.activatedAtEpochMs ?? now,
          expiresAtEpochMs: nextInviterExpiresAtMs,
          nextBillingAtEpochMs: null,
          grantedByAdmin: false,
          adminNote: `Referral reward (+${REFERRAL_REWARD_HOURS}h Studio PRO)`,
          updatedAtEpochMs: now,
        };

        const updatedInviterEnt: AndroidEntitlementDoc = {
          uid: inviterUid,
          tier: "PREMIUM",
          status: "active",
          productId: updatedInviterSub.productId || REFERRAL_PRODUCT_ID,
          expiresAtEpochMs: nextInviterExpiresAtMs,
          verifiedAtEpochMs: now,
          source: "admin_grant", // Trusted server-verified source read by NOVA MUSIC Android
          serverVerified: true,
        };

        const inviterEmail = (
          inviterDirEntry?.data?.email ||
          inviterProfileEntry?.data?.email ||
          ""
        ).toLowerCase();
        const inviterDisplayName =
          inviterDirEntry?.data?.displayName ||
          inviterProfileEntry?.data?.displayName ||
          inviterEmail.split("@")[0] ||
          "NOVA Listener";

        const updatedInviterDir: UserDirectoryRecord = {
          uid: inviterUid,
          email: inviterEmail,
          displayName: inviterDisplayName,
          photoUrl:
            inviterDirEntry?.data?.photoUrl ??
            inviterProfileEntry?.data?.photoUrl ??
            null,
          isPro: true,
          plan: updatedInviterSub.plan,
          provider: "manual",
          subscriptionStatus: "active",
          expiresAtEpochMs: nextInviterExpiresAtMs,
          permanent: false,
          paypalSubscriptionId: existingInviterSub.paypalSubscriptionId,
          lastSignInAtEpochMs: inviterDirEntry?.data?.lastSignInAtEpochMs ?? now,
          updatedAtEpochMs: now,
        };

        writes.push(
          {
            type: "update",
            docPath: inviterSubPath,
            data: updatedInviterSub as unknown as Record<string, unknown>,
          },
          {
            type: "update",
            docPath: inviterEntPath,
            data: updatedInviterEnt as unknown as Record<string, unknown>,
          },
          {
            type: "update",
            docPath: inviterDirPath,
            data: updatedInviterDir as unknown as Record<string, unknown>,
          }
        );
      }

      const prevInviterRef = inviterRefEntry?.data;
      const updatedInviterRef: UserReferralDoc = {
        uid: inviterUid,
        referralCode: prevInviterRef?.referralCode || normalizedCode,
        inviteLink: buildInviteLink(prevInviterRef?.referralCode || normalizedCode, env),
        referredByUid: prevInviterRef?.referredByUid ?? null,
        referredByCode: prevInviterRef?.referredByCode ?? null,
        attributedAtEpochMs: prevInviterRef?.attributedAtEpochMs ?? null,
        totalReferrals: Number(prevInviterRef?.totalReferrals || 0) + 1,
        totalRewardsGranted: Number(prevInviterRef?.totalRewardsGranted || 0) + 1,
        totalRewardHoursEarned:
          Number(prevInviterRef?.totalRewardHoursEarned || 0) + REFERRAL_REWARD_HOURS,
        bankedBonusHours:
          Number(prevInviterRef?.bankedBonusHours || 0) +
          (preservePaidOrPermanent ? REFERRAL_REWARD_HOURS : 0),
        lastRewardAtEpochMs: now,
        createdAtEpochMs: prevInviterRef?.createdAtEpochMs ?? now,
        updatedAtEpochMs: now,
      };

      const inviteeDisplayName =
        invitee.name ||
        inviteeProfile?.data?.displayName ||
        invitee.email.split("@")[0] ||
        "NOVA Listener";
      const inviteeEmail = (invitee.email || inviteeProfile?.data?.email || "").toLowerCase();

      const ledgerDoc: ReferralLedgerDoc = {
        inviteeUid: invitee.uid,
        inviteeEmail,
        inviteeDisplayName,
        inviterUid,
        referralCode: normalizedCode,
        status: "rewarded",
        rewardHours: REFERRAL_REWARD_HOURS,
        rewardGranted: true,
        inviterSubscriptionPreserved: preservePaidOrPermanent,
        pendingRewardCredit: preservePaidOrPermanent,
        rewardExpiresAtEpochMs: nextInviterExpiresAtMs,
        accountCreatedAtEpochMs: accountCreatedAtMs,
        attributedAtEpochMs: now,
        rewardedAtEpochMs: now,
        channel,
        provider: invitee.signInProvider ?? null,
      };

      const historyItem: InviterReferralHistoryItem = {
        id: sanitizeId(invitee.uid),
        inviteeUid: invitee.uid,
        inviteeDisplayName: getSafeInviterLabel(inviteeDisplayName),
        inviteeEmailMasked: maskEmailForInviter(inviteeEmail),
        referralCode: normalizedCode,
        status: "rewarded",
        rewardHours: REFERRAL_REWARD_HOURS,
        rewardGranted: true,
        pendingRewardCredit: preservePaidOrPermanent,
        attributedAtEpochMs: now,
        rewardedAtEpochMs: now,
      };

      const paymentId = sanitizeId(`referral_reward_${invitee.uid}`);
      const paymentDoc = {
        id: paymentId,
        uid: inviterUid,
        provider: "manual",
        eventType: "REFERRAL_REWARD_24H",
        paypalSubscriptionId: null,
        transactionId: `REF-24H-${invitee.uid.slice(0, 12)}`,
        amount: 0,
        currency: "USD",
        status: preservePaidOrPermanent ? "banked_for_paid_plan" : "rewarded",
        paidAtEpochMs: now,
        durationHours: REFERRAL_REWARD_HOURS,
        productId: REFERRAL_PRODUCT_ID,
        expiresAtEpochMs: nextInviterExpiresAtMs,
        inviteeUid: invitee.uid,
        note: preservePaidOrPermanent
          ? `Referral reward (+${REFERRAL_REWARD_HOURS}h Studio PRO credit banked; active paid/permanent plan preserved)`
          : `Referral reward — ${REFERRAL_REWARD_HOURS} hours of Studio PRO earned`,
      };

      // Record attribution on invitee's private/referral doc (preserving their own code if already created)
      const inviteeOwnCode = inviteeReferralEntry?.data?.referralCode || "";
      const updatedInviteeRef: Partial<UserReferralDoc> & {
        uid: string;
        referredByUid: string;
        referredByCode: string;
        attributedAtEpochMs: number;
        updatedAtEpochMs: number;
      } = inviteeReferralEntry?.data
        ? {
            ...inviteeReferralEntry.data,
            uid: invitee.uid,
            referredByUid: inviterUid,
            referredByCode: normalizedCode,
            attributedAtEpochMs: now,
            updatedAtEpochMs: now,
          }
        : {
            uid: invitee.uid,
            referralCode: inviteeOwnCode,
            inviteLink: inviteeOwnCode ? buildInviteLink(inviteeOwnCode, env) : "",
            referredByUid: inviterUid,
            referredByCode: normalizedCode,
            attributedAtEpochMs: now,
            totalReferrals: 0,
            totalRewardsGranted: 0,
            totalRewardHoursEarned: 0,
            bankedBonusHours: 0,
            lastRewardAtEpochMs: null,
            createdAtEpochMs: now,
            updatedAtEpochMs: now,
          };

      writes.push(
        {
          type: "update",
          docPath: ledgerDocPath,
          data: ledgerDoc as unknown as Record<string, unknown>,
          currentDocument: { exists: false },
        },
        {
          type: "update",
          docPath: inviterRefPath,
          data: updatedInviterRef as unknown as Record<string, unknown>,
        },
        {
          type: "update",
          docPath: getInviterReferralItemDocPath(inviterUid, invitee.uid),
          data: historyItem as unknown as Record<string, unknown>,
        },
        {
          type: "update",
          docPath: getUserPaymentDocPath(inviterUid, paymentId),
          data: paymentDoc,
        },
        {
          type: "update",
          docPath: inviteeReferralPath,
          data: updatedInviteeRef as unknown as Record<string, unknown>,
        }
      );

      await firestoreCommit(ctx, writes, transaction);
      committed = true;

      return {
        attributed: true,
        referralCode: normalizedCode,
        status: "rewarded",
        rewardGranted: true,
        pendingRewardCredit: preservePaidOrPermanent,
        rewardHours: REFERRAL_REWARD_HOURS,
        attributedAtEpochMs: now,
        message: preservePaidOrPermanent
          ? `Invite applied! Your friend earned ${REFERRAL_REWARD_HOURS} hours of banked Studio PRO credit (their active plan was preserved).`
          : `Invite applied! Your friend just unlocked ${REFERRAL_REWARD_HOURS} hours of Studio PRO.`,
      };
    } catch (err) {
      if (!committed) {
        await firestoreRollbackTransaction(ctx, transaction);
      }
      if (err instanceof ReferralError) {
        throw err;
      }
      if (
        err instanceof FirestoreHttpError &&
        (err.grpcStatus === "ABORTED" ||
          err.grpcStatus === "FAILED_PRECONDITION" ||
          err.status === 409)
      ) {
        if (attempt < MAX_TX_ATTEMPTS - 1) continue;
        throw new ReferralError(
          "This referral is already being processed. Please refresh in a moment.",
          409,
          "CONFLICT_RETRY"
        );
      }
      throw err;
    }
  }

  throw new ReferralError(
    "Unable to process this referral right now. Please try again.",
    409,
    "CONFLICT_RETRY"
  );
}
