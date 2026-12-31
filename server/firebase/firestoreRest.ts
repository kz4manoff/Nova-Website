/**
 * Server-only Cloud Firestore REST v1 client using Web Crypto RS256 OAuth2 token minting.
 * Zero Node-only dependencies — runs identically on Cloudflare Pages Functions and Express.
 *
 * Uses the existing FIREBASE_SERVICE_ACCOUNT_JSON secret. Never import into frontend code.
 */
import {
  inspectFirebaseConfig,
  type ServiceAccountCreds,
} from "../broadcast/fcmClient";
import { resolveProEnvVar, type ProEnv } from "../pro/env";

const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const FIRESTORE_SCOPE = "https://www.googleapis.com/auth/datastore";

let cachedDatastoreToken: {
  cacheKey: string;
  token: string;
  expiresAtMs: number;
} | null = null;

let cachedSigningKey: {
  cacheKey: string;
  key: CryptoKey;
} | null = null;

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

async function getSigningKey(creds: ServiceAccountCreds): Promise<CryptoKey> {
  const cacheKey = `${creds.projectId}:${creds.clientEmail}:${creds.privateKeyPem.length}`;
  if (cachedSigningKey && cachedSigningKey.cacheKey === cacheKey) {
    return cachedSigningKey.key;
  }
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(creds.privateKeyPem),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  cachedSigningKey = { cacheKey, key };
  return key;
}

async function getDatastoreAccessToken(
  creds: ServiceAccountCreds
): Promise<string> {
  const nowMs = Date.now();
  const cacheKey = `${creds.projectId}:${creds.clientEmail}`;
  if (
    cachedDatastoreToken &&
    cachedDatastoreToken.cacheKey === cacheKey &&
    nowMs < cachedDatastoreToken.expiresAtMs - 60_000
  ) {
    return cachedDatastoreToken.token;
  }

  const privateKey = await getSigningKey(creds);
  const nowSec = Math.floor(nowMs / 1000);
  const header = base64UrlEncodeBytes(
    new TextEncoder().encode(JSON.stringify({ alg: "RS256", typ: "JWT" }))
  );
  const claim = base64UrlEncodeBytes(
    new TextEncoder().encode(
      JSON.stringify({
        iss: creds.clientEmail,
        scope: FIRESTORE_SCOPE,
        aud: GOOGLE_TOKEN_URL,
        iat: nowSec,
        exp: nowSec + 3600,
      })
    )
  );
  const unsigned = `${header}.${claim}`;
  const sig = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    privateKey,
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
    const errText = await res.text().catch(() => "");
    throw new Error(
      `Failed to mint Firestore OAuth2 token (HTTP ${res.status}): ${errText.slice(0, 200)}`
    );
  }

  const json = (await res.json()) as {
    access_token?: string;
    expires_in?: number;
  };
  if (!json.access_token) {
    throw new Error("Google OAuth2 response did not include an access_token.");
  }

  cachedDatastoreToken = {
    cacheKey,
    token: json.access_token,
    expiresAtMs: nowMs + (json.expires_in ?? 3600) * 1000,
  };
  return json.access_token;
}

export type FirestoreValue =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { timestampValue: string }
  | { stringValue: string }
  | { arrayValue: { values?: FirestoreValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreValue> } };

export interface FirestoreRawDoc {
  name: string;
  fields?: Record<string, FirestoreValue>;
  createTime?: string;
  updateTime?: string;
}

export function encodeFirestoreValue(value: unknown): FirestoreValue {
  if (value === null || value === undefined) {
    return { nullValue: null };
  }
  if (typeof value === "boolean") {
    return { booleanValue: value };
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      return { doubleValue: 0 };
    }
    if (Number.isInteger(value)) {
      return { integerValue: String(value) };
    }
    return { doubleValue: value };
  }
  if (typeof value === "string") {
    return { stringValue: value };
  }
  if (Array.isArray(value)) {
    return {
      arrayValue: {
        values: value.map((item) => encodeFirestoreValue(item)),
      },
    };
  }
  if (typeof value === "object") {
    const fields: Record<string, FirestoreValue> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      fields[k] = encodeFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(value) };
}

