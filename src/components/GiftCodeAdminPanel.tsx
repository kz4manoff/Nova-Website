import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Ban,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  Gift,
  History,
  RefreshCw,
  Search,
  Share2,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import {
  adminCreateGiftCode,
  adminGetGiftCodeDetail,
  adminListGiftCodes,
  adminRevokeGiftCode,
  adminSearchProUsers,
  type AdminUserSummary,
  type GiftCodeCustomUnit,
  type GiftCodeDurationPreset,
  type GiftCodeRecord,
  type GiftCodeRedemptionRecord,
  type GiftCodeStats,
  type GiftCodeStatus,
  type GiftCodeUsageType,
} from "../services/proService";

const DURATION_PRESETS: Array<{
  key: GiftCodeDurationPreset;
  label: string;
}> = [
  { key: "24h", label: "24 hours" },
  { key: "3d", label: "3 days" },
  { key: "7d", label: "7 days" },
  { key: "14d", label: "14 days" },
  { key: "30d", label: "30 days" },
  { key: "90d", label: "90 days" },
  { key: "180d", label: "180 days" },
  { key: "365d", label: "365 days" },
  { key: "custom", label: "Custom duration" },
];

const STATUS_FILTERS: Array<{ key: GiftCodeStatus | "all"; label: string }> = [
  { key: "all", label: "All" },
  { key: "active", label: "Active" },
  { key: "expired", label: "Expired" },
  { key: "fully_redeemed", label: "Fully Redeemed" },
  { key: "revoked", label: "Revoked" },
];

function formatDateTime(epochMs: number | null | undefined): string {
  if (!epochMs || epochMs <= 0) return "—";
  try {
    return new Date(epochMs).toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "—";
  }
}

function formatDateOnly(epochMs: number | null | undefined): string {
  if (!epochMs || epochMs <= 0) return "Never";
  try {
    return new Date(epochMs).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return "Never";
  }
}

function getStatusBadge(status: GiftCodeStatus): {
  label: string;
  classes: string;
} {
  switch (status) {
    case "active":
      return {
        label: "Active",
        classes: "bg-emerald-500/15 border-emerald-400/30 text-emerald-200",
      };
    case "expired":
      return {
        label: "Expired",
        classes: "bg-amber-500/15 border-amber-400/30 text-amber-200",
      };
    case "fully_redeemed":
      return {
        label: "Fully Redeemed",
        classes: "bg-sky-500/15 border-sky-400/30 text-sky-200",
      };
    case "revoked":
    default:
      return {
        label: "Revoked",
        classes: "bg-red-500/15 border-red-400/30 text-red-200",
      };
  }
}

