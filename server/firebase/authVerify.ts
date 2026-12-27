/**
 * Server-only Firebase Auth ID Token verifier using Google's public securetoken JWK set
 * and Web Crypto RSASSA-PKCS1-v1_5 verification (zero Node-only dependencies).
 *
 * Strictly validates signature, issuer, audience, expiration, issued-at, and UID format.
 */
import { inspectFirebaseConfig } from "../broadcast/fcmClient";
import { resolveProEnvVar, type ProEnv } from "../pro/env";

const SECURETOKEN_JWK_URL =
  "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";

export interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  name: string;
  picture: string | null;
  signInProvider: string | null;
}

interface JwkKey extends JsonWebKey {
  kid: string;
  alg?: string;
}

let cachedJwks: {
  keys: JwkKey[];
  expiresAtMs: number;
} | null = null;

function base64UrlDecodeToBytes(input: string): Uint8Array<ArrayBuffer> {
  const padded =
    input.replace(/-/g, "+").replace(/_/g, "/") +
    "=".repeat((4 - (input.length % 4)) % 4);
  const binary = atob(padded);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeJwtPart<T>(part: string): T {
  const bytes = base64UrlDecodeToBytes(part);
  return JSON.parse(new TextDecoder().decode(bytes)) as T;
}

async function fetchSecureTokenJwks(forceRefresh = false): Promise<JwkKey[]> {
  const now = Date.now();
  if (!forceRefresh && cachedJwks && now < cachedJwks.expiresAtMs) {
    return cachedJwks.keys;
  }

  const res = await fetch(SECURETOKEN_JWK_URL, { method: "GET" });
  if (!res.ok) {
    throw new Error(
      `Failed to fetch Firebase public verification keys (HTTP ${res.status}).`
    );
  }

  const cacheControl = res.headers.get("cache-control") || "";
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Math.min(Number(maxAgeMatch[1]), 86400) : 3600;

  const data = (await res.json()) as { keys?: JwkKey[] };
  const keys = Array.isArray(data.keys) ? data.keys : [];
  if (keys.length === 0) {
    throw new Error("Google JWK set returned no signing keys.");
  }

  cachedJwks = {
    keys,
    expiresAtMs: now + maxAgeSec * 1000,
  };
  return keys;
}

export function resolveFirebaseProjectId(env: ProEnv | undefined): string | null {
  const config = inspectFirebaseConfig(env);
  if (config.credentials?.projectId) {
    return config.credentials.projectId;
  }
  return (
    resolveProEnvVar(env, "FIREBASE_PROJECT_ID") ||
    resolveProEnvVar(env, "VITE_FIREBASE_PROJECT_ID")
  );
}

export function extractBearerToken(request: Request): string | null {
  const header = request.headers.get("Authorization") || "";
  if (!header.toLowerCase().startsWith("bearer ")) return null;
  const token = header.slice(7).trim();
  return token.length > 0 ? token : null;
}

export function isValidFirebaseUid(uid: string): boolean {
  return /^[a-zA-Z0-9_-]{4,128}$/.test(uid);
}

export async function verifyFirebaseIdToken(
  idToken: string,
  env: ProEnv | undefined
): Promise<VerifiedFirebaseUser> {
  const projectId = resolveFirebaseProjectId(env);
  if (!projectId) {
    throw new Error(
      "Firebase project ID is not configured on the server (set FIREBASE_SERVICE_ACCOUNT or FIREBASE_SERVICE_ACCOUNT_JSON)."
    );
  }

  const parts = idToken.split(".");
  if (parts.length !== 3) {
    throw new Error("Malformed Firebase ID token.");
  }

  let header: { alg?: string; kid?: string; typ?: string };
  let payload: Record<string, unknown>;
  try {
    header = decodeJwtPart(parts[0]);
    payload = decodeJwtPart(parts[1]);
  } catch {
    throw new Error("Invalid Firebase ID token encoding.");
  }

  if (header.alg !== "RS256" || typeof header.kid !== "string" || !header.kid) {
    throw new Error("Unsupported Firebase ID token algorithm or missing key ID.");
  }

  const expectedIssuer = `https://securetoken.google.com/${projectId}`;
  const nowSec = Math.floor(Date.now() / 1000);
  const CLOCK_SKEW_SEC = 30;

  if (payload.aud !== projectId) {
    throw new Error("Firebase ID token audience mismatch.");
  }
  if (payload.iss !== expectedIssuer) {
    throw new Error("Firebase ID token issuer mismatch.");
  }
  if (typeof payload.exp !== "number" || payload.exp <= nowSec - CLOCK_SKEW_SEC) {
    throw new Error("Firebase ID token has expired. Please sign in again.");
  }
  if (typeof payload.iat !== "number" || payload.iat > nowSec + CLOCK_SKEW_SEC) {
    throw new Error("Firebase ID token issued-at timestamp is invalid.");
  }
  if (typeof payload.sub !== "string" || !isValidFirebaseUid(payload.sub)) {
    throw new Error("Firebase ID token subject (UID) is invalid.");
  }
  if (
    typeof payload.auth_time === "number" &&
    payload.auth_time > nowSec + CLOCK_SKEW_SEC
  ) {
    throw new Error("Firebase ID token auth_time is in the future.");
  }

  let jwks = await fetchSecureTokenJwks(false);
  let matchingKey = jwks.find((k) => k.kid === header.kid);
  if (!matchingKey) {
    jwks = await fetchSecureTokenJwks(true);
    matchingKey = jwks.find((k) => k.kid === header.kid);
  }
  if (!matchingKey) {
    throw new Error("No matching Firebase public key found for ID token.");
  }

  const cryptoKey = await crypto.subtle.importKey(
    "jwk",
    matchingKey,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"]
  );

  const signatureBytes = base64UrlDecodeToBytes(parts[2]);
  const signedData = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  const sigValid = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    cryptoKey,
    signatureBytes,
    signedData
  );

  if (!sigValid) {
    throw new Error("Firebase ID token signature verification failed.");
  }

  const firebaseClaims =
    payload.firebase && typeof payload.firebase === "object"
      ? (payload.firebase as { sign_in_provider?: string })
      : undefined;

  return {
    uid: payload.sub,
    email: typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "",
    emailVerified: payload.email_verified === true,
    name: typeof payload.name === "string" ? payload.name.trim() : "",
    picture: typeof payload.picture === "string" ? payload.picture.trim() : null,
    signInProvider:
      typeof firebaseClaims?.sign_in_provider === "string"
        ? firebaseClaims.sign_in_provider
        : null,
  };
}

export async function requireFirebaseAuth(
  request: Request,
  env: ProEnv | undefined
): Promise<
  | { ok: true; user: VerifiedFirebaseUser }
  | { ok: false; status: number; error: string }
> {
  const token = extractBearerToken(request);
  if (!token) {
    return {
      ok: false,
      status: 401,
      error: "Authentication required. Sign in with Google first.",
    };
  }
  try {
    const user = await verifyFirebaseIdToken(token, env);
    return { ok: true, user };
  } catch (err) {
    return {
      ok: false,
      status: 401,
      error:
        err instanceof Error
          ? err.message
          : "Invalid or expired authentication token.",
    };
  }
}