export function decodeFirestoreValue(val: FirestoreValue | undefined): unknown {
  if (!val) return undefined;
  if ("nullValue" in val) return null;
  if ("booleanValue" in val) return val.booleanValue;
  if ("integerValue" in val) return Number(val.integerValue);
  if ("doubleValue" in val) return val.doubleValue;
  if ("timestampValue" in val) return val.timestampValue;
  if ("stringValue" in val) return val.stringValue;
  if ("arrayValue" in val) {
    return (val.arrayValue.values ?? []).map((v) => decodeFirestoreValue(v));
  }
  if ("mapValue" in val) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val.mapValue.fields ?? {})) {
      out[k] = decodeFirestoreValue(v);
    }
    return out;
  }
  return undefined;
}

export function decodeFirestoreFields(
  fields: Record<string, FirestoreValue> | undefined
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!fields) return out;
  for (const [k, v] of Object.entries(fields)) {
    out[k] = decodeFirestoreValue(v);
  }
  return out;
}

export function encodeFirestoreFields(
  data: Record<string, unknown>
): Record<string, FirestoreValue> {
  const fields: Record<string, FirestoreValue> = {};
  for (const [k, v] of Object.entries(data)) {
    if (v === undefined) continue;
    fields[k] = encodeFirestoreValue(v);
  }
  return fields;
}

function extractDocId(name: string): string {
  const idx = name.lastIndexOf("/");
  return idx === -1 ? name : name.slice(idx + 1);
}

export interface FirestoreContext {
  projectId: string;
  databaseId: string;
  documentsRoot: string;
  accessToken: string;
}