export const GiftCodeAdminPanel: React.FC = () => {
  // List & filter state
  const [codes, setCodes] = useState<GiftCodeRecord[]>([]);
  const [stats, setStats] = useState<GiftCodeStats>({
    total: 0,
    active: 0,
    expired: 0,
    fullyRedeemed: 0,
    revoked: 0,
    totalRedemptions: 0,
  });
  const [encryptionConfigured, setEncryptionConfigured] = useState(true);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<GiftCodeStatus | "all">("all");

  // Create form state
  const [mode, setMode] = useState<"random" | "custom">("random");
  const [customCode, setCustomCode] = useState("");
  const [durationPreset, setDurationPreset] =
    useState<GiftCodeDurationPreset>("30d");
  const [customDurationValue, setCustomDurationValue] = useState("48");
  const [customDurationUnit, setCustomDurationUnit] =
    useState<GiftCodeCustomUnit>("hours");
  const [usageType, setUsageType] = useState<GiftCodeUsageType>("single");
  const [maxRedemptions, setMaxRedemptions] = useState("10");
  const [expiresAtInput, setExpiresAtInput] = useState("");
  const [description, setDescription] = useState("");

  // Optional recipient user search & restriction
  const [recipientSearch, setRecipientSearch] = useState("");
  const [recipientResults, setRecipientResults] = useState<AdminUserSummary[]>([]);
  const [searchingRecipients, setSearchingRecipients] = useState(false);
  const [assignedUser, setAssignedUser] = useState<{
    uid: string;
    email?: string;
    displayName?: string;
  } | null>(null);
  const [manualUidInput, setManualUidInput] = useState("");

  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [createdResult, setCreatedResult] = useState<{
    plainCode: string;
    giftCode: GiftCodeRecord;
    encryptedCopyStored: boolean;
  } | null>(null);

  // Copy / share feedback
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);

  // Details & redemption history modal
  const [selectedCodeId, setSelectedCodeId] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailData, setDetailData] = useState<{
    giftCode: GiftCodeRecord;
    redemptions: GiftCodeRedemptionRecord[];
  } | null>(null);

  // Revoke confirmation modal
  const [revokeTarget, setRevokeTarget] = useState<GiftCodeRecord | null>(null);
  const [revokeReason, setRevokeReason] = useState("");
  const [revoking, setRevoking] = useState(false);
  const [actionToast, setActionToast] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const loadCodes = useCallback(async () => {
    setLoading(true);
    setListError(null);
    try {
      const res = await adminListGiftCodes({
        query: searchQuery,
        status: statusFilter,
      });
      setCodes(res.codes);
      setStats(res.stats);
      setEncryptionConfigured(res.encryptionConfigured);
    } catch (err) {
      setListError(
        err instanceof Error ? err.message : "Unable to load gift codes."
      );
    } finally {
      setLoading(false);
    }
  }, [searchQuery, statusFilter]);

  useEffect(() => {
    void loadCodes();
  }, [loadCodes]);

  // Brief toast auto-clear
  useEffect(() => {
    if (!actionToast) return;
    const t = setTimeout(() => setActionToast(null), 5000);
    return () => clearTimeout(t);
  }, [actionToast]);

  const minExpiryInput = useMemo(() => {
    const dt = new Date(Date.now() + 10 * 60_000);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(
      dt.getHours()
    )}:${pad(dt.getMinutes())}`;
  }, []);

  const handleCopy = async (text: string, idKey: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(idKey);
      setTimeout(() => setCopiedId((curr) => (curr === idKey ? null : curr)), 2000);
    } catch {
      setActionToast({
        type: "error",
        text: "Clipboard access denied. Please copy the code manually.",
      });
    }
  };

  const handleShare = async (
    code: string,
    durationLabel: string,
    assignedEmail?: string | null
  ) => {
    const shareText = `You received a NOVA MUSIC Studio PRO gift code (${durationLabel})!\n\nCode: ${code}\n\nOpen the NOVA MUSIC app → Redeem Code${
      assignedEmail ? ` (for ${assignedEmail})` : ""
    }.`;

    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: "NOVA MUSIC Studio PRO Gift Code",
          text: shareText,
        });
        setShareFeedback("Shared successfully.");
        setTimeout(() => setShareFeedback(null), 2500);
        return;
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError") return;
      }
    }

    await handleCopy(shareText, "share-fallback");
    setShareFeedback("Share message copied to clipboard.");
    setTimeout(() => setShareFeedback(null), 2500);
  };

  const handleSearchRecipients = async () => {
    const q = recipientSearch.trim();
    if (!q) {
      setRecipientResults([]);
      return;
    }
    setSearchingRecipients(true);
    setFormError(null);
    try {
      const res = await adminSearchProUsers(q);
      setRecipientResults(res.users.slice(0, 8));
      if (res.users.length === 0) {
        setFormError("No matching user found. You can also paste a Firebase UID directly.");
      }
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Failed to search users."
      );
    } finally {
      setSearchingRecipients(false);
    }
  };

  const handleApplyManualUid = () => {
    const cleaned = manualUidInput.trim();
    if (!/^[a-zA-Z0-9_-]{6,128}$/.test(cleaned)) {
      setFormError("Please enter a valid Firebase UID (6–128 alphanumeric chars, _ or -).");
      return;
    }
    setAssignedUser({ uid: cleaned });
    setManualUidInput("");
    setRecipientResults([]);
    setFormError(null);
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setCreatedResult(null);

    if (mode === "custom" && !customCode.trim()) {
      setFormError("Enter a custom gift code or switch to auto-generate.");
      return;
    }

    const parsedMax = usageType === "single" ? 1 : Number(maxRedemptions);
    if (usageType === "multi" && (!Number.isInteger(parsedMax) || parsedMax < 1)) {
      setFormError("Maximum redemptions must be a whole number of at least 1.");
      return;
    }

    let expiresAtIso: string | null = null;
    if (expiresAtInput) {
      const parsedMs = Date.parse(expiresAtInput);
      if (!Number.isFinite(parsedMs) || parsedMs <= Date.now()) {
        setFormError("Expiration date must be in the future.");
        return;
      }
      expiresAtIso = new Date(parsedMs).toISOString();
    }

    setCreating(true);
    try {
      const result = await adminCreateGiftCode({
        mode,
        customCode: mode === "custom" ? customCode.trim() : undefined,
        durationPreset,
        customDurationValue:
          durationPreset === "custom" ? Number(customDurationValue) : undefined,
        customDurationUnit:
          durationPreset === "custom" ? customDurationUnit : undefined,
        usageType,
        maxRedemptions: parsedMax,
        expiresAt: expiresAtIso,
        assignedUid: assignedUser?.uid || null,
        description: description.trim() || undefined,
      });

      setCreatedResult(result);
      setCustomCode("");
      setDescription("");
      setExpiresAtInput("");
      setActionToast({
        type: "success",
        text: `Gift code created (${result.giftCode.durationLabel}).`,
      });
      await loadCodes();
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Failed to create gift code."
      );
    } finally {
      setCreating(false);
    }
  };

  const openDetails = async (codeId: string) => {
    setSelectedCodeId(codeId);
    setDetailLoading(true);
    setDetailError(null);
    setDetailData(null);
    try {
      const res = await adminGetGiftCodeDetail(codeId);
      setDetailData(res);
    } catch (err) {
      setDetailError(
        err instanceof Error ? err.message : "Failed to load gift code details."
      );
    } finally {
      setDetailLoading(false);
    }
  };

  const handleConfirmRevoke = async () => {
    if (!revokeTarget) return;
    setRevoking(true);
    try {
      const res = await adminRevokeGiftCode(revokeTarget.id, revokeReason);
      setActionToast({
        type: "success",
        text: `Revoked ${res.giftCode.codeMasked}.`,
      });
      setRevokeTarget(null);
      setRevokeReason("");
      await loadCodes();
      if (selectedCodeId === res.giftCode.id) {
        void openDetails(res.giftCode.id);
      }
    } catch (err) {
      setActionToast({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to revoke gift code.",
      });
    } finally {
      setRevoking(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Header & Summary Metrics */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <div className="rounded-2xl bg-white/[0.04] border border-white/[0.09] p-4 space-y-1">
          <p className="text-[11px] uppercase tracking-wider text-zinc-500 font-semibold">
            Total Codes
          </p>
          <p className="text-2xl font-display font-semibold text-white">
            {stats.total}
          </p>
        </div>
        <div className="rounded-2xl bg-white/[0.04] border border-emerald-400/20 p-4 space-y-1">
          <p className="text-[11px] uppercase tracking-wider text-emerald-300/80 font-semibold">
            Active
          </p>
          <p className="text-2xl font-display font-semibold text-emerald-200">
            {stats.active}
          </p>
        </div>
        <div className="rounded-2xl bg-white/[0.04] border border-sky-400/20 p-4 space-y-1">
          <p className="text-[11px] uppercase tracking-wider text-sky-300/80 font-semibold">
            Redemptions
          </p>
          <p className="text-2xl font-display font-semibold text-sky-200">
            {stats.totalRedemptions}
          </p>
        </div>
        <div className="rounded-2xl bg-white/[0.04] border border-amber-400/20 p-4 space-y-1">
          <p className="text-[11px] uppercase tracking-wider text-amber-300/80 font-semibold">
            Expired
          </p>
          <p className="text-2xl font-display font-semibold text-amber-200">
            {stats.expired}
          </p>
        </div>
        <div className="rounded-2xl bg-white/[0.04] border border-red-400/20 p-4 space-y-1">
          <p className="text-[11px] uppercase tracking-wider text-red-300/80 font-semibold">
            Revoked
          </p>
          <p className="text-2xl font-display font-semibold text-red-200">
            {stats.revoked}
          </p>
        </div>
      </div>

      {/* Toast Feedback */}
      {actionToast && (
        <div
          role={actionToast.type === "error" ? "alert" : "status"}
          className={`rounded-2xl border px-4 py-3 flex items-center gap-3 text-xs font-medium ${
            actionToast.type === "success"
              ? "bg-emerald-500/10 border-emerald-400/30 text-emerald-100"
              : "bg-red-500/10 border-red-400/30 text-red-100"
          }`}
        >
          {actionToast.type === "success" ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 text-red-300 shrink-0" />
          )}
          <span className="flex-1">{actionToast.text}</span>
          <button
            type="button"
            onClick={() => setActionToast(null)}
            aria-label="Dismiss message"
            className="text-zinc-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Newly Created Code Spotlight */}
      {createdResult && (
        <div className="rounded-3xl bg-emerald-500/10 border border-emerald-400/35 p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-300 uppercase tracking-wider">
                <Sparkles className="w-3.5 h-3.5" />
                <span>Gift Code Created</span>
              </div>
              <p className="font-mono text-2xl sm:text-3xl font-bold text-white tracking-wider break-all">
                {createdResult.plainCode}
              </p>
              <p className="text-xs text-emerald-100/80">
                Duration:{" "}
                <strong className="text-white">
                  {createdResult.giftCode.durationLabel}
                </strong>{" "}
                · Limit:{" "}
                <strong className="text-white">
                  {createdResult.giftCode.maxRedemptions}{" "}
                  {createdResult.giftCode.maxRedemptions === 1
                    ? "redemption"
                    : "redemptions"}
                </strong>
                {createdResult.giftCode.assignedUid && (
                  <>
                    {" "}
                    · Assigned to:{" "}
                    <strong className="text-white font-mono">
                      {createdResult.giftCode.assignedEmail ||
                        createdResult.giftCode.assignedUid}
                    </strong>
                  </>
                )}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  void handleCopy(createdResult.plainCode, "created-code")
                }
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white text-zinc-950 text-xs font-semibold hover:bg-zinc-200 transition-colors"
              >
                {copiedId === "created-code" ? (
                  <Check className="w-3.5 h-3.5 text-emerald-700" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedId === "created-code" ? "Copied" : "Copy Code"}</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  void handleShare(
                    createdResult.plainCode,
                    createdResult.giftCode.durationLabel,
                    createdResult.giftCode.assignedEmail
                  )
                }
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/20 text-white text-xs font-semibold transition-colors"
              >
                <Share2 className="w-3.5 h-3.5" />
                <span>Share</span>
              </button>
              <button
                type="button"
                onClick={() => setCreatedResult(null)}
                aria-label="Close created code banner"
                className="p-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-zinc-300"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
          {!createdResult.encryptedCopyStored && (
            <p className="text-[11px] text-amber-200">
              Save this code now. Plaintext codes are never stored in Firestore,
              and no encryption key is currently set for admin-copy recovery.
            </p>
          )}
          {shareFeedback && (
            <p className="text-[11px] text-emerald-200">{shareFeedback}</p>
          )}
        </div>
      )}

      {/* Create Gift Code Card */}
      <form
        onSubmit={(e) => void handleCreateSubmit(e)}
        className="rounded-3xl bg-white/[0.04] border border-white/[0.09] p-6 sm:p-8 space-y-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] pb-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-red-400">
              <Gift className="w-4 h-4" />
              <span>Create Studio PRO Gift Code</span>
            </div>
            <p className="text-xs text-zinc-400">
              Codes are hashed with SHA-256 on the server and redeemable via both
              the website and the Android app&apos;s Redeem Code section.
            </p>
          </div>
          <div className="inline-flex items-center gap-1.5 text-[11px] text-emerald-300 bg-emerald-500/10 border border-emerald-400/20 px-3 py-1.5 rounded-xl">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Server-Verified Atomic Redemption</span>
          </div>
        </div>

        {/* Code Mode + Input */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="space-y-3">
            <label className="block text-xs font-semibold text-zinc-200">
              Code Generation Mode
            </label>
            <div className="inline-flex p-1 rounded-xl bg-black/40 border border-white/10">
              <button
                type="button"
                onClick={() => setMode("random")}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
                  mode === "random"
                    ? "bg-[#e50914] text-white"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                Auto-Generate Random
              </button>
              <button
                type="button"
                onClick={() => setMode("custom")}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
                  mode === "custom"
                    ? "bg-[#e50914] text-white"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                Custom Code
              </button>
            </div>
            {mode === "custom" ? (
              <div className="space-y-1.5">
                <input
                  type="text"
                  value={customCode}
                  onChange={(e) => setCustomCode(e.target.value.toUpperCase())}
                  placeholder="e.g. NOVA-SUMMER-2026"
                  maxLength={32}
                  className="w-full px-4 py-2.5 rounded-xl bg-black/50 border border-white/15 text-sm font-mono text-white placeholder-zinc-500 focus:outline-none focus:border-red-500/70"
                />
                <p className="text-[11px] text-zinc-500">
                  6–32 characters, uppercase letters, numbers, and hyphens only.
                </p>
              </div>
            ) : (
              <p className="text-xs text-zinc-400 leading-relaxed">
                Generates a cryptographically random code in{" "}
                <span className="font-mono text-zinc-200">NOVA-XXXX-XXXX-XXXX</span>{" "}
                format when submitted.
              </p>
            )}
          </div>

          {/* PRO Duration */}
          <div className="space-y-3">
            <label
              htmlFor="gift-duration"
              className="block text-xs font-semibold text-zinc-200"
            >
              Studio PRO Duration
            </label>
            <select
              id="gift-duration"
              value={durationPreset}
              onChange={(e) =>
                setDurationPreset(e.target.value as GiftCodeDurationPreset)
              }
              className="w-full px-4 py-2.5 rounded-xl bg-black/50 border border-white/15 text-sm text-white focus:outline-none focus:border-red-500/70"
            >
              {DURATION_PRESETS.map((opt) => (
                <option key={opt.key} value={opt.key} className="bg-zinc-950">
                  {opt.label}
                </option>
              ))}
            </select>

            {durationPreset === "custom" && (
              <div className="flex items-center gap-3">
                <input
                  type="number"
                  min={1}
                  max={customDurationUnit === "hours" ? 87600 : 3650}
                  value={customDurationValue}
                  onChange={(e) => setCustomDurationValue(e.target.value)}
                  className="w-32 px-4 py-2 rounded-xl bg-black/50 border border-white/15 text-sm text-white focus:outline-none focus:border-red-500/70"
                />
                <select
                  value={customDurationUnit}
                  onChange={(e) =>
                    setCustomDurationUnit(e.target.value as GiftCodeCustomUnit)
                  }
                  className="px-4 py-2 rounded-xl bg-black/50 border border-white/15 text-sm text-white focus:outline-none focus:border-red-500/70"
                >
                  <option value="hours" className="bg-zinc-950">
                    Hours
                  </option>
                  <option value="days" className="bg-zinc-950">
                    Days
                  </option>
                </select>
              </div>
            )}
          </div>
        </div>

        {/* Usage Limit & Expiration */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-zinc-200">
              Usage Type
            </label>
            <div className="inline-flex w-full p-1 rounded-xl bg-black/40 border border-white/10">
              <button
                type="button"
                onClick={() => setUsageType("single")}
                className={`flex-1 py-2 rounded-lg text-xs font-semibold transition-colors ${
                  usageType === "single"
                    ? "bg-white text-zinc-950"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                Single-Use
              </button>
              <button
                type="button"
                onClick={() => setUsageType("multi")}
                className={`flex-1 py-2 rounded-lg text-xs font-semibold transition-colors ${
                  usageType === "multi"
                    ? "bg-white text-zinc-950"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                Multi-Use
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <label
              htmlFor="gift-max-redemptions"
              className="block text-xs font-semibold text-zinc-200"
            >
              Max Redemptions
            </label>
            <input
              id="gift-max-redemptions"
              type="number"
              min={1}
              max={100000}
              disabled={usageType === "single"}
              value={usageType === "single" ? "1" : maxRedemptions}
              onChange={(e) => setMaxRedemptions(e.target.value)}
              className="w-full px-4 py-2.5 rounded-xl bg-black/50 border border-white/15 text-sm text-white disabled:opacity-50 focus:outline-none focus:border-red-500/70"
            />
          </div>

          <div className="space-y-2">
            <label
              htmlFor="gift-expiry"
              className="block text-xs font-semibold text-zinc-200"
            >
              Code Expiration Date (Optional)
            </label>
            <input
              id="gift-expiry"
              type="datetime-local"
              min={minExpiryInput}
              value={expiresAtInput}
              onChange={(e) => setExpiresAtInput(e.target.value)}
              className="w-full px-4 py-2.5 rounded-xl bg-black/50 border border-white/15 text-sm text-white focus:outline-none focus:border-red-500/70"
            />
          </div>
        </div>

        {/* Assign to Specific User (Optional) */}
        <div className="rounded-2xl bg-black/30 border border-white/[0.07] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
              <UserCheck className="w-4 h-4 text-sky-300" />
              <span>Assign to Specific User (Optional)</span>
            </div>
            {assignedUser && (
              <button
                type="button"
                onClick={() => setAssignedUser(null)}
                className="inline-flex items-center gap-1 text-[11px] text-red-300 hover:text-red-200"
              >
                <X className="w-3.5 h-3.5" />
                <span>Clear restriction</span>
              </button>
            )}
          </div>

          {assignedUser ? (
            <div className="flex flex-wrap items-center gap-3 px-4 py-3 rounded-xl bg-sky-500/10 border border-sky-400/25 text-xs">
              <UserCheck className="w-4 h-4 text-sky-300 shrink-0" />
              <div className="space-y-0.5">
                <p className="font-semibold text-white">
                  {assignedUser.displayName || "Assigned User"}
                  {assignedUser.email ? ` · ${assignedUser.email}` : ""}
                </p>
                <p className="font-mono text-[11px] text-sky-200">
                  UID: {assignedUser.uid}
                </p>
              </div>
              <span className="ml-auto text-[11px] text-sky-200/80">
                Only this UID can redeem this code
              </span>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={recipientSearch}
                    onChange={(e) => setRecipientSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void handleSearchRecipients();
                      }
                    }}
                    placeholder="Search user by email or Firebase UID..."
                    className="flex-1 min-w-0 px-3.5 py-2 rounded-xl bg-black/50 border border-white/15 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-sky-400/60"
                  />
                  <button
                    type="button"
                    onClick={() => void handleSearchRecipients()}
                    disabled={searchingRecipients}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold text-white shrink-0 disabled:opacity-60"
                  >
                    <Search className="w-3.5 h-3.5" />
                    <span>{searchingRecipients ? "..." : "Find"}</span>
                  </button>
                </div>

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={manualUidInput}
                    onChange={(e) => setManualUidInput(e.target.value)}
                    placeholder="Or paste Firebase UID directly..."
                    className="flex-1 min-w-0 px-3.5 py-2 rounded-xl bg-black/50 border border-white/15 text-xs font-mono text-white placeholder-zinc-500 focus:outline-none focus:border-sky-400/60"
                  />
                  <button
                    type="button"
                    onClick={handleApplyManualUid}
                    className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold text-white shrink-0"
                  >
                    Restrict
                  </button>
                </div>
              </div>

              {recipientResults.length > 0 && (
                <div className="rounded-xl border border-white/10 divide-y divide-white/[0.06] bg-black/60 max-h-48 overflow-y-auto">
                  {recipientResults.map((u) => (
                    <button
                      key={u.uid}
                      type="button"
                      onClick={() => {
                        setAssignedUser({
                          uid: u.uid,
                          email: u.email,
                          displayName: u.displayName,
                        });
                        setRecipientResults([]);
                      }}
                      className="w-full px-4 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-white/[0.06] transition-colors"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-white truncate">
                          {u.displayName || "NOVA Listener"}{" "}
                          <span className="font-normal text-zinc-400">
                            {u.email}
                          </span>
                        </p>
                        <p className="text-[11px] font-mono text-zinc-500 truncate">
                          {u.uid}
                        </p>
                      </div>
                      <span className="text-[11px] font-semibold text-sky-300 shrink-0">
                        Select
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Description + Submit */}
        <div className="space-y-4">
          <div className="space-y-2">
            <label
              htmlFor="gift-description"
              className="block text-xs font-semibold text-zinc-200"
            >
              Description / Campaign Note (Optional)
            </label>
            <input
              id="gift-description"
              type="text"
              maxLength={240}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g. Launch giveaway winner, support compensation, VIP invite..."
              className="w-full px-4 py-2.5 rounded-xl bg-black/50 border border-white/15 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-red-500/70"
            />
          </div>

          {formError && (
            <div
              role="alert"
              className="rounded-xl bg-red-500/10 border border-red-400/30 px-4 py-3 flex items-center gap-2.5 text-xs text-red-200"
            >
              <AlertCircle className="w-4 h-4 text-red-300 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
            <p className="text-[11px] text-zinc-500">
              {encryptionConfigured
                ? "Encrypted admin copy enabled so you can copy/share active codes from the table."
                : "Tip: Set GIFT_CODE_ENCRYPTION_KEY or NOVA_BROADCAST_SESSION_SECRET to enable copying codes later from the table."}
            </p>
            <button
              type="submit"
              disabled={creating}
              className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-[#e50914] hover:bg-red-600 text-white text-sm font-semibold transition-colors disabled:opacity-60"
            >
              <Gift className="w-4 h-4" />
              <span>{creating ? "Creating..." : "Create Gift Code"}</span>
            </button>
          </div>
        </div>
      </form>

      {/* Management Table */}
      <div className="rounded-3xl bg-white/[0.04] border border-white/[0.09] p-6 sm:p-8 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-display text-xl font-semibold text-white">
              Gift Code Management
            </h2>
            <p className="text-xs text-zinc-400">
              Search, inspect redemption history, copy active codes, or revoke
              access immediately.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadCodes()}
            disabled={loading}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.13] border border-white/15 text-xs font-medium text-white disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        </div>

        {/* Search & Filter Controls */}
        <div className="flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search code, email, UID, duration, or description..."
              className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-black/50 border border-white/15 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-red-500/70"
            />
          </div>
          <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl bg-black/40 border border-white/10">
            {STATUS_FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => setStatusFilter(f.key)}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap ${
                  statusFilter === f.key
                    ? "bg-white text-zinc-950"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {listError && (
          <div
            role="alert"
            className="rounded-2xl bg-red-500/10 border border-red-400/30 p-4 flex items-center gap-3 text-xs text-red-200"
          >
            <AlertCircle className="w-4 h-4 text-red-300 shrink-0" />
            <span>{listError}</span>
          </div>
        )}

        {loading && codes.length === 0 ? (
          <div className="py-14 text-center text-xs text-zinc-400">
            Loading gift codes...
          </div>
        ) : codes.length === 0 ? (
          <div className="py-14 text-center space-y-2 border border-dashed border-white/10 rounded-2xl">
            <Gift className="w-7 h-7 text-zinc-600 mx-auto" />
            <p className="text-sm font-medium text-zinc-300">
              No gift codes found
            </p>
            <p className="text-xs text-zinc-500">
              Create your first Studio PRO gift code above or adjust your filter.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto -mx-2 px-2">
            <table className="w-full text-left border-collapse min-w-[820px]">
              <thead>
                <tr className="border-b border-white/[0.08] text-[11px] uppercase tracking-wider text-zinc-500">
                  <th className="py-3 pr-4 font-semibold">Code</th>
                  <th className="py-3 px-3 font-semibold">Duration</th>
                  <th className="py-3 px-3 font-semibold">Created</th>
                  <th className="py-3 px-3 font-semibold">Expires</th>
                  <th className="py-3 px-3 font-semibold">Usage</th>
                  <th className="py-3 px-3 font-semibold">Assigned User</th>
                  <th className="py-3 px-3 font-semibold">Status</th>
                  <th className="py-3 pl-3 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06] text-xs">
                {codes.map((item) => {
                  const badge = getStatusBadge(item.status);
                  const displayValue = item.codeCopyable || item.codeMasked;
                  return (
                    <tr
                      key={item.id}
                      className="hover:bg-white/[0.03] transition-colors"
                    >
                      <td className="py-3.5 pr-4 align-top">
                        <p className="font-mono font-semibold text-white">
                          {item.codeMasked}
                        </p>
                        {item.description && (
                          <p className="text-[11px] text-zinc-500 truncate max-w-[200px] mt-0.5">
                            {item.description}
                          </p>
                        )}
                      </td>
                      <td className="py-3.5 px-3 align-top text-zinc-200 whitespace-nowrap">
                        {item.durationLabel}
                      </td>
                      <td className="py-3.5 px-3 align-top text-zinc-400 whitespace-nowrap">
                        {formatDateOnly(item.createdAtEpochMs)}
                      </td>
                      <td className="py-3.5 px-3 align-top text-zinc-400 whitespace-nowrap">
                        {formatDateOnly(item.expiresAtEpochMs)}
                      </td>
                      <td className="py-3.5 px-3 align-top whitespace-nowrap">
                        <span className="font-mono font-semibold text-white">
                          {item.usedRedemptions} / {item.maxRedemptions}
                        </span>
                        <span className="block text-[10px] text-zinc-500">
                          {item.usageType === "single" ? "Single-use" : "Multi-use"}
                        </span>
                      </td>
                      <td className="py-3.5 px-3 align-top">
                        {item.assignedUid ? (
                          <div className="max-w-[170px]">
                            <p className="text-sky-200 truncate">
                              {item.assignedEmail ||
                                item.assignedDisplayName ||
                                "Restricted UID"}
                            </p>
                            <p className="font-mono text-[10px] text-zinc-500 truncate">
                              {item.assignedUid}
                            </p>
                          </div>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-zinc-500">
                            <Users className="w-3 h-3" />
                            <span>Anyone</span>
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-3 align-top">
                        <span
                          className={`inline-flex items-center px-2.5 py-1 rounded-lg border text-[11px] font-semibold whitespace-nowrap ${badge.classes}`}
                        >
                          {badge.label}
                        </span>
                      </td>
                      <td className="py-3.5 pl-3 align-top text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void openDetails(item.id)}
                            title="View details & redemption history"
                            className="p-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-zinc-200"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          {item.canCopy && item.codeCopyable && (
                            <button
                              type="button"
                              onClick={() => void handleCopy(displayValue, item.id)}
                              title="Copy code"
                              className="p-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-zinc-200"
                            >
                              {copiedId === item.id ? (
                                <Check className="w-3.5 h-3.5 text-emerald-300" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                          )}
                          {!item.revoked && (
                            <button
                              type="button"
                              onClick={() => {
                                setRevokeTarget(item);
                                setRevokeReason("");
                              }}
                              title="Revoke code"
                              className="p-2 rounded-lg bg-red-500/10 hover:bg-red-500/20 border border-red-400/25 text-red-200"
                            >
                              <Ban className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Details & Redemption History Modal */}
      {selectedCodeId && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
        >
          <div className="w-full max-w-3xl max-h-[88vh] overflow-y-auto rounded-3xl bg-[#0d0d11] border border-white/15 p-6 sm:p-7 space-y-6">
            <div className="flex items-start justify-between gap-4 border-b border-white/[0.08] pb-4">
              <div className="space-y-1">
                <p className="text-xs font-semibold uppercase tracking-wider text-zinc-400 flex items-center gap-2">
                  <History className="w-3.5 h-3.5 text-red-400" />
                  <span>Gift Code Details &amp; Redemption History</span>
                </p>
                {detailData && (
                  <p className="font-mono text-xl font-bold text-white break-all">
                    {detailData.giftCode.codeCopyable ||
                      detailData.giftCode.codeMasked}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedCodeId(null);
                  setDetailData(null);
                  setDetailError(null);
                }}
                aria-label="Close modal"
                className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-zinc-300"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {detailLoading ? (
              <div className="py-12 text-center text-xs text-zinc-400">
                Loading redemption history...
              </div>
            ) : detailError ? (
              <div className="rounded-xl bg-red-500/10 border border-red-400/30 p-4 text-xs text-red-200">
                {detailError}
              </div>
            ) : (
              detailData && (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <div className="rounded-xl bg-white/[0.04] border border-white/[0.08] p-3">
                      <p className="text-zinc-500 text-[10px] uppercase">Status</p>
                      <p className="font-semibold text-white mt-1 capitalize">
                        {detailData.giftCode.status.replace("_", " ")}
                      </p>
                    </div>
                    <div className="rounded-xl bg-white/[0.04] border border-white/[0.08] p-3">
                      <p className="text-zinc-500 text-[10px] uppercase">Duration</p>
                      <p className="font-semibold text-white mt-1">
                        {detailData.giftCode.durationLabel}
                      </p>
                    </div>
                    <div className="rounded-xl bg-white/[0.04] border border-white/[0.08] p-3">
                      <p className="text-zinc-500 text-[10px] uppercase">Used</p>
                      <p className="font-mono font-semibold text-white mt-1">
                        {detailData.giftCode.usedRedemptions} /{" "}
                        {detailData.giftCode.maxRedemptions}
                      </p>
                    </div>
                    <div className="rounded-xl bg-white/[0.04] border border-white/[0.08] p-3">
                      <p className="text-zinc-500 text-[10px] uppercase">Expires</p>
                      <p className="font-semibold text-white mt-1">
                        {formatDateOnly(detailData.giftCode.expiresAtEpochMs)}
                      </p>
                    </div>
                  </div>

                  {detailData.giftCode.codeCopyable && (
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopy(
                            detailData.giftCode.codeCopyable!,
                            "detail-copy"
                          )
                        }
                        className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white text-zinc-950 text-xs font-semibold hover:bg-zinc-200"
                      >
                        {copiedId === "detail-copy" ? (
                          <Check className="w-3.5 h-3.5 text-emerald-700" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {copiedId === "detail-copy" ? "Copied" : "Copy Code"}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void handleShare(
                            detailData.giftCode.codeCopyable!,
                            detailData.giftCode.durationLabel,
                            detailData.giftCode.assignedEmail
                          )
                        }
                        className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white text-xs font-semibold"
                      >
                        <Share2 className="w-3.5 h-3.5" />
                        <span>Share</span>
                      </button>
                    </div>
                  )}

                  {detailData.giftCode.description && (
                    <p className="text-xs text-zinc-300 bg-white/[0.03] border border-white/[0.07] rounded-xl px-4 py-3">
                      <strong className="text-zinc-400">Note:</strong>{" "}
                      {detailData.giftCode.description}
                    </p>
                  )}

                  {detailData.giftCode.revoked && (
                    <div className="rounded-xl bg-red-500/10 border border-red-400/25 px-4 py-3 text-xs text-red-200 space-y-1">
                      <p className="font-semibold">
                        Revoked on {formatDateTime(detailData.giftCode.revokedAtEpochMs)}
                      </p>
                      {detailData.giftCode.revokeReason && (
                        <p>Reason: {detailData.giftCode.revokeReason}</p>
                      )}
                    </div>
                  )}

                  <div className="space-y-3">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400 flex items-center gap-2">
                      <Clock className="w-3.5 h-3.5" />
                      <span>
                        Redemption History ({detailData.redemptions.length})
                      </span>
                    </h3>

                    {detailData.redemptions.length === 0 ? (
                      <div className="rounded-2xl border border-dashed border-white/10 py-8 text-center text-xs text-zinc-500">
                        This gift code has not been redeemed yet.
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs border-collapse min-w-[540px]">
                          <thead>
                            <tr className="border-b border-white/[0.08] text-[10px] uppercase tracking-wider text-zinc-500">
                              <th className="py-2 pr-3">User</th>
                              <th className="py-2 px-2">Redeemed At</th>
                              <th className="py-2 px-2">Reward</th>
                              <th className="py-2 px-2">PRO Expires</th>
                              <th className="py-2 px-2">Channel</th>
                              <th className="py-2 pl-2 text-right">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-white/[0.06]">
                            {detailData.redemptions.map((r) => (
                              <tr key={r.id}>
                                <td className="py-2.5 pr-3">
                                  <p className="text-white font-medium">
                                    {r.displayName || r.email || "NOVA User"}
                                  </p>
                                  <p className="font-mono text-[10px] text-zinc-500">
                                    {r.email ? `${r.email} · ` : ""}
                                    {r.uid}
                                  </p>
                                </td>
                                <td className="py-2.5 px-2 text-zinc-300 whitespace-nowrap">
                                  {formatDateTime(r.redeemedAtEpochMs)}
                                </td>
                                <td className="py-2.5 px-2 text-zinc-200 whitespace-nowrap">
                                  {r.durationLabel}
                                </td>
                                <td className="py-2.5 px-2 text-zinc-300 whitespace-nowrap">
                                  {formatDateTime(r.rewardExpiresAtEpochMs)}
                                </td>
                                <td className="py-2.5 px-2 text-zinc-400 uppercase text-[10px]">
                                  {r.channel}
                                </td>
                                <td className="py-2.5 pl-2 text-right">
                                  <span className="inline-flex px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/25 text-emerald-200 text-[10px] font-semibold">
                                    Redeemed
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </>
              )
            )}
          </div>
        </div>
      )}

      {/* Revoke Confirmation Dialog */}
      {revokeTarget && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
        >
          <div className="w-full max-w-md rounded-3xl bg-[#0d0d11] border border-red-400/30 p-6 space-y-5">
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-red-300">
                <Ban className="w-4 h-4" />
                <span>Revoke Gift Code</span>
              </div>
              <p className="text-xs text-zinc-300 leading-relaxed">
                Are you sure you want to revoke{" "}
                <strong className="font-mono text-white">
                  {revokeTarget.codeMasked}
                </strong>
                ? Future redemptions will be blocked immediately. Existing users
                who already redeemed it keep their earned Studio PRO time.
              </p>
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor="revoke-reason"
                className="block text-xs font-medium text-zinc-400"
              >
                Optional reason
              </label>
              <input
                id="revoke-reason"
                type="text"
                maxLength={200}
                value={revokeReason}
                onChange={(e) => setRevokeReason(e.target.value)}
                placeholder="e.g. Leaked publicly, campaign ended..."
                className="w-full px-3.5 py-2 rounded-xl bg-black/50 border border-white/15 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-red-500/70"
              />
            </div>
            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setRevokeTarget(null)}
                disabled={revoking}
                className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-xs font-semibold text-zinc-200"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmRevoke()}
                disabled={revoking}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-xs font-semibold text-white disabled:opacity-60"
              >
                <Ban className="w-3.5 h-3.5" />
                <span>{revoking ? "Revoking..." : "Confirm Revoke"}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
