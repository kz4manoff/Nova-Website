/**
 * Server-only NOVA MUSIC Studio PRO Gift Code service.
 *
 * Security design:
 *  - Zero Node-only imports (pure Web Crypto + Fetch) — runs identically on
 *    Cloudflare Pages Functions and Express.
 *  - Unpredictable CSPRNG codes using rejection sampling over an unambiguous alphabet.
 *  - Canonical lookup key is SHA-256(normalizedCode) stored as gift_codes/{codeHash}.
 *  - Plaintext gift codes are NEVER stored in Firestore. An optional AES-GCM encrypted
 *    display copy (codeCiphertext) is stored when GIFT_CODE_ENCRYPTION_KEY or
 *    NOVA_BROADCAST_SESSION_SECRET is configured so authorized admins can copy/share
 *    codes from the table; otherwise plaintext is returned only at creation time.
 *  - Redemptions execute inside an atomic Firestore REST read-write transaction with
 *    currentDocument preconditions (updateTime + exists:false) to prevent race-condition
 *    over-redemption and duplicate redemptions by the same user.
 *  - Unified Studio PRO entitlement: grants `source: "admin_grant"`, `tier: "PREMIUM"`,
 *    `serverVerified: true` so the existing Android app trusts gift-code PRO immediately.
 */
import {
  isValidFirebaseUid,
  type VerifiedFirebaseUser,
} from "../firebase/authVerify";
import {
  FirestoreHttpError,
  firestoreBeginTransaction,
  firestoreCommit,
  firestoreCreateIfAbsent,
  firestoreGetDoc,
  firestoreGetDocInTx,
  firestoreListCollection,
  firestorePatchDoc,
  firestoreRollbackTransaction,
  firestoreRunStructuredQuery,
  type FirestoreCommitWrite,
} from "../firebase/firestoreRest";
import { resolveProEnvVar, type ProEnv } from "./env";
import {
  buildEmptySubscription,
  evaluateEffectiveMembership,
  getUserPaymentDocPath,
  recordAdminAuditLog,
  sanitizeId,
  type AndroidEntitlementDoc,
  type SubscriptionRecordDoc,
  type UserDirectoryRecord,
} from "./membershipService";

export type GiftCodeDurationPreset =
  | "24h"
  | "3d"
  | "7d"
  | "14d"
  | "30d"
  | "90d"
  | "180d"
  | "365d"
  | "custom";

export type GiftCodeCustomUnit = "hours" | "days";
export type GiftCodeUsageType = "single" | "multi";
export type GiftCodeStatus = "active" | "expired" | "fully_redeemed" | "revoked";

export const GIFT_CODE_DURATION_PRESETS: Record<
  Exclude<GiftCodeDurationPreset, "custom">,
  { hours: number; label: string }
> = {
  "24h": { hours: 24, label: "24 Hours" },
  "3d": { hours: 72, label: "3 Days" },
  "7d": { hours: 168, label: "7 Days" },
  "14d": { hours: 336, label: "14 Days" },
  "30d": { hours: 720, label: "30 Days" },
  "90d": { hours: 2160, label: "90 Days" },
  "180d": { hours: 4320, label: "180 Days" },
  "365d": { hours: 8760, label: "365 Days" },
};

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 32 chars (exact divisor of 256)
const MAX_REDEMPTIONS_LIMIT = 100_000;
const MAX_CUSTOM_HOURS = 3650 * 24; // 10 years
const MAX_TX_ATTEMPTS = 4;

export interface GiftCodeDoc {
  codeHash: string;
  codeMasked: string;
  codeCiphertext: string | null;
  durationPreset: GiftCodeDurationPreset;
  durationHours: number;
  durationMs: number;
  durationLabel: string;
  usageType: GiftCodeUsageType;
  maxRedemptions: number;
  usedRedemptions: number;
  assignedUid: string | null;
  assignedEmail: string | null;
  assignedDisplayName: string | null;
  description: string | null;
  createdBy: string;
  createdByUid: string;
  createdAtEpochMs: number;
  updatedAtEpochMs: number;
  expiresAtEpochMs: number | null;
  lastRedeemedAtEpochMs: number | null;
  revoked: boolean;
  revokedAtEpochMs: number | null;
  revokedBy: string | null;
  revokedByUid: string | null;
  revokeReason: string | null;
}

export interface GiftCodeRedemptionDoc {
  id: string;
  codeHash: string;
  codeMasked: string;
  uid: string;
  email: string;
  displayName: string;
  durationHours: number;
  durationLabel: string;
  previousExpiresAtEpochMs: number | null;
  rewardExpiresAtEpochMs: number;
  redeemedAtEpochMs: number;
  status: "redeemed";
  channel: "web" | "android" | "api";
}