export async function getFirestoreContext(
  env: ProEnv | undefined
): Promise<FirestoreContext> {
  const config = inspectFirebaseConfig(env);
  if (!config.configured || !config.credentials) {
    throw new Error(
      config.error ||
        "FIREBASE_SERVICE_ACCOUNT / FIREBASE_SERVICE_ACCOUNT_JSON is not configured for server-side Firestore access."
    );
  }
  const databaseId = resolveProEnvVar(env, "FIRESTORE_DATABASE_ID") || "(default)";
  const accessToken = await getDatastoreAccessToken(config.credentials);
  const documentsRoot = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    config.credentials.projectId
  )}/databases/${encodeURIComponent(databaseId)}/documents`;

  return {
    projectId: config.credentials.projectId,
    databaseId,
    documentsRoot,
    accessToken,
  };
}

function encodeDocPath(path: string): string {
  return path
    .split("/")
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function splitPathSegments(path: string): string[] {
  return path
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Ensures a Firestore document path alternates collection/document segments
 * (strictly even count >= 2) before issuing a REST request.
 */
export function assertValidDocumentPath(docPath: string): string[] {
  const segments = splitPathSegments(docPath);
  if (segments.length < 2 || segments.length % 2 !== 0) {
    throw new Error(
      `Invalid Firestore document path "${docPath}": expected an even number of alternating collection/document segments (got ${segments.length}).`
    );
  }
  return segments;
}

/**
 * Ensures a Firestore collection path alternates collection/document segments
 * ending in a collection (strictly odd count >= 1).
 */
export function assertValidCollectionPath(collectionPath: string): string[] {
  const segments = splitPathSegments(collectionPath);
  if (segments.length < 1 || segments.length % 2 !== 1) {
    throw new Error(
      `Invalid Firestore collection path "${collectionPath}": expected an odd number of alternating collection/document segments (got ${segments.length}).`
    );
  }
  return segments;
}

export async function firestoreGetDoc<T = Record<string, unknown>>(
  env: ProEnv | undefined,
  docPath: string
): Promise<(T & { _id: string }) | null> {
  assertValidDocumentPath(docPath);
  const ctx = await getFirestoreContext(env);
  const res = await fetch(`${ctx.documentsRoot}/${encodeDocPath(docPath)}`, {
    method: "GET",
    headers: { Authorization: `Bearer ${ctx.accessToken}` },
  });

  if (res.status === 404) return null;
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(
      `Firestore GET failed for ${docPath} (HTTP ${res.status}): ${errText.slice(0, 200)}`
    );
  }

  const raw = (await res.json()) as FirestoreRawDoc;
  return {
    ...(decodeFirestoreFields(raw.fields) as T),
    _id: extractDocId(raw.name),
  };
}

export async function firestoreSetDoc(
  env: ProEnv | undefined,
  docPath: string,
  data: Record<string, unknown>
): Promise<void> {
  assertValidDocumentPath(docPath);
  const ctx = await getFirestoreContext(env);
  const res = await fetch(`${ctx.documentsRoot}/${encodeDocPath(docPath)}`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${ctx.accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ fields: encodeFirestoreFields(data) }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(
      `Firestore SET failed for ${docPath} (HTTP ${res.status}): ${errText.slice(0, 200)}`
    );
  }
}

export async function firestorePatchDoc(
  env: ProEnv | undefined,
  docPath: string,
  data: Record<string, unknown>
): Promise<void> {
  assertValidDocumentPath(docPath);
  const ctx = await getFirestoreContext(env);
  const keys = Object.keys(data).filter((k) => data[k] !== undefined);
  if (keys.length === 0) return;

  const maskParams = keys
    .map((k) => `updateMask.fieldPaths=${encodeURIComponent(`\`${k}\``)}`)
    .join("&");

  const res = await fetch(
    `${ctx.documentsRoot}/${encodeDocPath(docPath)}?${maskParams}`,
    {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${ctx.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ fields: encodeFirestoreFields(data) }),
    }
  );

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(
      `Firestore PATCH failed for ${docPath} (HTTP ${res.status}): ${errText.slice(0, 200)}`
    );
  }
}

/**
 * Atomically creates a Firestore document ONLY if it does not already exist.
 * Returns `true` if created, `false` if already existed (HTTP 409 / ALREADY_EXISTS).
 * Used for idempotent PayPal webhook event deduplication.
 */
export async function firestoreCreateIfAbsent(
  env: ProEnv | undefined,
  collectionPath: string,
  documentId: string,
  data: Record<string, unknown>
): Promise<boolean> {
  assertValidCollectionPath(collectionPath);
  const ctx = await getFirestoreContext(env);
  const res = await fetch(
    `${ctx.documentsRoot}/${encodeDocPath(collectionPath)}?documentId=${encodeURIComponent(
      documentId
    )}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${ctx.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ fields: encodeFirestoreFields(data) }),
    }
  );

  if (res.status === 409) return false;
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    if (errText.includes("ALREADY_EXISTS")) return false;
    throw new Error(
      `Firestore CREATE failed for ${collectionPath}/${documentId} (HTTP ${res.status}): ${errText.slice(0, 200)}`
    );
  }
  return true;
}

export async function firestoreDeleteDoc(
  env: ProEnv | undefined,
  docPath: string
): Promise<void> {
  assertValidDocumentPath(docPath);
  const ctx = await getFirestoreContext(env);
  const res = await fetch(`${ctx.documentsRoot}/${encodeDocPath(docPath)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${ctx.accessToken}` },
  });
  if (!res.ok && res.status !== 404) {
    const errText = await res.text().catch(() => "");
    throw new Error(
      `Firestore DELETE failed for ${docPath} (HTTP ${res.status}): ${errText.slice(0, 200)}`
    );
  }
}

