import React, { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  Crown,
  History,
  Lock,
  RefreshCw,
  Search,
  ShieldCheck,
  UserCheck,
  X,
} from "lucide-react";
import {
  adminGetProUserDetail,
  adminRunPayPalDiagnostics,
  adminSearchProUsers,
  adminUpdateUserProMembership,
  type AdminAuditLog,
  type AdminDurationPreset,
  type AdminUserDetailResponse,
  type AdminUserSummary,
  type PayPalDiagnosticsResponse,
  type PayPalPublicStatus,
} from "../services/proService";

const DURATION_OPTIONS: Array<{
  key: AdminDurationPreset;
  label: string;
  days: number | null;
}> = [
  { key: "7d", label: "7 Days", days: 7 },
  { key: "30d", label: "30 Days", days: 30 },
  { key: "90d", label: "90 Days", days: 90 },
  { key: "365d", label: "365 Days", days: 365 },
  { key: "lifetime", label: "Lifetime", days: null },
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

function formatRemainingTime(
  expiresAtEpochMs: number | null | undefined,
  permanent: boolean,
  isPro: boolean
): string {
  if (permanent && isPro) return "Lifetime access";
  if (!isPro) return "Inactive";
  if (!expiresAtEpochMs || expiresAtEpochMs <= 0) return "—";
  const diffMs = expiresAtEpochMs - Date.now();
  if (diffMs <= 0) return "Expired";
  const totalMinutes = Math.floor(diffMs / 60_000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  if (days > 0) return `${days}d ${hours}h remaining`;
  const minutes = totalMinutes % 60;
  return `${hours}h ${minutes}m remaining`;
}

function formatSourceLabel(provider: string | null | undefined): string {
  if (provider === "paypal") return "PayPal";
  if (provider === "manual") return "Admin";
  return "None";
}

function formatSubscriptionType(
  plan: string | null | undefined,
  permanent: boolean
): string {
  if (permanent || plan === "permanent") return "Lifetime";
  if (plan === "monthly") return "Monthly";
  if (plan === "yearly") return "Yearly";
  if (plan === "manual") return "Manual";
  return "Free";
}

function isProtectedPayPalRecord(
  provider: string | null | undefined,
  paypalSubscriptionId: string | null | undefined,
  isPro: boolean,
  permanent: boolean,
  status: string | null | undefined
): boolean {
  return (
    provider === "paypal" &&
    Boolean(paypalSubscriptionId) &&
    isPro &&
    !permanent &&
    (status === "active" || status === "cancelled")
  );
}

function computePreviewExpiry(duration: AdminDurationPreset): string {
  const opt = DURATION_OPTIONS.find((o) => o.key === duration);
  if (!opt || opt.days === null) return "Never (Lifetime)";
  return formatDateTime(Date.now() + opt.days * 86_400_000);
}

function isValidUidFormat(uid: string): boolean {
  return /^[a-zA-Z0-9_-]{6,128}$/.test(uid.trim());
}

export const StudioProAdminPanel: React.FC = () => {
  const [searchQuery, setSearchQuery] = useState("");
  const [users, setUsers] = useState<AdminUserSummary[]>([]);
  const [auditLogs, setAuditLogs] = useState<AdminAuditLog[]>([]);
  const [paypalConfig, setPaypalConfig] = useState<
    (PayPalPublicStatus & { missing: string[] }) | null
  >(null);
  const [loadingList, setLoadingList] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  const [selectedUid, setSelectedUid] = useState<string | null>(null);
  const [directUidInput, setDirectUidInput] = useState("");
  const [detail, setDetail] = useState<AdminUserDetailResponse | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const [globalFeedback, setGlobalFeedback] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);

  // Grant PRO confirmation modal state
  const [grantModalOpen, setGrantModalOpen] = useState(false);
  const [grantUid, setGrantUid] = useState("");
  const [grantEmail, setGrantEmail] = useState<string | undefined>(undefined);
  const [grantDuration, setGrantDuration] = useState<AdminDurationPreset>("30d");
  const [grantNote, setGrantNote] = useState("");
  const [grantStep, setGrantStep] = useState<"form" | "confirm">("form");
  const [grantError, setGrantError] = useState<string | null>(null);

  // Revoke PRO confirmation modal state
  const [revokeModalOpen, setRevokeModalOpen] = useState(false);
  const [revokeNote, setRevokeNote] = useState("");
  const [revokeError, setRevokeError] = useState<string | null>(null);

  const [mutating, setMutating] = useState(false);

  // PayPal Sandbox/Live read-only diagnostic state
  const [diagLoading, setDiagLoading] = useState(false);
  const [diagError, setDiagError] = useState<string | null>(null);
  const [diagResult, setDiagResult] = useState<PayPalDiagnosticsResponse | null>(
    null
  );

  const handleRunPayPalDiag = async () => {
    setDiagLoading(true);
    setDiagError(null);
    try {
      const res = await adminRunPayPalDiagnostics();
      setDiagResult(res);
    } catch (err) {
      setDiagError(
        err instanceof Error
          ? err.message
          : "Unable to run PayPal plan diagnostics."
      );
    } finally {
      setDiagLoading(false);
    }
  };

  const loadDirectory = useCallback(async (query: string) => {
    setLoadingList(true);
    setListError(null);
    try {
      const res = await adminSearchProUsers(query);
      setUsers(res.users);
      setAuditLogs(res.auditLogs);
      setPaypalConfig(res.paypalConfig);
    } catch (err) {
      setListError(
        err instanceof Error ? err.message : "Failed to load Studio PRO users."
      );
    } finally {
      setLoadingList(false);
    }
  }, []);

  const loadUserDetail = useCallback(async (uid: string) => {
    setSelectedUid(uid);
    setLoadingDetail(true);
    try {
      const res = await adminGetProUserDetail(uid);
      setDetail(res);
    } catch (err) {
      setGlobalFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Failed to load user details.",
      });
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  useEffect(() => {
    void loadDirectory("");
  }, [loadDirectory]);

  const openGrantModal = (prefillUid?: string, prefillEmail?: string) => {
    setGrantUid(prefillUid || "");
    setGrantEmail(prefillEmail);
    setGrantDuration("30d");
    setGrantNote("");
    setGrantStep("form");
    setGrantError(null);
    setGrantModalOpen(true);
  };

  const openRevokeModal = () => {
    setRevokeNote("");
    setRevokeError(null);
    setRevokeModalOpen(true);
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void loadDirectory(searchQuery);
  };

  const handleDirectLookup = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = directUidInput.trim();
    if (!cleaned) return;
    setGlobalFeedback(null);
    void loadUserDetail(cleaned);
  };

  const handleProceedGrantConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = grantUid.trim();
    if (!isValidUidFormat(cleaned)) {
      setGrantError(
        "Enter a valid Firebase UID (6–128 alphanumeric, underscore, or hyphen characters)."
      );
      return;
    }
    setGrantError(null);
    setGrantStep("confirm");
  };

  const handleConfirmGrant = async () => {
    const cleanedUid = grantUid.trim();
    setMutating(true);
    setGrantError(null);
    setGlobalFeedback(null);
    try {
      const action =
        grantDuration === "lifetime" ? "grant_permanent" : "grant_manual";
      const res = await adminUpdateUserProMembership({
        uid: cleanedUid,
        email: grantEmail,
        action,
        duration: grantDuration,
        note: grantNote.trim() || undefined,
      });

      const durLabel =
        DURATION_OPTIONS.find((o) => o.key === grantDuration)?.label ||
        grantDuration;

      setGrantModalOpen(false);
      setGlobalFeedback({
        kind: "success",
        text: `Studio PRO (${durLabel}) granted to ${cleanedUid} and synced immediately to Firestore entitlement.`,
      });

      if (res.subscription) {
        await Promise.all([
          loadUserDetail(cleanedUid),
          loadDirectory(searchQuery),
        ]);
      }
    } catch (err) {
      setGrantError(
        err instanceof Error
          ? err.message
          : "Unable to grant Studio PRO access."
      );
    } finally {
      setMutating(false);
    }
  };

  const handleConfirmRevoke = async () => {
    if (!selectedUid) return;
    setMutating(true);
    setRevokeError(null);
    setGlobalFeedback(null);
    try {
      await adminUpdateUserProMembership({
        uid: selectedUid,
        email: detail?.profile?.email || undefined,
        action: "revoke",
        note: revokeNote.trim() || undefined,
      });

      setRevokeModalOpen(false);
      setGlobalFeedback({
        kind: "success",
        text: `Studio PRO access revoked for ${selectedUid} and recorded in the audit log.`,
      });

      await Promise.all([
        loadUserDetail(selectedUid),
        loadDirectory(searchQuery),
      ]);
    } catch (err) {
      setRevokeError(
        err instanceof Error
          ? err.message
          : "Unable to revoke Studio PRO access."
      );
    } finally {
      setMutating(false);
    }
  };

  const selectedIsPayPalProtected = detail
    ? isProtectedPayPalRecord(
        detail.subscription.provider,
        detail.subscription.paypalSubscriptionId,
        detail.isPro,
        detail.subscription.permanent,
        detail.subscription.subscriptionStatus
      )
    : false;

  return (
    <div className="space-y-6">
      {/* Section Header + Primary Grant PRO Action */}
      <div className="liquid-glass rounded-3xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Crown className="w-5 h-5 text-[#ff4d58]" />
            <h2 className="font-display text-xl font-semibold text-white">
              Studio PRO Management
            </h2>
          </div>
          <p className="text-xs text-zinc-400">
            Search users, inspect active entitlements, and grant or revoke
            manual Studio PRO access directly by Firebase UID. PayPal
            subscriptions are protected server-side.
          </p>
        </div>

        <button
          type="button"
          onClick={() => openGrantModal()}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#e50914] hover:bg-[#ff1f2c] text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
        >
          <Crown className="w-4 h-4" />
          <span>Grant PRO</span>
        </button>
      </div>

      {/* Global Feedback Banner */}
      {globalFeedback && (
        <div
          role={globalFeedback.kind === "error" ? "alert" : "status"}
          className={`rounded-2xl p-4 text-xs flex items-start justify-between gap-3 border ${
            globalFeedback.kind === "success"
              ? "bg-emerald-500/10 border-emerald-400/25 text-emerald-200"
              : "bg-red-500/10 border-red-400/30 text-red-200"
          }`}
        >
          <div className="flex items-start gap-2.5">
            {globalFeedback.kind === "success" ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-300" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-300" />
            )}
            <p>{globalFeedback.text}</p>
          </div>
          <button
            type="button"
            onClick={() => setGlobalFeedback(null)}
            aria-label="Dismiss notification"
            className="text-zinc-400 hover:text-white shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* PayPal Readiness Summary + On-Demand Live Plan Diagnostic */}
      {paypalConfig && (
        <div
          className={`rounded-3xl border p-5 space-y-4 text-xs ${
            paypalConfig.configured && paypalConfig.webhookConfigured
              ? "bg-emerald-500/[0.06] border-emerald-400/25"
              : "bg-amber-500/[0.08] border-amber-400/25"
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-sm font-semibold text-white">
                PayPal Subscriptions Backend (
                {paypalConfig.environment.toUpperCase()})
              </p>
              <p className="text-zinc-300">
                {paypalConfig.configured && paypalConfig.webhookConfigured
                  ? "All PayPal REST credentials, plan IDs, and webhook verification ID are configured."
                  : `Missing server env var(s): ${paypalConfig.missing.join(", ")}`}
              </p>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                disabled={diagLoading}
                onClick={() => void handleRunPayPalDiag()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/15 text-xs font-medium text-white disabled:opacity-50"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${diagLoading ? "animate-spin" : ""}`}
                />
                <span>{diagLoading ? "Checking..." : "Run Diagnostic"}</span>
              </button>
              <span className="inline-flex items-center gap-1.5 font-mono text-xs text-zinc-200">
                <ShieldCheck className="w-4 h-4 text-[#ff4d58]" />
                <span>Server Verified</span>
              </span>
            </div>
          </div>

          {diagError && (
            <p className="text-xs text-red-300 flex items-center gap-2">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{diagError}</span>
            </p>
          )}

          {diagResult && (
            <div className="pt-3 border-t border-white/10 space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                <div className="rounded-xl bg-black/40 border border-white/[0.08] p-2.5">
                  <span className="text-zinc-500 block">Environment</span>
                  <span className="font-mono text-white">
                    {diagResult.environment}
                  </span>
                </div>
                <div className="rounded-xl bg-black/40 border border-white/[0.08] p-2.5">
                  <span className="text-zinc-500 block">OAuth2 Token</span>
                  <span
                    className={
                      diagResult.oauthOk ? "text-emerald-300" : "text-red-300"
                    }
                  >
                    {diagResult.oauthOk ? "Valid" : "Failed"}
                  </span>
                </div>
                <div className="rounded-xl bg-black/40 border border-white/[0.08] p-2.5">
                  <span className="text-zinc-500 block">Sub Scope</span>
                  <span
                    className={
                      diagResult.hasSubscriptionsScope
                        ? "text-emerald-300"
                        : "text-amber-300"
                    }
                  >
                    {diagResult.hasSubscriptionsScope ? "Enabled" : "Missing"}
                  </span>
                </div>
                <div className="rounded-xl bg-black/40 border border-white/[0.08] p-2.5">
                  <span className="text-zinc-500 block">Merchant Plans</span>
                  <span className="font-mono text-white">
                    {diagResult.merchantPlanCount ?? "—"}
                  </span>
                </div>
              </div>

              {diagResult.oauthError && (
                <p className="text-xs text-red-300">{diagResult.oauthError}</p>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {diagResult.plans.map((p) => (
                  <div
                    key={p.planKey}
                    className={`rounded-2xl border p-3.5 space-y-1.5 ${
                      p.verdict === "OK_ACTIVE"
                        ? "bg-emerald-500/[0.07] border-emerald-400/25"
                        : "bg-red-500/[0.08] border-red-400/30"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-white capitalize">
                        {p.planKey} Plan
                      </span>
                      <span
                        className={`font-mono text-[10px] ${
                          p.verdict === "OK_ACTIVE"
                            ? "text-emerald-300"
                            : "text-red-300"
                        }`}
                      >
                        {p.verdict}
                      </span>
                    </div>
                    <p className="font-mono text-[11px] text-zinc-400">
                      ID: {p.planIdHint} · HTTP {p.httpStatus ?? "—"}
                    </p>
                    {p.verdict === "OK_ACTIVE" ? (
                      <p className="text-[11px] text-emerald-200">
                        {p.name || "Active plan"} · {p.priceValue ?? "—"}{" "}
                        {p.currency ?? ""} / {p.billingInterval ?? "—"}
                      </p>
                    ) : (
                      <p className="text-[11px] text-red-200 leading-relaxed">
                        {p.error}
                        {p.debugId ? ` (debug_id: ${p.debugId})` : ""}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Search + User Detail Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: User Search & Directory */}
        <section className="lg:col-span-5 liquid-glass rounded-3xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-lg font-semibold text-white">
                Users Directory
              </h3>
              <p className="text-xs text-zinc-400">
                Search by Firebase UID or email address.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadDirectory(searchQuery)}
              disabled={loadingList}
              aria-label="Refresh Studio PRO users"
              className="p-2 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] border border-white/10 text-zinc-200"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loadingList ? "animate-spin" : ""}`}
              />
            </button>
          </div>

          <form onSubmit={handleSearchSubmit} className="flex gap-2">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="email@gmail.com or Firebase UID"
                className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-black/45 border border-white/15 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-[#e50914]/60"
              />
            </div>
            <button
              type="submit"
              disabled={loadingList}
              className="px-4 py-2.5 rounded-xl bg-white/[0.1] hover:bg-white/[0.16] border border-white/15 text-xs font-medium text-white whitespace-nowrap"
            >
              Search
            </button>
          </form>

          {/* Direct UID Lookup (works even for Android-only users not yet in directory) */}
          <form
            onSubmit={handleDirectLookup}
            className="pt-2 border-t border-white/[0.07] flex gap-2"
          >
            <input
              type="text"
              value={directUidInput}
              onChange={(e) => setDirectUidInput(e.target.value)}
              placeholder="Inspect exact Firebase UID directly"
              className="flex-1 px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-[11px] font-mono text-white placeholder:font-sans placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-[#e50914]/60"
            />
            <button
              type="submit"
              className="px-3 py-2 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] border border-white/10 text-[11px] font-medium text-zinc-200 whitespace-nowrap"
            >
              Inspect
            </button>
          </form>

          {listError && (
            <p className="text-xs text-red-300 flex items-center gap-2">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{listError}</span>
            </p>
          )}

          <div className="space-y-2 max-h-[480px] overflow-y-auto pr-1">
            {users.length === 0 ? (
              <p className="text-xs text-zinc-500 py-6 text-center">
                {loadingList
                  ? "Searching Firestore directory..."
                  : "No matching users found yet. Use Grant PRO or Inspect UID above."}
              </p>
            ) : (
              users.map((u) => {
                const isSelected = selectedUid === u.uid;
                const sourceLabel = formatSourceLabel(u.provider);
                const typeLabel = formatSubscriptionType(u.plan, u.permanent);
                return (
                  <button
                    key={u.uid}
                    type="button"
                    onClick={() => void loadUserDetail(u.uid)}
                    className={`w-full text-left rounded-2xl p-3.5 border transition-colors space-y-1 ${
                      isSelected
                        ? "bg-[#e50914]/[0.12] border-[#e50914]/55"
                        : "bg-white/[0.03] border-white/[0.07] hover:bg-white/[0.06]"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-white truncate">
                          {u.displayName || u.email || "NOVA Listener"}
                        </p>
                        <p className="text-[11px] text-zinc-400 truncate">
                          {u.email || "No email recorded"}
                        </p>
                      </div>
                      <span
                        className={`text-[10px] font-mono uppercase shrink-0 ${
                          u.isPro
                            ? u.provider === "paypal"
                              ? "text-emerald-300"
                              : "text-[#ff6b74]"
                            : "text-zinc-500"
                        }`}
                      >
                        {u.isPro
                          ? `PRO · ${sourceLabel} · ${typeLabel}`
                          : "Free"}
                      </span>
                    </div>
                    <p className="text-[10px] font-mono text-zinc-500 truncate">
                      {u.uid}
                    </p>
                  </button>
                );
              })
            )}
          </div>
        </section>

        {/* Right: Selected User Membership & Manual Grant Controls */}
        <section className="lg:col-span-7 liquid-glass rounded-3xl p-6 space-y-6">
          {!selectedUid ? (
            <div className="py-16 text-center space-y-3">
              <UserCheck className="w-8 h-8 text-zinc-600 mx-auto" />
              <div className="space-y-1">
                <p className="text-sm text-zinc-200 font-medium">
                  Select a user or click Grant PRO
                </p>
                <p className="text-xs text-zinc-500 max-w-sm mx-auto">
                  View full user entitlement details, remaining access time,
                  payment history, and safely grant or revoke manual access.
                </p>
              </div>
              <button
                type="button"
                onClick={() => openGrantModal()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/15 text-xs font-medium text-white"
              >
                <Crown className="w-3.5 h-3.5 text-[#ff4d58]" />
                <span>Grant PRO by UID</span>
              </button>
            </div>
          ) : loadingDetail ? (
            <p className="text-xs text-zinc-400 py-12 text-center">
              Loading membership record from Firestore...
            </p>
          ) : detail ? (
            <>
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-4 border-b border-white/[0.08]">
                <div className="space-y-1 min-w-0">
                  <h3 className="font-display text-xl font-semibold text-white truncate">
                    {detail.profile?.displayName ||
                      detail.profile?.email ||
                      detail.uid}
                  </h3>
                  <p className="text-xs text-zinc-400 truncate">
                    {detail.profile?.email || "No email on profile doc"}
                  </p>
                  <p className="text-[11px] font-mono text-zinc-500 break-all">
                    UID: {detail.uid}
                  </p>
                </div>
                <span
                  className={`text-xs font-semibold shrink-0 ${
                    detail.isPro ? "text-emerald-300" : "text-zinc-400"
                  }`}
                >
                  {detail.isPro
                    ? `PRO Active (${formatSourceLabel(
                        detail.subscription.provider
                      )})`
                    : `Free (${detail.subscription.subscriptionStatus})`}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="rounded-xl bg-black/40 border border-white/[0.07] p-3">
                  <span className="text-zinc-500 block">Source</span>
                  <span className="text-white font-medium">
                    {formatSourceLabel(detail.subscription.provider)}
                  </span>
                </div>
                <div className="rounded-xl bg-black/40 border border-white/[0.07] p-3">
                  <span className="text-zinc-500 block">Type</span>
                  <span className="text-white font-medium">
                    {formatSubscriptionType(
                      detail.subscription.plan,
                      detail.subscription.permanent
                    )}
                  </span>
                </div>
                <div className="rounded-xl bg-black/40 border border-white/[0.07] p-3">
                  <span className="text-zinc-500 block">Expiration</span>
                  <span className="text-zinc-200 font-mono text-[11px]">
                    {detail.subscription.permanent && detail.isPro
                      ? "Never"
                      : formatDateTime(
                          detail.subscription.nextBillingAtEpochMs ||
                            detail.subscription.expiresAtEpochMs
                        )}
                  </span>
                </div>
                <div className="rounded-xl bg-black/40 border border-white/[0.07] p-3">
                  <span className="text-zinc-500 block">Remaining Time</span>
                  <span
                    className={`font-mono text-[11px] ${
                      detail.isPro ? "text-emerald-300" : "text-zinc-400"
                    }`}
                  >
                    {formatRemainingTime(
                      detail.subscription.nextBillingAtEpochMs ||
                        detail.subscription.expiresAtEpochMs,
                      detail.subscription.permanent,
                      detail.isPro
                    )}
                  </span>
                </div>
              </div>

              {detail.subscription.paypalSubscriptionId && (
                <p className="text-[11px] font-mono text-zinc-400">
                  PayPal Subscription ID:{" "}
                  <span className="text-zinc-200">
                    {detail.subscription.paypalSubscriptionId}
                  </span>
                </p>
              )}

              {/* Actions / PayPal Protection */}
              {selectedIsPayPalProtected ? (
                <div className="rounded-2xl bg-emerald-500/[0.06] border border-emerald-400/25 p-4 flex items-start gap-3 text-xs text-emerald-100">
                  <Lock className="w-4 h-4 text-emerald-300 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="font-semibold text-white">
                      PayPal-Managed Subscription (Protected)
                    </p>
                    <p className="text-emerald-100/80 leading-relaxed">
                      This user&apos;s Studio PRO entitlement is managed by an
                      active PayPal subscription. Manual Grant and Revoke
                      controls are locked on both client and server to prevent
                      accidental modification of billing records.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="rounded-2xl bg-white/[0.03] border border-white/[0.08] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <p className="text-xs font-semibold text-white">
                      Manual Studio PRO Actions
                    </p>
                    <p className="text-[11px] text-zinc-400">
                      Updates Firestore entitlement immediately for both website
                      and Android app.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={mutating}
                      onClick={() =>
                        openGrantModal(
                          detail.uid,
                          detail.profile?.email || undefined
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#e50914] hover:bg-[#ff1f2c] text-white text-xs font-semibold disabled:opacity-50"
                    >
                      <Crown className="w-3.5 h-3.5" />
                      <span>Grant PRO</span>
                    </button>

                    {detail.isPro &&
                      detail.subscription.provider === "manual" && (
                        <button
                          type="button"
                          disabled={mutating}
                          onClick={openRevokeModal}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-red-500/10 hover:bg-red-500/20 border border-red-400/25 text-xs font-medium text-red-200 disabled:opacity-50"
                        >
                          <Ban className="w-3.5 h-3.5" />
                          <span>Revoke PRO</span>
                        </button>
                      )}
                  </div>
                </div>
              )}

              {/* Payment History for Selected User */}
              <div className="space-y-2">
                <h4 className="text-xs font-semibold text-zinc-300">
                  Payment &amp; Grant History
                </h4>
                {detail.payments.length > 0 ? (
                  <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                    {detail.payments.map((p) => (
                      <div
                        key={p.id}
                        className="rounded-xl bg-white/[0.03] border border-white/[0.07] px-3 py-2 flex items-center justify-between gap-3 text-[11px]"
                      >
                        <div className="min-w-0">
                          <p className="text-zinc-200 font-medium truncate">
                            {p.eventType} · {formatSourceLabel(p.provider)}
                          </p>
                          <p className="font-mono text-zinc-500">
                            {formatDateTime(p.paidAtEpochMs)}
                            {p.note ? ` · ${p.note}` : ""}
                          </p>
                        </div>
                        <span className="font-mono text-zinc-200 shrink-0 tabular-nums">
                          {p.amount !== null && p.amount > 0 && p.currency
                            ? `${p.amount.toFixed(2)} ${p.currency}`
                            : p.status}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-zinc-500">No payments recorded.</p>
                )}
              </div>
            </>
          ) : null}
        </section>
      </div>

      {/* Immutable Admin Audit Log */}
      <section className="liquid-glass rounded-3xl p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-[#ff4d58]" />
            <h2 className="font-display text-lg font-semibold text-white">
              Admin Audit Log
            </h2>
          </div>
          <span className="text-[11px] font-mono text-zinc-500">
            Latest 50 changes
          </span>
        </div>

        {auditLogs.length === 0 ? (
          <p className="text-xs text-zinc-500 py-4">
            No manual Studio PRO modifications recorded yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[780px] text-xs">
              <thead>
                <tr className="border-b border-white/10 text-zinc-500">
                  <th className="py-2.5 pr-3 font-medium">Timestamp</th>
                  <th className="py-2.5 px-3 font-medium">Target UID</th>
                  <th className="py-2.5 px-3 font-medium">Action</th>
                  <th className="py-2.5 px-3 font-medium">Duration</th>
                  <th className="py-2.5 px-3 font-medium">Status Change</th>
                  <th className="py-2.5 pl-3 font-medium">Admin / Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-2.5 pr-3 font-mono text-zinc-400 tabular-nums whitespace-nowrap">
                      {formatDateTime(log.createdAtEpochMs)}
                    </td>
                    <td className="py-2.5 px-3 text-zinc-200">
                      <span className="block truncate max-w-[180px]">
                        {log.targetEmail || log.targetUid}
                      </span>
                      <span className="font-mono text-[10px] text-zinc-500">
                        {log.targetUid}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[#ff6b74] whitespace-nowrap">
                      {log.action}
                    </td>
                    <td className="py-2.5 px-3 text-zinc-200 whitespace-nowrap">
                      {log.duration ||
                        (log.expiresAtEpochMs
                          ? formatDateTime(log.expiresAtEpochMs)
                          : log.action === "grant_permanent"
                          ? "Lifetime"
                          : "—")}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-zinc-300 whitespace-nowrap">
                      {log.previousStatus} → {log.newStatus}
                    </td>
                    <td className="py-2.5 pl-3 text-zinc-400">
                      <span className="block text-zinc-200 font-mono text-[11px]">
                        {log.actorUid || log.actor}
                      </span>
                      {log.note && (
                        <span className="text-[11px] text-zinc-500 block">
                          {log.note}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Grant PRO Modal (Form -> Confirmation) */}
      {grantModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="grant-pro-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
        >
          <div className="w-full max-w-md liquid-glass rounded-3xl border border-white/15 p-6 space-y-5 bg-[#0d0d11]">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3
                  id="grant-pro-modal-title"
                  className="font-display text-lg font-semibold text-white"
                >
                  {grantStep === "form"
                    ? "Grant Studio PRO Access"
                    : "Confirm Studio PRO Grant"}
                </h3>
                <p className="text-xs text-zinc-400 mt-0.5">
                  {grantStep === "form"
                    ? "Grants manual admin-sourced Studio PRO immediately in Firestore."
                    : "Review carefully before updating this user's entitlement."}
                </p>
              </div>
              <button
                type="button"
                disabled={mutating}
                onClick={() => setGrantModalOpen(false)}
                aria-label="Close modal"
                className="text-zinc-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {grantStep === "form" ? (
              <form onSubmit={handleProceedGrantConfirm} className="space-y-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="grant-pro-uid"
                    className="text-xs text-zinc-300 font-medium block"
                  >
                    Firebase UID
                  </label>
                  <input
                    id="grant-pro-uid"
                    type="text"
                    required
                    value={grantUid}
                    onChange={(e) => setGrantUid(e.target.value)}
                    placeholder="e.g. aBcDeFgHiJkLmNoPqRsTuVwXyZ12"
                    className="w-full px-3 py-2.5 rounded-xl bg-black/55 border border-white/15 text-xs font-mono text-white placeholder:font-sans placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-[#e50914]/60"
                  />
                </div>

                <div className="space-y-1.5">
                  <span className="text-xs text-zinc-300 font-medium block">
                    Access Duration
                  </span>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {DURATION_OPTIONS.map((opt) => {
                      const active = grantDuration === opt.key;
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => setGrantDuration(opt.key)}
                          className={`px-3 py-2 rounded-xl text-xs font-medium border transition-colors ${
                            active
                              ? "bg-[#e50914] border-[#e50914] text-white"
                              : "bg-white/[0.04] border-white/15 text-zinc-300 hover:bg-white/[0.09]"
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="grant-pro-note"
                    className="text-xs text-zinc-300 font-medium block"
                  >
                    Admin Note (optional)
                  </label>
                  <input
                    id="grant-pro-note"
                    type="text"
                    maxLength={200}
                    value={grantNote}
                    onChange={(e) => setGrantNote(e.target.value)}
                    placeholder="Beta tester, VIP gift, support compensation..."
                    className="w-full px-3 py-2.5 rounded-xl bg-black/55 border border-white/15 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-[#e50914]/60"
                  />
                </div>

                {grantError && (
                  <p className="text-xs text-red-300 flex items-center gap-2">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>{grantError}</span>
                  </p>
                )}

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setGrantModalOpen(false)}
                    className="px-4 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-medium text-zinc-200"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-xl bg-[#e50914] hover:bg-[#ff1f2c] text-white text-xs font-semibold"
                  >
                    Continue to Confirm
                  </button>
                </div>
              </form>
            ) : (
              <div className="space-y-4">
                <div className="rounded-2xl bg-black/50 border border-white/10 p-4 space-y-2 text-xs">
                  <div className="flex justify-between gap-2">
                    <span className="text-zinc-400">Target UID</span>
                    <span className="font-mono text-white break-all text-right">
                      {grantUid.trim()}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-zinc-400">Source</span>
                    <span className="text-[#ff6b74] font-medium">Admin</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-zinc-400">Duration</span>
                    <span className="text-white font-medium">
                      {DURATION_OPTIONS.find((o) => o.key === grantDuration)
                        ?.label || grantDuration}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-zinc-400">Expires</span>
                    <span className="font-mono text-zinc-200 text-right">
                      {computePreviewExpiry(grantDuration)}
                    </span>
                  </div>
                  {grantNote.trim() && (
                    <div className="flex justify-between gap-2 pt-1 border-t border-white/[0.06]">
                      <span className="text-zinc-400">Note</span>
                      <span className="text-zinc-200 text-right">
                        {grantNote.trim()}
                      </span>
                    </div>
                  )}
                </div>

                {grantError && (
                  <p className="text-xs text-red-300 flex items-start gap-2">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{grantError}</span>
                  </p>
                )}

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    disabled={mutating}
                    onClick={() => setGrantStep("form")}
                    className="px-4 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-medium text-zinc-200 disabled:opacity-50"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    disabled={mutating}
                    onClick={() => void handleConfirmGrant()}
                    className="px-4 py-2 rounded-xl bg-[#e50914] hover:bg-[#ff1f2c] text-white text-xs font-semibold disabled:opacity-50"
                  >
                    {mutating ? "Granting..." : "Confirm & Grant PRO"}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Revoke PRO Confirmation Modal */}
      {revokeModalOpen && detail && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="revoke-pro-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
        >
          <div className="w-full max-w-md liquid-glass rounded-3xl border border-red-400/25 p-6 space-y-5 bg-[#0d0d11]">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3
                  id="revoke-pro-modal-title"
                  className="font-display text-lg font-semibold text-white"
                >
                  Revoke Manual Studio PRO?
                </h3>
                <p className="text-xs text-zinc-400 mt-0.5">
                  This immediately sets the user&apos;s Firestore entitlement to
                  FREE / revoked on both website and Android.
                </p>
              </div>
              <button
                type="button"
                disabled={mutating}
                onClick={() => setRevokeModalOpen(false)}
                aria-label="Close modal"
                className="text-zinc-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="rounded-2xl bg-black/50 border border-white/10 p-4 space-y-1.5 text-xs">
              <div className="flex justify-between gap-2">
                <span className="text-zinc-400">Target UID</span>
                <span className="font-mono text-white break-all text-right">
                  {detail.uid}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-zinc-400">Current Type</span>
                <span className="text-zinc-200">
                  {formatSubscriptionType(
                    detail.subscription.plan,
                    detail.subscription.permanent
                  )}
                </span>
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="revoke-pro-note"
                className="text-xs text-zinc-300 font-medium block"
              >
                Reason / Audit Note (optional)
              </label>
              <input
                id="revoke-pro-note"
                type="text"
                maxLength={200}
                value={revokeNote}
                onChange={(e) => setRevokeNote(e.target.value)}
                placeholder="Ended trial, abuse, requested removal..."
                className="w-full px-3 py-2.5 rounded-xl bg-black/55 border border-white/15 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-[#e50914]/60"
              />
            </div>

            {revokeError && (
              <p className="text-xs text-red-300 flex items-start gap-2">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{revokeError}</span>
              </p>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={mutating}
                onClick={() => setRevokeModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-medium text-zinc-200 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={mutating}
                onClick={() => void handleConfirmRevoke()}
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold disabled:opacity-50"
              >
                {mutating ? "Revoking..." : "Confirm Revoke"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