export interface GiftCodeAdminView {
  id: string;
  codeMasked: string;
  codeCopyable: string | null;
  canCopy: boolean;
  durationPreset: GiftCodeDurationPreset;
  durationHours: number;
  durationLabel: string;
  usageType: GiftCodeUsageType;
  maxRedemptions: number;
  usedRedemptions: number;
  assignedUid: string | null;
  assignedEmail: string | null;
  assignedDisplayName: string | null;
  description: string | null;
  status: GiftCodeStatus;
  createdBy: string;
  createdAtEpochMs: number;
  updatedAtEpochMs: number;
  expiresAtEpochMs: number | null;
  lastRedeemedAtEpochMs: number | null;
  revoked: boolean;
  revokedAtEpochMs: number | null;
  revokedBy: string | null;
  revokeReason: string | null;
}

export interface GiftCodeStats {
  total: number;
  active: number;
  expired: number;
  fullyRedeemed: number;
  revoked: number;
  totalRedemptions: number;
}

export class GiftCodeError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = "GiftCodeError";
    this.status = status;
    this.code = code;
  }
}

export function isValidCodeHash(id: string): boolean {
  return /^[a-f0-9]{64}$/.test(id);
}

export function normalizeGiftCode(raw: string): string {
  return raw
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "");
}

export function validateCustomGiftCode(raw: string): {
  ok: true;
  normalized: string;
} | {
  ok: false;
  error: string;
} {
  const normalized = normalizeGiftCode(raw);
  if (normalized.length < 6 || normalized.length > 32) {
    return {
      ok: false,
      error: "Custom gift code must be between 6 and 32 characters.",
    };
  }
  if (!/^[A-Z0-9-]+$/.test(normalized)) {
    return {
      ok: false,
      error: "Custom gift code may only contain letters, numbers, and hyphens.",
    };
  }
  const alnumCount = normalized.replace(/-/g, "").length;
  if (alnumCount < 4) {
    return {
      ok: false,
      error: "Custom gift code must include at least 4 letters or numbers.",
    };
  }
  if (normalized.startsWith("-") || normalized.endsWith("-") || normalized.includes("--")) {
    return {
      ok: false,
      error: "Custom gift code cannot start/end with or repeat hyphens.",
    };
  }
  return { ok: true, normalized };
}