export async function firestoreListCollection<T = Record<string, unknown>>(
  env: ProEnv | undefined,
  collectionPath: string,
  options?: { pageSize?: number; orderBy?: string }
): Promise<Array<T & { _id: string }>> {
  assertValidCollectionPath(collectionPath);
  const ctx = await getFirestoreContext(env);
  const params = new URLSearchParams();
  params.set("pageSize", String(Math.min(Math.max(options?.pageSize ?? 50, 1), 200)));
  if (options?.orderBy) {
    params.set("orderBy", options.orderBy);
  }

  const res = await fetch(
    `${ctx.documentsRoot}/${encodeDocPath(collectionPath)}?${params.toString()}`,
    {
      method: "GET",
      headers: { Authorization: `Bearer ${ctx.accessToken}` },
    }
  );

  if (res.status === 404) return [];
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(
      `Firestore LIST failed for ${collectionPath} (HTTP ${res.status}): ${errText.slice(0, 200)}`
    );
  }

  const json = (await res.json()) as { documents?: FirestoreRawDoc[] };
  return (json.documents ?? []).map((doc) => ({
    ...(decodeFirestoreFields(doc.fields) as T),
    _id: extractDocId(doc.name),
  }));
}

export async function firestoreRunStructuredQuery<T = Record<string, unknown>>(
  env: ProEnv | undefined,
  structuredQuery: Record<string, unknown>,
  parentDocPath?: string
): Promise<Array<T & { _id: string }>> {
  const ctx = await getFirestoreContext(env);
  const baseUrl = parentDocPath
    ? `${ctx.documentsRoot}/${encodeDocPath(parentDocPath)}:runQuery`
    : `${ctx.documentsRoot}:runQuery`;

  const res = await fetch(baseUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${ctx.accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ structuredQuery }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(
      `Firestore runQuery failed (HTTP ${res.status}): ${errText.slice(0, 200)}`
    );
  }

  const rows = (await res.json()) as Array<{ document?: FirestoreRawDoc }>;
  const results: Array<T & { _id: string }> = [];
  for (const row of rows) {
    if (row.document) {
      results.push({
        ...(decodeFirestoreFields(row.document.fields) as T),
        _id: extractDocId(row.document.name),
      });
    }
  }
  return results;
}

export class FirestoreHttpError extends Error {
  readonly status: number;
  readonly grpcStatus: string | null;

  constructor(message: string, status: number, grpcStatus: string | null = null) {
    super(message);
    this.name = "FirestoreHttpError";
    this.status = status;
    this.grpcStatus = grpcStatus;
  }
}

export interface FirestorePrecondition {
  exists?: boolean;
  updateTime?: string;
}

export type FirestoreCommitWrite =
  | {
      type: "update";
      docPath: string;
      data: Record<string, unknown>;
      updateMask?: string[];
      currentDocument?: FirestorePrecondition;
    }
  | {
      type: "delete";
      docPath: string;
      currentDocument?: FirestorePrecondition;
    };

function parseFirestoreGrpcStatus(errText: string): string | null {
  try {
    const parsed = JSON.parse(errText) as { error?: { status?: string } };
    return typeof parsed?.error?.status === "string" ? parsed.error.status : null;
  } catch {
    return null;
  }
}

function buildFullDocName(ctx: FirestoreContext, docPath: string): string {
  const segments = assertValidDocumentPath(docPath);
  const prefix = `projects/${ctx.projectId}/databases/${ctx.databaseId}/documents`;
  return `${prefix}/${segments.join("/")}`;
}

