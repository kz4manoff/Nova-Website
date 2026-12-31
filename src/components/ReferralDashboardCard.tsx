import React, { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Gift,
  RefreshCw,
  Share2,
  Users,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useSeasonalTheme } from "../context/SeasonalThemeContext";
import {
  fetchMyReferrals,
  type MyReferralSummary,
} from "../services/referralService";

interface ReferralDashboardCardProps {
  compact?: boolean;
}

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

export const ReferralDashboardCard: React.FC<ReferralDashboardCardProps> = ({
  compact = false,
}) => {
  const { user, getIdToken, refreshMembership } = useAuth();
  const { isChristmas } = useSeasonalTheme();

  const [data, setData] = useState<MyReferralSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [shareNote, setShareNote] = useState<string | null>(null);

  const loadReferrals = useCallback(async () => {
    if (!user) {
      setData(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error("Please sign in again to load your referral code.");
      const summary = await fetchMyReferrals(token);
      setData(summary);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to load your invite link right now."
      );
    } finally {
      setLoading(false);
    }
  }, [user, getIdToken]);

  useEffect(() => {
    void loadReferrals();
  }, [loadReferrals]);

  if (!user) return null;

  const handleCopy = async (text: string, type: "code" | "link") => {
    setShareNote(null);
    try {
      await navigator.clipboard.writeText(text);
      if (type === "code") {
        setCopiedCode(true);
        setTimeout(() => setCopiedCode(false), 1800);
      } else {
        setCopiedLink(true);
        setTimeout(() => setCopiedLink(false), 1800);
      }
    } catch {
      setShareNote("Could not copy automatically. Long-press or select the link to copy.");
    }
  };

  const handleShare = async () => {
    if (!data?.inviteLink) return;
    setShareNote(null);
    const shareText = `Join me on NOVA MUSIC! Register with my invite link (${data.referralCode}) so we can keep the music flowing: ${data.inviteLink}`;
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: "Join NOVA MUSIC",
          text: shareText,
          url: data.inviteLink,
        });
        return;
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") return;
      }
    }
    await handleCopy(data.inviteLink, "link");
    setShareNote("Invite link copied — paste it into WhatsApp or any messaging app.");
  };

  return (
    <section
      className={`rounded-3xl border p-6 sm:p-8 ${
        isChristmas
          ? "bg-[#120b0c]/95 border-[#d4af6a]/30"
          : "bg-[#0a0a0d] border-white/[0.11]"
      } ${compact ? "" : "mb-12"}`}
    >
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-6 border-b border-white/[0.08]">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-zinc-400">
            <Gift className={`w-3.5 h-3.5 ${isChristmas ? "text-[#f3d285]" : "text-sky-300"}`} />
            <span>Invite &amp; Earn</span>
          </div>
          <h2 className="font-display text-xl sm:text-2xl font-semibold text-white">
            Earn 24 Hours of Studio PRO per Friend
          </h2>
          <p className="text-sm text-zinc-400 max-w-xl leading-relaxed">
            Share your personal invite link. When a new listener creates their
            NOVA MUSIC account using your link, you automatically receive 24 hours
            of Studio PRO (active paid plans are never overwritten).
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            void loadReferrals();
            void refreshMembership();
          }}
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-xs font-medium text-zinc-200 bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.12] transition-colors disabled:opacity-50 shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>Refresh</span>
        </button>
      </div>

      {error && (
        <div className="mt-5 flex items-start gap-2.5 rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-300" />
          <span>{error}</span>
        </div>
      )}

      {loading && !data ? (
        <div className="py-10 text-center text-sm text-zinc-400">
          Loading your permanent referral code...
        </div>
      ) : data ? (
        <div className="mt-6 space-y-6">
          {/* Code + Shareable Link */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-4 rounded-2xl bg-black/40 border border-white/[0.09] p-4 flex flex-col justify-between gap-3">
              <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-500">
                Your Referral Code
              </span>
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-lg font-semibold text-white tracking-wide">
                  {data.referralCode}
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy(data.referralCode, "code")}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/[0.08] hover:bg-white/[0.14] text-zinc-100 border border-white/[0.12] transition-colors"
                >
                  {copiedCode ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-300" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="lg:col-span-8 rounded-2xl bg-black/40 border border-white/[0.09] p-4 flex flex-col justify-between gap-3">
              <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-500">
                Production Invite Link
              </span>
              <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                <input
                  type="text"
                  readOnly
                  value={data.inviteLink}
                  aria-label="Your shareable invite link"
                  onFocus={(e) => e.currentTarget.select()}
                  className="flex-1 min-w-0 rounded-xl bg-white/[0.04] border border-white/[0.1] px-3 py-2 text-xs sm:text-sm font-mono text-zinc-200 focus:outline-none focus:ring-2 focus:ring-sky-400/50"
                />
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleCopy(data.inviteLink, "link")}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-white/[0.08] hover:bg-white/[0.14] text-white border border-white/[0.12] transition-colors"
                  >
                    {copiedLink ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-300" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy Link</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={handleShare}
                    className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors ${
                      isChristmas
                        ? "bg-[#f3d285] hover:bg-[#fae2a4] text-[#1a0b0d]"
                        : "bg-white hover:bg-zinc-200 text-zinc-950"
                    }`}
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>Share</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          {shareNote && (
            <p className="text-xs text-zinc-300 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
              <span>{shareNote}</span>
            </p>
          )}

          {/* Real Stats */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="rounded-2xl bg-white/[0.03] border border-white/[0.08] p-4">
              <div className="flex items-center gap-2 text-xs text-zinc-400">
                <Users className="w-3.5 h-3.5 text-sky-300" />
                <span>Verified Referrals</span>
              </div>
              <p className="mt-2 font-display text-2xl font-semibold text-white tabular-nums">
                {data.stats.totalReferrals}
              </p>
            </div>
            <div className="rounded-2xl bg-white/[0.03] border border-white/[0.08] p-4">
              <div className="flex items-center gap-2 text-xs text-zinc-400">
                <Clock className="w-3.5 h-3.5 text-emerald-300" />
                <span>PRO Hours Earned</span>
              </div>
              <p className="mt-2 font-display text-2xl font-semibold text-white tabular-nums">
                {data.stats.totalRewardHoursEarned}h
              </p>
            </div>
            <div className="rounded-2xl bg-white/[0.03] border border-white/[0.08] p-4">
              <div className="flex items-center gap-2 text-xs text-zinc-400">
                <Gift className="w-3.5 h-3.5 text-amber-300" />
                <span>Banked Bonus Credit</span>
              </div>
              <p className="mt-2 font-display text-2xl font-semibold text-white tabular-nums">
                {data.stats.bankedBonusHours}h
              </p>
            </div>
          </div>

          {data.referredBy.attributed && (
            <div className="rounded-2xl border border-emerald-500/25 bg-emerald-500/10 px-4 py-3 text-xs sm:text-sm text-emerald-200 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>
                You joined via invite code{" "}
                <span className="font-mono font-semibold text-white">
                  {data.referredBy.referralCode}
                </span>
                .
              </span>
            </div>
          )}

          {/* Recent Verified Referrals */}
          <div className="space-y-3">
            <h3 className="text-xs font-mono uppercase tracking-wider text-zinc-400">
              Recent Verified Referrals
            </h3>
            {data.recentReferrals.length === 0 ? (
              <div className="rounded-2xl border border-white/[0.07] bg-white/[0.02] p-5 text-sm text-zinc-400">
                No verified referrals yet. Link clicks are not counted — rewards
                unlock as soon as a new friend completes account registration.
              </div>
            ) : (
              <div className="divide-y divide-white/[0.07] rounded-2xl border border-white/[0.09] bg-black/30 overflow-hidden">
                {data.recentReferrals.map((item) => (
                  <div
                    key={item.id}
                    className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-sm"
                  >
                    <div className="min-w-0">
                      <p className="text-white font-medium truncate">
                        {item.inviteeDisplayName}{" "}
                        <span className="text-xs text-zinc-500 font-normal">
                          ({item.inviteeEmailMasked})
                        </span>
                      </p>
                      <p className="text-xs text-zinc-500">
                        {formatDateTime(item.rewardedAtEpochMs)}
                      </p>
                    </div>
                    <div className="text-xs font-medium text-emerald-300 shrink-0">
                      +{item.rewardHours}h Studio PRO
                      {item.pendingRewardCredit ? " (Banked)" : " Awarded"}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
};
