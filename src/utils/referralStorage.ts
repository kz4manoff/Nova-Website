/**
 * Safe client-side persistence for referral codes arriving via `?ref=CODE` links.
 * Survives page navigation, refreshes, WhatsApp/Chrome in-app browser redirects,
 * and Google Sign-In OAuth redirects until attribution succeeds or expires (7 days).
 */
const STORAGE_KEY = "nova_pending_referral_code_v1";
const TTL_MS = 7 * 24 * 60 * 60 * 1000;

interface StoredReferral {
  code: string;
  capturedAtEpochMs: number;
}

export function normalizeClientReferralCode(raw: string | null | undefined): string {
  if (!raw || typeof raw !== "string") return "";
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

export function isLikelyReferralCode(code: string): boolean {
  return /^NOVA-[A-HJ-NP-Z2-9]{6,12}$/.test(code);
}

export function savePendingReferralCode(rawCode: string | null | undefined): string | null {
  const normalized = normalizeClientReferralCode(rawCode);
  if (!normalized || !isLikelyReferralCode(normalized)) return null;

  const payload: StoredReferral = {
    code: normalized,
    capturedAtEpochMs: Date.now(),
  };
  const serialized = JSON.stringify(payload);
  try {
    window.localStorage.setItem(STORAGE_KEY, serialized);
  } catch {
    // Ignore storage quota or private browsing errors
  }
  try {
    window.sessionStorage.setItem(STORAGE_KEY, serialized);
  } catch {
    // Ignore storage errors
  }
  return normalized;
}

export function getPendingReferralCode(): string | null {
  const now = Date.now();
  const readFrom = (storage: Storage | undefined): string | null => {
    if (!storage) return null;
    try {
      const raw = storage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<StoredReferral>;
      if (
        typeof parsed.code !== "string" ||
        typeof parsed.capturedAtEpochMs !== "number"
      ) {
        return null;
      }
      if (now - parsed.capturedAtEpochMs > TTL_MS) {
        storage.removeItem(STORAGE_KEY);
        return null;
      }
      const normalized = normalizeClientReferralCode(parsed.code);
      return isLikelyReferralCode(normalized) ? normalized : null;
    } catch {
      return null;
    }
  };

  try {
    return (
      readFrom(window.sessionStorage) || readFrom(window.localStorage) || null
    );
  } catch {
    return null;
  }
}

export function clearPendingReferralCode(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore
  }
  try {
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore
  }
}

export function captureReferralCodeFromUrl(
  search: string = typeof window !== "undefined" ? window.location.search : ""
): string | null {
  try {
    const params = new URLSearchParams(search);
    const raw = params.get("ref") || params.get("referralCode") || params.get("invite");
    if (!raw) return null;
    return savePendingReferralCode(raw);
  } catch {
    return null;
  }
}