export async function firestoreBeginTransaction(
  env: ProEnv | undefined
): Promise<{ ctx: FirestoreContext; transaction: string }> {
  const ctx = await getFirestoreContext(env);
  const res = await fetch(`${ctx.documentsRoot}:beginTransaction`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${ctx.accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      options: {
        readWrite: {},
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new FirestoreHttpError(
      `Firestore beginTransaction failed (HTTP ${res.status}): ${errText.slice(0, 200)}`,
      res.status,
      parseFirestoreGrpcStatus(errText)
    );
  }

  const json = (await res.json()) as { transaction?: string };
  if (!json.transaction) {
    throw new Error("Firestore beginTransaction response missing transaction token.");
  }
  return { ctx, transaction: json.transaction };
}

export async function firestoreRollbackTransaction(
  ctx: FirestoreContext,
  transaction: string
): Promise<void> {
  await fetch(`${ctx.documentsRoot}:rollback`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${ctx.accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ transaction }),
  }).catch(() => undefined);
}

export async function firestoreGetDocInTx<T = Record<string, unknown>>(
  ctx: FirestoreContext,
  transaction: string,
  docPath: string
): Promise<{ data: T & { _id: string }; updateTime?: string } | null> {
  assertValidDocumentPath(docPath);
  const url = `${ctx.documentsRoot}/${encodeDocPath(docPath)}?transaction=${encodeURIComponent(
    transaction
  )}`;
  const res = await fetch(url, {
    method: "GET",
    headers: { Authorization: `Bearer ${ctx.accessToken}` },
  });

  if (res.status === 404) return null;
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new FirestoreHttpError(
      `Firestore transactional GET failed for ${docPath} (HTTP ${res.status}): ${errText.slice(0, 200)}`,
      res.status,
      parseFirestoreGrpcStatus(errText)
    );
  }

  const raw = (await res.json()) as FirestoreRawDoc;
  return {
    data: {
      ...(decodeFirestoreFields(raw.fields) as T),
      _id: extractDocId(raw.name),
    },
    updateTime: raw.updateTime,
  };
}

export async function firestoreCommit(
  ctx: FirestoreContext,
  writes: FirestoreCommitWrite[],
  transaction?: string
): Promise<void> {
  const formattedWrites = writes.map((w) => {
    const name = buildFullDocName(ctx, w.docPath);
    if (w.type === "delete") {
      return {
        delete: name,
        ...(w.currentDocument ? { currentDocument: w.currentDocument } : {}),
      };
    }
    return {
      update: {
        name,
        fields: encodeFirestoreFields(w.data),
      },
      ...(w.updateMask && w.updateMask.length > 0
        ? { updateMask: { fieldPaths: w.updateMask } }
        : {}),
      ...(w.currentDocument ? { currentDocument: w.currentDocument } : {}),
    };
  });

  const body: Record<string, unknown> = { writes: formattedWrites };
  if (transaction) {
    body.transaction = transaction;
  }

  const res = await fetch(`${ctx.documentsRoot}:commit`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${ctx.accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new FirestoreHttpError(
      `Firestore commit failed (HTTP ${res.status}): ${errText.slice(0, 240)}`,
      res.status,
      parseFirestoreGrpcStatus(errText)
    );
  }
}

export async function firestoreRunQueryWithContext<T = Record<string, unknown>>(
  ctx: FirestoreContext,
  structuredQuery: Record<string, unknown>,
  parentDocPath?: string
): Promise<Array<T & { _id: string }>> {
  const baseUrl = parentDocPath
    ? `${ctx.documentsRoot}/${encodeDocPath(parentDocPath)}:runQuery`
    : `${ctx.documentsRoot}:runQuery`;

  const res = await fetch(baseUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${ctx.accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ structuredQuery }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new FirestoreHttpError(
      `Firestore runQuery failed (HTTP ${res.status}): ${errText.slice(0, 200)}`,
      res.status,
      parseFirestoreGrpcStatus(errText)
    );
  }

  const rows = (await res.json()) as Array<{ document?: FirestoreRawDoc }>;
  const results: Array<T & { _id: string }> = [];
  for (const row of rows) {
    if (row.document) {
      results.push({
        ...(decodeFirestoreFields(row.document.fields) as T),
        _id: extractDocId(row.document.name),
      });
    }
  }
  return results;
}

