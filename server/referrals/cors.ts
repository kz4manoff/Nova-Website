/**
 * CORS helper for NOVA MUSIC Referral API endpoints.
 * Restricts browser cross-origin access to official production, preview,
 * and local development origins — never returns wildcard `*` with credentials.
 * Native Android HTTP clients (no Origin header) work without CORS headers.
 */
const ALLOWED_EXACT_ORIGINS = new Set([
  "https://nova-website-1tg.pages.dev",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
]);

function isAllowedOrigin(origin: string): boolean {
  if (!origin) return false;
  if (ALLOWED_EXACT_ORIGINS.has(origin)) return true;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol === "https:") {
      // Allow Cloudflare Pages branch preview URLs strictly for nova-website-1tg
      if (parsed.hostname.endsWith(".nova-website-1tg.pages.dev")) {
        return true;
      }
      // Allow same-origin Google AI Studio preview hostnames during development
      if (parsed.hostname.endsWith(".run.app") && parsed.hostname.startsWith("ais-")) {
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

export function buildReferralCorsHeaders(
  request: Request
): Record<string, string> {
  const origin = request.headers.get("Origin") || "";
  const requestHost = (() => {
    try {
      return new URL(request.url).origin;
    } catch {
      return "";
    }
  })();

  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };

  if (origin && (origin === requestHost || isAllowedOrigin(origin))) {
    headers["Access-Control-Allow-Origin"] = origin;
  }

  return headers;
}

export function handleReferralOptions(request: Request): Response {
  return new Response(null, {
    status: 204,
    headers: buildReferralCorsHeaders(request),
  });
}
