import React, { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  Ban,
  CalendarClock,
  CheckCircle2,
  History,
  Infinity as InfinityIcon,
  RefreshCw,
  Search,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import {
  adminGetProUserDetail,
  adminSearchProUsers,
  adminUpdateUserProMembership,
  type AdminAuditLog,
  type AdminUserDetailResponse,
  type AdminUserSummary,
  type PayPalPublicStatus,
} from "../services/proService";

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

function defaultFutureDateInput(days = 30): string {
  const d = new Date(Date.now() + days * 86_400_000);
  return d.toISOString().slice(0, 10);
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

  const [expiryInput, setExpiryInput] = useState(() => defaultFutureDateInput(30));
  const [adminNote, setAdminNote] = useState("");
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [actionFeedback, setActionFeedback] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);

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
    setConfirmRevoke(false);
    setActionFeedback(null);
    try {
      const res = await adminGetProUserDetail(uid);
      setDetail(res);
      if (res.subscription.expiresAtEpochMs && res.subscription.expiresAtEpochMs > Date.now()) {
        setExpiryInput(
          new Date(res.subscription.expiresAtEpochMs).toISOString().slice(0, 10)
        );
      } else {
        setExpiryInput(defaultFutureDateInput(30));
      }
    } catch (err) {
      setActionFeedback({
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

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void loadDirectory(searchQuery);
  };

  const handleDirectLookup = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = directUidInput.trim();
    if (!cleaned) return;
    void loadUserDetail(cleaned);
  };

  const runAction = async (
    action: "grant_manual" | "grant_permanent" | "set_expiry" | "revoke"
  ) => {
    if (!selectedUid) return;
    setMutating(true);
    setActionFeedback(null);
    try {
      const expiresAtIso =
        action === "grant_manual" || action === "set_expiry"
          ? `${expiryInput}T23:59:59.000Z`
          : null;

      await adminUpdateUserProMembership({
        uid: selectedUid,
        email: detail?.profile?.email || undefined,
        action,
        expiresAt: expiresAtIso,
        note: adminNote.trim() || undefined,
      });

      setAdminNote("");
      setConfirmRevoke(false);
      setActionFeedback({
        kind: "success",
        text:
          action === "grant_permanent"
            ? "Permanent manual PRO granted and synced to Firestore entitlement."
            : action === "grant_manual"
            ? `Manual PRO granted until ${expiryInput} and synced to Android entitlement.`
            : action === "set_expiry"
            ? `Expiration date updated to ${expiryInput}.`
            : "Studio PRO access revoked and recorded in audit log.",
      });

      await Promise.all([
        loadUserDetail(selectedUid),
        loadDirectory(searchQuery),
      ]);
    } catch (err) {
      setActionFeedback({
        kind: "error",
        text:
          err instanceof Error
            ? err.message
            : "Unable to update Studio PRO membership.",
      });
    } finally {
      setMutating(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* PayPal Readiness Summary */}
      {paypalConfig && (
        <div
          className={`rounded-3xl border p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs ${
            paypalConfig.configured && paypalConfig.webhookConfigured
              ? "bg-emerald-500/[0.06] border-emerald-400/25"
              : "bg-amber-500/[0.08] border-amber-400/25"
          }`}
        >
          <div className="space-y-1">
            <p className="text-sm font-semibold text-white">
              PayPal Subscriptions Backend ({paypalConfig.environment.toUpperCase()})
            </p>
            <p className="text-zinc-300">
              {paypalConfig.configured && paypalConfig.webhookConfigured
                ? "All PayPal REST credentials, plan IDs, and webhook verification ID are configured."
                : `Missing server env var(s): ${paypalConfig.missing.join(", ")}`}
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 font-mono text-xs text-zinc-200 shrink-0">
            <ShieldCheck className="w-4 h-4 text-[#ff4d58]" />
            <span>Server Verified</span>
          </span>
        </div>
      )}

      {/* Search + Direct UID Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: User Search & Directory */}
        <section className="lg:col-span-5 liquid-glass rounded-3xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-semibold text-white">
                Studio PRO Users
              </h2>
              <p className="text-xs text-zinc-400">
                Search by Google email or Firebase UID.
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

          {/* Direct UID Grant/Lookup helper (useful for Android users who haven't signed in on web yet) */}
          <form
            onSubmit={handleDirectLookup}
            className="pt-2 border-t border-white/[0.07] flex gap-2"
          >
            <input
              type="text"
              value={directUidInput}
              onChange={(e) => setDirectUidInput(e.target.value)}
              placeholder="Open exact Firebase UID directly"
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

          <div className="space-y-2 max-h-[460px] overflow-y-auto pr-1">
            {users.length === 0 ? (
              <p className="text-xs text-zinc-500 py-6 text-center">
                {loadingList
                  ? "Searching Firestore directory..."
                  : "No matching users found in nova_users yet."}
              </p>
            ) : (
              users.map((u) => {
                const isSelected = selectedUid === u.uid;
                return (
                  <button
                    key={u.uid}
                    type="button"
                    onClick={() => void loadUserDetail(u.uid)}
                    className={`w-full text-left rounded-2xl p-3.5 border transition-colors ${
                      isSelected
                        ? "bg-[#e50914]/[0.12] border-[#e50914]/55"
                        : "bg-white/[0.03] border-white/[0.07] hover:bg-white/[0.06]"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-white truncate">
                          {u.email || u.displayName || "Unknown email"}
                        </p>
                        <p className="text-[11px] font-mono text-zinc-500 truncate">
                          {u.uid}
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
                          ? u.permanent
                            ? "PRO · Perm"
                            : u.provider === "paypal"
                            ? "PRO · PayPal"
                            : "PRO · Manual"
                          : "Free"}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>

        {/* Right: Selected User Membership & Manual Grant Controls */}
        <section className="lg:col-span-7 liquid-glass rounded-3xl p-6 space-y-6">
          {!selectedUid ? (
            <div className="py-16 text-center space-y-2">
              <UserCheck className="w-8 h-8 text-zinc-600 mx-auto" />
              <p className="text-sm text-zinc-300 font-medium">
                Select a user to manage Studio PRO
              </p>
              <p className="text-xs text-zinc-500">
                Inspect PayPal billing status, payment history, or grant/revoke
                manual PRO access.
              </p>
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
                    {detail.profile?.displayName || detail.profile?.email || detail.uid}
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
                    ? detail.subscription.provider === "paypal"
                      ? "PRO Active (PayPal)"
                      : detail.subscription.permanent
                      ? "PRO Permanent (Manual)"
                      : "PRO Active (Manual)"
                    : `Free (${detail.subscription.subscriptionStatus})`}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="rounded-xl bg-black/40 border border-white/[0.07] p-3">
                  <span className="text-zinc-500 block">Plan</span>
                  <span className="text-white font-medium capitalize">
                    {detail.subscription.plan}
                  </span>
                </div>
                <div className="rounded-xl bg-black/40 border border-white/[0.07] p-3">
                  <span className="text-zinc-500 block">Provider</span>
                  <span className="text-white font-medium capitalize">
                    {detail.subscription.provider}
                  </span>
                </div>
                <div className="rounded-xl bg-black/40 border border-white/[0.07] p-3">
                  <span className="text-zinc-500 block">Activated</span>
                  <span className="text-zinc-200 font-mono text-[11px]">
                    {formatDateTime(detail.subscription.activatedAtEpochMs)}
                  </span>
                </div>
                <div className="rounded-xl bg-black/40 border border-white/[0.07] p-3">
                  <span className="text-zinc-500 block">Expires / Next Bill</span>
                  <span className="text-zinc-200 font-mono text-[11px]">
                    {detail.subscription.permanent
                      ? "Never"
                      : formatDateTime(
                          detail.subscription.nextBillingAtEpochMs ||
                            detail.subscription.expiresAtEpochMs
                        )}
                  </span>
                </div>
              </div>

              {detail.subscription.paypalSubscriptionId && (
                <p className="text-[11px] font-mono text-zinc-400">
                  PayPal Sub ID:{" "}
                  <span className="text-zinc-200">
                    {detail.subscription.paypalSubscriptionId}
                  </span>
                </p>
              )}

              {/* Admin Mutation Controls */}
              <div className="rounded-2xl bg-white/[0.03] border border-white/[0.08] p-4 space-y-4">
                <p className="text-xs font-semibold text-white">
                  Manual Studio PRO Controls
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label
                      htmlFor="admin-pro-expiry"
                      className="text-[11px] text-zinc-400 block"
                    >
                      Expiration Date (UTC)
                    </label>
                    <input
                      id="admin-pro-expiry"
                      type="date"
                      value={expiryInput}
                      onChange={(e) => setExpiryInput(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-black/50 border border-white/15 text-xs text-white focus:outline-none focus:ring-2 focus:ring-[#e50914]/60"
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="admin-pro-note"
                      className="text-[11px] text-zinc-400 block"
                    >
                      Audit Note (optional)
                    </label>
                    <input
                      id="admin-pro-note"
                      type="text"
                      maxLength={200}
                      value={adminNote}
                      onChange={(e) => setAdminNote(e.target.value)}
                      placeholder="Beta tester, VIP, refund adjustment..."
                      className="w-full px-3 py-2 rounded-xl bg-black/50 border border-white/15 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-[#e50914]/60"
                    />
                  </div>
                </div>

                {actionFeedback && (
                  <div
                    role={actionFeedback.kind === "error" ? "alert" : "status"}
                    className={`rounded-xl p-3 text-xs flex items-start gap-2 border ${
                      actionFeedback.kind === "success"
                        ? "bg-emerald-500/10 border-emerald-400/25 text-emerald-200"
                        : "bg-red-500/10 border-red-400/30 text-red-200"
                    }`}
                  >
                    {actionFeedback.kind === "success" ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-300" />
                    ) : (
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-300" />
                    )}
                    <p>{actionFeedback.text}</p>
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={mutating}
                    onClick={() => void runAction("grant_manual")}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-white text-zinc-950 hover:bg-zinc-200 text-xs font-semibold disabled:opacity-50"
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    <span>Grant Manual PRO</span>
                  </button>

                  <button
                    type="button"
                    disabled={mutating}
                    onClick={() => void runAction("grant_permanent")}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-[#e50914] hover:bg-[#ff1f2c] text-white text-xs font-semibold disabled:opacity-50"
                  >
                    <InfinityIcon className="w-3.5 h-3.5" />
                    <span>Grant Permanent</span>
                  </button>

                  <button
                    type="button"
                    disabled={mutating}
                    onClick={() => void runAction("set_expiry")}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/15 text-xs font-medium text-white disabled:opacity-50"
                  >
                    <CalendarClock className="w-3.5 h-3.5" />
                    <span>Set Expiry</span>
                  </button>

                  {!confirmRevoke ? (
                    <button
                      type="button"
                      disabled={mutating}
                      onClick={() => setConfirmRevoke(true)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-red-500/10 hover:bg-red-500/20 border border-red-400/25 text-xs font-medium text-red-200 disabled:opacity-50"
                    >
                      <Ban className="w-3.5 h-3.5" />
                      <span>Revoke PRO</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={mutating}
                      onClick={() => void runAction("revoke")}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold"
                    >
                      <span>Confirm Revoke</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Payment History for Selected User */}
              <div className="space-y-2">
                <h4 className="text-xs font-semibold text-zinc-300">
                  User Payment / Grant History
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
                            {p.eventType} · {p.provider}
                          </p>
                          <p className="font-mono text-zinc-500">
                            {formatDateTime(p.paidAtEpochMs)}
                            {p.note ? ` · ${p.note}` : ""}
                          </p>
                        </div>
                        <span className="font-mono text-zinc-200 shrink-0 tabular-nums">
                          {p.amount !== null && p.currency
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
              Admin Membership Audit Log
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
            <table className="w-full text-left border-collapse min-w-[680px] text-xs">
              <thead>
                <tr className="border-b border-white/10 text-zinc-500">
                  <th className="py-2.5 pr-4 font-medium">When</th>
                  <th className="py-2.5 px-3 font-medium">Target</th>
                  <th className="py-2.5 px-3 font-medium">Action</th>
                  <th className="py-2.5 px-3 font-medium">Transition</th>
                  <th className="py-2.5 pl-3 font-medium">Actor / Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-2.5 pr-4 font-mono text-zinc-400 tabular-nums whitespace-nowrap">
                      {formatDateTime(log.createdAtEpochMs)}
                    </td>
                    <td className="py-2.5 px-3 text-zinc-200">
                      <span className="block">{log.targetEmail || log.targetUid}</span>
                      <span className="font-mono text-[10px] text-zinc-500">
                        {log.targetUid}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[#ff6b74]">
                      {log.action}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-zinc-300">
                      {log.previousStatus} → {log.newStatus}
                    </td>
                    <td className="py-2.5 pl-3 text-zinc-400">
                      <span className="block text-zinc-200">{log.actor}</span>
                      {log.note && (
                        <span className="text-[11px] text-zinc-500">{log.note}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