export function generateSecureGiftCode(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  let chars = "";
  for (let i = 0; i < bytes.length; i++) {
    // 32 divides 256 evenly — zero modulo bias
    chars += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return `NOVA-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

export function maskGiftCode(normalized: string): string {
  const parts = normalized.split("-");
  if (parts.length >= 3) {
    const first = parts[0];
    const last = parts[parts.length - 1];
    const middle = parts
      .slice(1, -1)
      .map((p) => "*".repeat(Math.min(Math.max(p.length, 4), 6)));
    return [first, ...middle, last].join("-");
  }
  if (normalized.length <= 6) {
    return `${normalized.slice(0, 2)}${"*".repeat(Math.max(2, normalized.length - 2))}`;
  }
  return `${normalized.slice(0, 3)}${"*".repeat(Math.min(6, normalized.length - 6))}${normalized.slice(-3)}`;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + "=".repeat(padLen));
  const buf = new ArrayBuffer(binary.length);
  const view = new Uint8Array(buf);
  for (let i = 0; i < binary.length; i++) {
    view[i] = binary.charCodeAt(i);
  }
  return view;
}

export async function hashGiftCode(normalized: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`nova-gift-code-v1:${normalized}`)
  );
  return bytesToHex(new Uint8Array(digest));
}

async function getGiftCodeAesKey(env: ProEnv | undefined): Promise<CryptoKey | null> {
  const rawSecret =
    resolveProEnvVar(env, "GIFT_CODE_ENCRYPTION_KEY") ||
    resolveProEnvVar(env, "NOVA_BROADCAST_SESSION_SECRET");
  if (!rawSecret || rawSecret.length < 16) return null;

  const keyMaterial = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`nova-gift-code-aes-v1:${rawSecret}`)
  );
  return crypto.subtle.importKey(
    "raw",
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

async function encryptGiftCodeForAdmin(
  env: ProEnv | undefined,
  normalized: string
): Promise<string | null> {
  const key = await getGiftCodeAesKey(env);
  if (!key) return null;
  const ivBuf = new ArrayBuffer(12);
  const iv = new Uint8Array(ivBuf);
  crypto.getRandomValues(iv);
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(normalized)
  );
  return `v1:${bytesToBase64Url(iv)}:${bytesToBase64Url(new Uint8Array(ciphertext))}`;
}

async function decryptGiftCodeForAdmin(
  env: ProEnv | undefined,
  encrypted: string | null | undefined
): Promise<string | null> {
  if (!encrypted || !encrypted.startsWith("v1:")) return null;
  const key = await getGiftCodeAesKey(env);
  if (!key) return null;
  try {
    const [, ivB64, ctB64] = encrypted.split(":");
    if (!ivB64 || !ctB64) return null;
    const iv = base64UrlToBytes(ivB64);
    const ct = base64UrlToBytes(ctB64);
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ct);
    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}

export function resolveDurationSpec(input: {
  durationPreset?: string | null;
  customDurationValue?: number | null;
  customDurationUnit?: string | null;
}): {
  durationPreset: GiftCodeDurationPreset;
  durationHours: number;
  durationMs: number;
  durationLabel: string;
} {
  const preset = input.durationPreset as GiftCodeDurationPreset | undefined;
  if (preset && preset !== "custom" && preset in GIFT_CODE_DURATION_PRESETS) {
    const spec = GIFT_CODE_DURATION_PRESETS[preset];
    return {
      durationPreset: preset,
      durationHours: spec.hours,
      durationMs: spec.hours * 3_600_000,
      durationLabel: spec.label,
    };
  }

  if (preset === "custom") {
    const val = Number(input.customDurationValue);
    const unit: GiftCodeCustomUnit =
      input.customDurationUnit === "hours" ? "hours" : "days";
    if (!Number.isFinite(val) || !Number.isInteger(val) || val < 1) {
      throw new GiftCodeError(
        "Custom duration must be a positive whole number.",
        400,
        "INVALID_DURATION"
      );
    }
    const hours = unit === "hours" ? val : val * 24;
    if (hours > MAX_CUSTOM_HOURS) {
      throw new GiftCodeError(
        "Custom duration cannot exceed 3,650 days (10 years).",
        400,
        "INVALID_DURATION"
      );
    }
    const label =
      unit === "hours"
        ? `${val} ${val === 1 ? "Hour" : "Hours"}`
        : `${val} ${val === 1 ? "Day" : "Days"}`;
    return {
      durationPreset: "custom",
      durationHours: hours,
      durationMs: hours * 3_600_000,
      durationLabel: label,
    };
  }

  throw new GiftCodeError(
    "Please select a valid Studio PRO duration.",
    400,
    "INVALID_DURATION"
  );
}

export function computeGiftCodeStatus(
  doc: Pick<GiftCodeDoc, "revoked" | "usedRedemptions" | "maxRedemptions" | "expiresAtEpochMs">,
  nowMs = Date.now()
): GiftCodeStatus {
  if (doc.revoked) return "revoked";
  if (doc.usedRedemptions >= doc.maxRedemptions) return "fully_redeemed";
  if (doc.expiresAtEpochMs && doc.expiresAtEpochMs > 0 && nowMs > doc.expiresAtEpochMs) {
    return "expired";
  }
  return "active";
}

async function toAdminView(
  env: ProEnv | undefined,
  doc: GiftCodeDoc & { _id?: string },
  nowMs: number,
  includeDecryptedCode: boolean
): Promise<GiftCodeAdminView> {
  const id = doc.codeHash || doc._id || "";
  const decrypted = includeDecryptedCode
    ? await decryptGiftCodeForAdmin(env, doc.codeCiphertext)
    : null;
  return {
    id,
    codeMasked: doc.codeMasked,
    codeCopyable: decrypted,
    canCopy: Boolean(decrypted),
    durationPreset: doc.durationPreset,
    durationHours: doc.durationHours,
    durationLabel: doc.durationLabel,
    usageType: doc.usageType,
    maxRedemptions: doc.maxRedemptions,
    usedRedemptions: doc.usedRedemptions ?? 0,
    assignedUid: doc.assignedUid ?? null,
    assignedEmail: doc.assignedEmail ?? null,
    assignedDisplayName: doc.assignedDisplayName ?? null,
    description: doc.description ?? null,
    status: computeGiftCodeStatus(doc, nowMs),
    createdBy: doc.createdBy,
    createdAtEpochMs: doc.createdAtEpochMs,
    updatedAtEpochMs: doc.updatedAtEpochMs,
    expiresAtEpochMs: doc.expiresAtEpochMs ?? null,
    lastRedeemedAtEpochMs: doc.lastRedeemedAtEpochMs ?? null,
    revoked: Boolean(doc.revoked),
    revokedAtEpochMs: doc.revokedAtEpochMs ?? null,
    revokedBy: doc.revokedBy ?? null,
    revokeReason: doc.revokeReason ?? null,
  };
}

export interface CreateGiftCodeInput {
  mode: "random" | "custom";
  customCode?: string | null;
  durationPreset: GiftCodeDurationPreset;
  customDurationValue?: number | null;
  customDurationUnit?: GiftCodeCustomUnit | null;
  usageType: GiftCodeUsageType;
  maxRedemptions?: number | null;
  expiresAt?: string | null;
  assignedUid?: string | null;
  description?: string | null;
}

export async function createGiftCode(
  env: ProEnv | undefined,
  admin: { actor: string; actorUid: string },
  input: CreateGiftCodeInput
): Promise<{
  giftCode: GiftCodeAdminView;
  plainCode: string;
  encryptedCopyStored: boolean;
}> {
  const mode = input.mode === "custom" ? "custom" : "random";
  const duration = resolveDurationSpec({
    durationPreset: input.durationPreset,
    customDurationValue: input.customDurationValue,
    customDurationUnit: input.customDurationUnit,
  });

  const usageType: GiftCodeUsageType = input.usageType === "multi" ? "multi" : "single";
  let maxRedemptions = 1;
  if (usageType === "multi") {
    const parsed = Number(input.maxRedemptions);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_REDEMPTIONS_LIMIT) {
      throw new GiftCodeError(
        `Maximum redemptions must be a whole number between 1 and ${MAX_REDEMPTIONS_LIMIT.toLocaleString()}.`,
        400,
        "INVALID_LIMIT"
      );
    }
    maxRedemptions = parsed;
  }

  let expiresAtEpochMs: number | null = null;
  if (input.expiresAt && typeof input.expiresAt === "string" && input.expiresAt.trim()) {
    const parsedMs = Date.parse(input.expiresAt.trim());
    if (!Number.isFinite(parsedMs) || parsedMs <= Date.now()) {
      throw new GiftCodeError(
        "Code expiration date must be a valid future date.",
        400,
        "INVALID_EXPIRATION"
      );
    }
    expiresAtEpochMs = parsedMs;
  }

  let assignedUid: string | null = null;
  let assignedEmail: string | null = null;
  let assignedDisplayName: string | null = null;
  if (input.assignedUid && typeof input.assignedUid === "string" && input.assignedUid.trim()) {
    const candidateUid = input.assignedUid.trim();
    if (!isValidFirebaseUid(candidateUid)) {
      throw new GiftCodeError(
        "Assigned recipient Firebase UID is not valid.",
        400,
        "INVALID_ASSIGNED_UID"
      );
    }
    assignedUid = candidateUid;
    // Hydrate email/display name if user exists in directory or profile
    const [dirDoc, profileDoc] = await Promise.all([
      firestoreGetDoc<UserDirectoryRecord>(env, `nova_users/${candidateUid}`).catch(() => null),
      firestoreGetDoc<{ email?: string; displayName?: string }>(
        env,
        `users/${candidateUid}/private/profile`
      ).catch(() => null),
    ]);
    assignedEmail = (dirDoc?.email || profileDoc?.email || "").toLowerCase() || null;
    assignedDisplayName = dirDoc?.displayName || profileDoc?.displayName || null;
  }

  const description =
    typeof input.description === "string"
      ? input.description.trim().slice(0, 240) || null
      : null;

  let normalizedCode = "";
  let codeHash = "";
  let doc: GiftCodeDoc | null = null;
  let codeCiphertext: string | null = null;
  const now = Date.now();

  if (mode === "custom") {
    const check = validateCustomGiftCode(input.customCode || "");
    if (!check.ok) {
      throw new GiftCodeError(check.error, 400, "INVALID_CODE_FORMAT");
    }
    normalizedCode = check.normalized;
    codeHash = await hashGiftCode(normalizedCode);
    codeCiphertext = await encryptGiftCodeForAdmin(env, normalizedCode);
    doc = {
      codeHash,
      codeMasked: maskGiftCode(normalizedCode),
      codeCiphertext,
      durationPreset: duration.durationPreset,
      durationHours: duration.durationHours,
      durationMs: duration.durationMs,
      durationLabel: duration.durationLabel,
      usageType,
      maxRedemptions,
      usedRedemptions: 0,
      assignedUid,
      assignedEmail,
      assignedDisplayName,
      description,
      createdBy: admin.actor,
      createdByUid: admin.actorUid,
      createdAtEpochMs: now,
      updatedAtEpochMs: now,
      expiresAtEpochMs,
      lastRedeemedAtEpochMs: null,
      revoked: false,
      revokedAtEpochMs: null,
      revokedBy: null,
      revokedByUid: null,
      revokeReason: null,
    };

    const created = await firestoreCreateIfAbsent(
      env,
      "gift_codes",
      codeHash,
      doc as unknown as Record<string, unknown>
    );
    if (!created) {
      throw new GiftCodeError(
        "That gift code already exists. Please choose a different custom code.",
        409,
        "CODE_EXISTS"
      );
    }
  } else {
    let created = false;
    for (let attempt = 0; attempt < 5; attempt++) {
      normalizedCode = generateSecureGiftCode();
      codeHash = await hashGiftCode(normalizedCode);
      codeCiphertext = await encryptGiftCodeForAdmin(env, normalizedCode);
      doc = {
        codeHash,
        codeMasked: maskGiftCode(normalizedCode),
        codeCiphertext,
        durationPreset: duration.durationPreset,
        durationHours: duration.durationHours,
        durationMs: duration.durationMs,
        durationLabel: duration.durationLabel,
        usageType,
        maxRedemptions,
        usedRedemptions: 0,
        assignedUid,
        assignedEmail,
        assignedDisplayName,
        description,
        createdBy: admin.actor,
        createdByUid: admin.actorUid,
        createdAtEpochMs: now,
        updatedAtEpochMs: now,
        expiresAtEpochMs,
        lastRedeemedAtEpochMs: null,
        revoked: false,
        revokedAtEpochMs: null,
        revokedBy: null,
        revokedByUid: null,
        revokeReason: null,
      };
      created = await firestoreCreateIfAbsent(
        env,
        "gift_codes",
        codeHash,
        doc as unknown as Record<string, unknown>
      );
      if (created) break;
    }
    if (!created || !doc) {
      throw new GiftCodeError(
        "Could not generate a unique gift code. Please try again.",
        500,
        "CODE_GENERATION_FAILED"
      );
    }
  }

  await recordAdminAuditLog(env, {
    targetUid: assignedUid || "gift_code_pool",
    targetEmail: assignedEmail,
    action: "gift_code_create",
    actor: admin.actor,
    actorUid: admin.actorUid,
    previousStatus: "none",
    newStatus: `gift_code:active:${maxRedemptions}`,
    duration: duration.durationLabel,
    expiresAtEpochMs,
    note: `${doc.codeMasked}${description ? ` — ${description}` : ""}`,
  }).catch(() => undefined);

  const view = await toAdminView(env, doc, now, false);
  return {
    giftCode: {
      ...view,
      codeCopyable: normalizedCode,
      canCopy: true,
    },
    plainCode: normalizedCode,
    encryptedCopyStored: Boolean(codeCiphertext),
  };
}

export async function listGiftCodesForAdmin(
  env: ProEnv | undefined,
  options?: {
    query?: string;
    status?: GiftCodeStatus | "all";
  }
): Promise<{
  codes: GiftCodeAdminView[];
  stats: GiftCodeStats;
  encryptionConfigured: boolean;
}> {
  const now = Date.now();
  const rawDocs = await firestoreListCollection<GiftCodeDoc>(env, "gift_codes", {
    pageSize: 200,
  });

  const stats: GiftCodeStats = {
    total: 0,
    active: 0,
    expired: 0,
    fullyRedeemed: 0,
    revoked: 0,
    totalRedemptions: 0,
  };

  const allViews = await Promise.all(
    rawDocs.map((doc) => toAdminView(env, doc, now, true))
  );

  for (const item of allViews) {
    stats.total += 1;
    stats.totalRedemptions += item.usedRedemptions;
    if (item.status === "active") stats.active += 1;
    else if (item.status === "expired") stats.expired += 1;
    else if (item.status === "fully_redeemed") stats.fullyRedeemed += 1;
    else if (item.status === "revoked") stats.revoked += 1;
  }

  const rawQ = (options?.query || "").trim();
  const q = rawQ.toLowerCase();
  const exactQueryHash =
    rawQ.length >= 4 ? await hashGiftCode(normalizeGiftCode(rawQ)) : null;

  const statusFilter = options?.status || "all";

  const filtered = allViews
    .filter((item) => {
      if (statusFilter !== "all" && item.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        (exactQueryHash !== null && item.id === exactQueryHash) ||
        item.codeMasked.toLowerCase().includes(q) ||
        (item.codeCopyable || "").toLowerCase().includes(q) ||
        (item.description || "").toLowerCase().includes(q) ||
        (item.assignedUid || "").toLowerCase().includes(q) ||
        (item.assignedEmail || "").toLowerCase().includes(q) ||
        (item.assignedDisplayName || "").toLowerCase().includes(q) ||
        item.durationLabel.toLowerCase().includes(q)
      );
    })
    .sort((a, b) => (b.createdAtEpochMs || 0) - (a.createdAtEpochMs || 0));

  const encryptionConfigured = Boolean(await getGiftCodeAesKey(env));

  return {
    codes: filtered,
    stats,
    encryptionConfigured,
  };
}

export async function getGiftCodeDetailForAdmin(
  env: ProEnv | undefined,
  codeId: string
): Promise<{
  giftCode: GiftCodeAdminView;
  redemptions: GiftCodeRedemptionDoc[];
}> {
  if (!isValidCodeHash(codeId)) {
    throw new GiftCodeError("Invalid gift code identifier.", 400, "INVALID_CODE_ID");
  }

  const doc = await firestoreGetDoc<GiftCodeDoc>(env, `gift_codes/${codeId}`);
  if (!doc) {
    throw new GiftCodeError("Gift code not found.", 404, "NOT_FOUND");
  }

  const redemptionsRaw = await firestoreRunStructuredQuery<GiftCodeRedemptionDoc>(env, {
    from: [{ collectionId: "gift_code_redemptions" }],
    where: {
      fieldFilter: {
        field: { fieldPath: "codeHash" },
        op: "EQUAL",
        value: { stringValue: codeId },
      },
    },
    limit: 200,
  }).catch(() => []);

  const redemptions = redemptionsRaw
    .map((r) => {
      const { _id, ...rest } = r;
      return { ...rest, id: rest.id || _id };
    })
    .sort((a, b) => (b.redeemedAtEpochMs || 0) - (a.redeemedAtEpochMs || 0));

  const giftCode = await toAdminView(env, doc, Date.now(), true);
  return { giftCode, redemptions };
}

export async function revokeGiftCodeForAdmin(
  env: ProEnv | undefined,
  admin: { actor: string; actorUid: string },
  codeId: string,
  reason?: string | null
): Promise<GiftCodeAdminView> {
  if (!isValidCodeHash(codeId)) {
    throw new GiftCodeError("Invalid gift code identifier.", 400, "INVALID_CODE_ID");
  }

  const existing = await firestoreGetDoc<GiftCodeDoc>(env, `gift_codes/${codeId}`);
  if (!existing) {
    throw new GiftCodeError("Gift code not found.", 404, "NOT_FOUND");
  }

  if (existing.revoked) {
    return toAdminView(env, existing, Date.now(), true);
  }

  const now = Date.now();
  const cleanReason =
    typeof reason === "string" ? reason.trim().slice(0, 200) || null : null;

  await firestorePatchDoc(env, `gift_codes/${codeId}`, {
    revoked: true,
    revokedAtEpochMs: now,
    revokedBy: admin.actor,
    revokedByUid: admin.actorUid,
    revokeReason: cleanReason,
    updatedAtEpochMs: now,
  });

  await recordAdminAuditLog(env, {
    targetUid: existing.assignedUid || "gift_code_pool",
    targetEmail: existing.assignedEmail || null,
    action: "gift_code_revoke",
    actor: admin.actor,
    actorUid: admin.actorUid,
    previousStatus: `gift_code:${computeGiftCodeStatus(existing, now)}`,
    newStatus: "gift_code:revoked",
    duration: existing.durationLabel,
    expiresAtEpochMs: existing.expiresAtEpochMs ?? null,
    note: `${existing.codeMasked}${cleanReason ? ` — ${cleanReason}` : ""}`,
  }).catch(() => undefined);

  return toAdminView(
    env,
    {
      ...existing,
      revoked: true,
      revokedAtEpochMs: now,
      revokedBy: admin.actor,
      revokedByUid: admin.actorUid,
      revokeReason: cleanReason,
      updatedAtEpochMs: now,
    },
    now,
    true
  );
}

function isActiveProtectedPayPalSubscription(
  sub: SubscriptionRecordDoc | null,
  entitlement: AndroidEntitlementDoc | null,
  nowMs: number
): boolean {
  if (!sub || sub.provider !== "paypal" || !sub.paypalSubscriptionId || sub.permanent) {
    return false;
  }
  const { isPro } = evaluateEffectiveMembership(sub, entitlement, nowMs);
  return isPro && (sub.subscriptionStatus === "active" || sub.subscriptionStatus === "cancelled");
}

/**
 * Atomically validates and redeems a Studio PRO gift code inside a Firestore
 * read-write transaction. Safe against concurrent requests, replay attacks,
 * duplicate redemptions by the same UID, expired/revoked codes, and active
 * PayPal subscription overwrites.
 */
export async function redeemGiftCodeAtomic(
  env: ProEnv | undefined,
  user: VerifiedFirebaseUser,
  rawCode: string,
  channel: "web" | "android" | "api" = "api"
): Promise<{
  redeemed: true;
  isPro: true;
  codeMasked: string;
  durationLabel: string;
  durationHours: number;
  rewardExpiresAtEpochMs: number;
  expiresAtEpochMs: number;
  redeemedAtEpochMs: number;
  message: string;
  subscription: SubscriptionRecordDoc;
  entitlement: AndroidEntitlementDoc;
  paymentsEntry: Record<string, unknown>;
}> {
  const normalized = normalizeGiftCode(rawCode);
  if (normalized.length < 6 || normalized.length > 32 || !/^[A-Z0-9-]+$/.test(normalized)) {
    throw new GiftCodeError("Please enter a valid gift code.", 400, "INVALID_CODE");
  }

  const codeHash = await hashGiftCode(normalized);
  const codeDocPath = `gift_codes/${codeHash}`;
  const redemptionId = `${codeHash}__${sanitizeId(user.uid)}`;
  const redemptionDocPath = `gift_code_redemptions/${redemptionId}`;
  const subDocPath = `users/${user.uid}/private/subscription`;
  const entDocPath = `users/${user.uid}/private/entitlement`;
  const profileDocPath = `users/${user.uid}/private/profile`;
  const dirDocPath = `nova_users/${user.uid}`;

  for (let attempt = 0; attempt < MAX_TX_ATTEMPTS; attempt++) {
    const { ctx, transaction } = await firestoreBeginTransaction(env);
    let committed = false;

    try {
      const now = Date.now();
      const [
        codeEntry,
        existingRedemption,
        subEntry,
        entEntry,
        profileEntry,
        dirEntry,
      ] = await Promise.all([
        firestoreGetDocInTx<GiftCodeDoc>(ctx, transaction, codeDocPath),
        firestoreGetDocInTx<GiftCodeRedemptionDoc>(ctx, transaction, redemptionDocPath),
        firestoreGetDocInTx<SubscriptionRecordDoc>(ctx, transaction, subDocPath),
        firestoreGetDocInTx<AndroidEntitlementDoc>(ctx, transaction, entDocPath),
        firestoreGetDocInTx<{ email?: string; displayName?: string; photoUrl?: string }>(
          ctx,
          transaction,
          profileDocPath
        ),
        firestoreGetDocInTx<UserDirectoryRecord>(ctx, transaction, dirDocPath),
      ]);

      if (!codeEntry) {
        throw new GiftCodeError("This gift code is invalid or does not exist.", 404, "INVALID_CODE");
      }

      const codeDoc = codeEntry.data;
      if (codeDoc.revoked) {
        throw new GiftCodeError("This gift code has been revoked.", 409, "CODE_REVOKED");
      }
      if (codeDoc.expiresAtEpochMs && codeDoc.expiresAtEpochMs > 0 && now > codeDoc.expiresAtEpochMs) {
        throw new GiftCodeError("This gift code has expired.", 409, "CODE_EXPIRED");
      }
      if (codeDoc.assignedUid && codeDoc.assignedUid !== user.uid) {
        throw new GiftCodeError(
          "This gift code is assigned to a different NOVA account.",
          403,
          "CODE_RESTRICTED"
        );
      }
      if (existingRedemption) {
        throw new GiftCodeError(
          "You have already redeemed this gift code.",
          409,
          "ALREADY_REDEEMED"
        );
      }
      const currentUsed = Number(codeDoc.usedRedemptions || 0);
      const maxAllowed = Number(codeDoc.maxRedemptions || 1);
      if (currentUsed >= maxAllowed) {
        throw new GiftCodeError(
          "This gift code has reached its maximum redemption limit.",
          409,
          "CODE_EXHAUSTED"
        );
      }

      const existingSub = subEntry?.data
        ? { ...buildEmptySubscription(user.uid), ...subEntry.data, uid: user.uid }
        : buildEmptySubscription(user.uid);
      const existingEnt = entEntry?.data ?? null;

      if (existingSub.permanent && existingSub.isPro && existingSub.subscriptionStatus !== "revoked") {
        throw new GiftCodeError(
          "Your account already has lifetime Studio PRO access.",
          409,
          "ALREADY_PERMANENT"
        );
      }

      if (isActiveProtectedPayPalSubscription(existingSub, existingEnt, now)) {
        throw new GiftCodeError(
          "Your account already has an active PayPal Studio PRO subscription. Gift codes cannot overwrite active PayPal billing.",
          409,
          "PAYPAL_SUBSCRIPTION_PROTECTED"
        );
      }

      const existingEval = evaluateEffectiveMembership(existingSub, existingEnt, now);
      const previousExpiresAtEpochMs =
        existingEval.isPro &&
        existingSub.expiresAtEpochMs &&
        existingSub.expiresAtEpochMs > now
          ? existingSub.expiresAtEpochMs
          : null;

      const durationMs =
        typeof codeDoc.durationMs === "number" && codeDoc.durationMs > 0
          ? codeDoc.durationMs
          : Math.max(1, Number(codeDoc.durationHours || 24)) * 3_600_000;

      const baseStartMs = previousExpiresAtEpochMs ?? now;
      const rewardExpiresAtEpochMs = Math.round(baseStartMs + durationMs);

      const updatedSub: SubscriptionRecordDoc = {
        ...existingSub,
        uid: user.uid,
        isPro: true,
        plan: "manual",
        productId: "studio_pro_gift",
        provider: "manual",
        subscriptionStatus: "active",
        cancelAtPeriodEnd: false,
        permanent: false,
        activatedAtEpochMs: existingEval.isPro
          ? existingSub.activatedAtEpochMs ?? now
          : now,
        expiresAtEpochMs: rewardExpiresAtEpochMs,
        nextBillingAtEpochMs: null,
        grantedByAdmin: true,
        adminNote: `Gift code (${codeDoc.codeMasked})`,
        updatedAtEpochMs: now,
      };

      const updatedEnt: AndroidEntitlementDoc = {
        uid: user.uid,
        tier: "PREMIUM",
        status: "active",
        productId: "studio_pro_gift",
        expiresAtEpochMs: rewardExpiresAtEpochMs,
        verifiedAtEpochMs: now,
        source: "admin_grant", // Trusted by NOVA MUSIC Android AccountModels.kt
        serverVerified: true,
      };

      const email = (
        user.email ||
        profileEntry?.data?.email ||
        dirEntry?.data?.email ||
        ""
      ).toLowerCase();
      const displayName =
        user.name ||
        profileEntry?.data?.displayName ||
        dirEntry?.data?.displayName ||
        email.split("@")[0] ||
        "NOVA Listener";

      const redemptionDoc: GiftCodeRedemptionDoc = {
        id: redemptionId,
        codeHash,
        codeMasked: codeDoc.codeMasked,
        uid: user.uid,
        email,
        displayName,
        durationHours: codeDoc.durationHours,
        durationLabel: codeDoc.durationLabel,
        previousExpiresAtEpochMs,
        rewardExpiresAtEpochMs,
        redeemedAtEpochMs: now,
        status: "redeemed",
        channel,
      };

      const paymentId = sanitizeId(
        `gift_${now}_${codeHash.slice(0, 10)}_${user.uid.slice(0, 8)}`
      );
      const paymentDoc = {
        id: paymentId,
        uid: user.uid,
        provider: "manual",
        eventType: "GIFT_CODE_REDEEMED",
        paypalSubscriptionId: null,
        transactionId: codeDoc.codeMasked,
        amount: 0,
        currency: "USD",
        status: "redeemed",
        paidAtEpochMs: now,
        codeMasked: codeDoc.codeMasked,
        durationHours: codeDoc.durationHours,
        durationLabel: codeDoc.durationLabel,
        expiresAtEpochMs: rewardExpiresAtEpochMs,
        channel,
        note: `Gift code (${codeDoc.durationLabel})`,
      };

      const updatedDir: UserDirectoryRecord = {
        uid: user.uid,
        email,
        displayName,
        photoUrl: user.picture ?? dirEntry?.data?.photoUrl ?? profileEntry?.data?.photoUrl ?? null,
        isPro: true,
        plan: updatedSub.plan,
        provider: updatedSub.provider,
        subscriptionStatus: "active",
        expiresAtEpochMs: rewardExpiresAtEpochMs,
        permanent: false,
        paypalSubscriptionId: updatedSub.paypalSubscriptionId,
        lastSignInAtEpochMs: dirEntry?.data?.lastSignInAtEpochMs ?? now,
        updatedAtEpochMs: now,
      };

      const writes: FirestoreCommitWrite[] = [
        {
          type: "update",
          docPath: codeDocPath,
          data: {
            usedRedemptions: currentUsed + 1,
            lastRedeemedAtEpochMs: now,
            updatedAtEpochMs: now,
          },
          updateMask: ["usedRedemptions", "lastRedeemedAtEpochMs", "updatedAtEpochMs"],
          currentDocument: codeEntry.updateTime
            ? { updateTime: codeEntry.updateTime }
            : { exists: true },
        },
        {
          type: "update",
          docPath: redemptionDocPath,
          data: redemptionDoc as unknown as Record<string, unknown>,
          currentDocument: { exists: false },
        },
        {
          type: "update",
          docPath: subDocPath,
          data: updatedSub as unknown as Record<string, unknown>,
        },
        {
          type: "update",
          docPath: entDocPath,
          data: updatedEnt as unknown as Record<string, unknown>,
        },
        {
          type: "update",
          docPath: getUserPaymentDocPath(user.uid, paymentId),
          data: paymentDoc,
        },
        {
          type: "update",
          docPath: dirDocPath,
          data: updatedDir as unknown as Record<string, unknown>,
        },
      ];

      await firestoreCommit(ctx, writes, transaction);
      committed = true;

      return {
        redeemed: true,
        isPro: true,
        codeMasked: codeDoc.codeMasked,
        durationLabel: codeDoc.durationLabel,
        durationHours: codeDoc.durationHours,
        rewardExpiresAtEpochMs,
        expiresAtEpochMs: rewardExpiresAtEpochMs,
        redeemedAtEpochMs: now,
        message: `Gift code redeemed! Studio PRO (${codeDoc.durationLabel}) is now active on your account.`,
        subscription: updatedSub,
        entitlement: updatedEnt,
        paymentsEntry: paymentDoc,
      };
    } catch (err) {
      if (!committed) {
        await firestoreRollbackTransaction(ctx, transaction);
      }
      if (err instanceof GiftCodeError) {
        throw err;
      }
      if (
        err instanceof FirestoreHttpError &&
        (err.grpcStatus === "ABORTED" ||
          err.grpcStatus === "FAILED_PRECONDITION" ||
          err.status === 409)
      ) {
        if (attempt < MAX_TX_ATTEMPTS - 1) {
          continue;
        }
        throw new GiftCodeError(
          "This gift code is being redeemed concurrently. Please try again.",
          409,
          "CONFLICT_RETRY"
        );
      }
      throw err;
    }
  }

  throw new GiftCodeError(
    "Unable to complete gift code redemption right now. Please try again.",
    409,
    "CONFLICT_RETRY"
  );
}
