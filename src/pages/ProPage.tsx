import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  AudioWaveform,
  Check,
  CheckCircle2,
  ChevronDown,
  Cloud,
  Copy,
  CreditCard,
  Infinity as InfinityIcon,
  Layers,
  LogOut,
  Minus,
  RefreshCw,
  ShieldCheck,
  Shuffle,
  Sliders,
  Sparkles,
  VolumeX,
  Waves,
} from "lucide-react";
import { ScrollReveal } from "../components/ScrollReveal";
import { ChristmasPromoCard } from "../components/ChristmasPromoCard";
import { ReferralDashboardCard } from "../components/ReferralDashboardCard";
import { useAuth } from "../context/AuthContext";
import { useSeasonalTheme } from "../context/SeasonalThemeContext";
import {
  cancelMyPayPalSubscription,
  createPayPalSubscription,
  verifyPayPalSubscription,
  type StudioProPlanKey,
} from "../services/proService";
import type { AppRoute } from "../types/navigation";

interface ProPageProps {
  onNavigate: (route: AppRoute) => void;
}

const proFeatures = [
  {
    title: "Reverb & Spatial Effects",
    description:
      "Acoustic room presets, decay time, wet/dry mix, stereo width, depth, and spatial balance controls processed in real time.",
    icon: Waves,
  },
  {
    title: "Advanced Equalizer & Processing",
    description:
      "Multi-band audio shaping with precision preamp gain, loudness enhancement, bass boost, and virtualizer tuning.",
    icon: Sliders,
  },
  {
    title: "Smart Shuffle",
    description:
      "Intelligent queue ordering that balances variety and listening flow instead of repeating back-to-back artists.",
    icon: Shuffle,
  },
  {
    title: "Smart Crossfade",
    description:
      "Smooth beat-aware transitions between tracks with configurable overlap durations up to 12 seconds.",
    icon: Layers,
  },
  {
    title: "Advanced Fade In / Out",
    description:
      "Dedicated global fade-in and fade-out envelopes for pauses, resumes, and seamless track endings.",
    icon: AudioWaveform,
  },
  {
    title: "Gapless Playback",
    description:
      "Zero-silence transitions for live albums, DJ sets, and continuous concept records.",
    icon: InfinityIcon,
  },
  {
    title: "Smart Silence Skip",
    description:
      "Automatically trims extended leading and trailing dead air so playback stays fluid from track to track.",
    icon: VolumeX,
  },
  {
    title: "Cloud Audio Preferences Sync",
    description:
      "Your Studio PRO entitlement and audio settings sync automatically to NOVA MUSIC on Android via your Google account.",
    icon: Cloud,
  },
];

const comparisonRows = [
  {
    feature: "Local Hi-Res playback (FLAC, WAV, MP3, AAC, OGG)",
    free: "Included",
    pro: "Included",
    freeHas: true,
  },
  {
    feature: "Smart library, folders & Liquid Glass interface",
    free: "Included",
    pro: "Included",
    freeHas: true,
  },
  {
    feature: "Premium Themes",
    free: "Free for everyone",
    pro: "Included",
    freeHas: true,
  },
  {
    feature: "Advanced Listening Statistics",
    free: "Free for everyone",
    pro: "Included",
    freeHas: true,
  },
  {
    feature: "Reverb & Spatial audio effects",
    free: "Locked",
    pro: "Full studio suite",
    freeHas: false,
  },
  {
    feature: "Advanced Equalizer & audio processing",
    free: "Basic presets",
    pro: "Full controls",
    freeHas: false,
  },
  {
    feature: "Smart Shuffle",
    free: "Standard shuffle",
    pro: "Included",
    freeHas: false,
  },
  {
    feature: "Smart Crossfade & Advanced Fade In/Out",
    free: "Not included",
    pro: "Included",
    freeHas: false,
  },
  {
    feature: "Gapless Playback & Smart Silence Skip",
    free: "Not included",
    pro: "Included",
    freeHas: false,
  },
];

const proFaqs = [
  {
    question: "How does my website subscription unlock PRO on Android?",
    answer:
      "Sign in with the exact same Google account on both this website and the NOVA MUSIC Android app. Your entitlement is stored strictly under your Firebase UID on our servers and refreshes automatically inside the app.",
  },
  {
    question: "Are Listening Statistics and Premium Themes included for free?",
    answer:
      "Yes. Both Advanced Listening Statistics and Premium Themes remain completely free for all NOVA MUSIC listeners. Studio PRO unlocks the advanced real-time audio engineering suite.",
  },
  {
    question: "How do PayPal recurring payments and cancellations work?",
    answer:
      "Subscriptions are billed securely through PayPal at $5/month or $69/year. You can cancel anytime from this page or from your PayPal account. If cancelled mid-cycle, PRO access stays active through the end of your already-paid billing period.",
  },
  {
    question: "Do you use Google Play Billing?",
    answer:
      "No. All Studio PRO subscriptions are purchased and managed directly through the NOVA MUSIC website via PayPal Subscriptions.",
  },
  {
    question: "What if I already have PRO granted manually by an admin?",
    answer:
      "If your account has a manual or permanent PRO grant from the NOVA team, it displays right inside your membership status card and syncs automatically to Android.",
  },
];

function formatDate(epochMs: number | null | undefined): string {
  if (!epochMs || epochMs <= 0) return "—";
  try {
    return new Date(epochMs).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return "—";
  }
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

function statusMeta(
  status: string | undefined,
  isPro: boolean
): { label: string; tone: string } {
  if (isPro && status === "cancelled") {
    return { label: "Active (Cancels at period end)", tone: "text-amber-300" };
  }
  if (isPro) {
    return { label: "Studio PRO Active", tone: "text-emerald-300" };
  }
  switch (status) {
    case "approval_pending":
      return { label: "Approval Pending", tone: "text-amber-300" };
    case "cancelled":
      return { label: "Cancelled", tone: "text-zinc-300" };
    case "suspended":
      return { label: "Suspended", tone: "text-amber-300" };
    case "payment_failed":
      return { label: "Payment Failed", tone: "text-red-400" };
    case "refunded":
      return { label: "Refunded", tone: "text-red-300" };
    case "expired":
      return { label: "Expired", tone: "text-red-300" };
    case "revoked":
      return { label: "Revoked", tone: "text-red-400" };
    default:
      return { label: "Free Plan", tone: "text-zinc-400" };
  }
}

export const ProPage: React.FC<ProPageProps> = ({ onNavigate }) => {
  const { isChristmas } = useSeasonalTheme();
  const {
    user,
    loadingAuth,
    firebaseConfigured,
    loadingFirebaseConfig,
    firebaseMissingVars,
    authError,
    membership,
    isPro,
    payments,
    loadingMembership,
    membershipError,
    plans,
    paypalStatus,
    signInWithGoogle,
    signOut,
    getIdToken,
    refreshMembership,
    applyMembershipUpdate,
  } = useAuth();

  const [selectedPlan, setSelectedPlan] = useState<StudioProPlanKey>("yearly");
  const [submittingPlan, setSubmittingPlan] = useState<StudioProPlanKey | null>(
    null
  );
  const [verifyingReturn, setVerifyingReturn] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [feedback, setFeedback] = useState<{
    kind: "success" | "info" | "error";
    text: string;
  } | null>(null);
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0);
  const [copiedId, setCopiedId] = useState(false);

  // Handle PayPal redirect return parameters strictly via server-side verification
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const paypalReturn = params.get("paypal_status");
    const subId =
      params.get("subscription_id") || params.get("ba_token") || "";

    if (!paypalReturn) return;

    if (paypalReturn === "cancelled") {
      setFeedback({
        kind: "info",
        text: "PayPal checkout was cancelled. No charge was made and your membership was not changed.",
      });
      window.history.replaceState({}, "", "/pro");
      return;
    }

    if (paypalReturn === "success" && subId) {
      if (loadingAuth) return;
      if (!user) {
        setFeedback({
          kind: "info",
          text: "Sign in with the Google account you used to subscribe so we can verify your PayPal subscription on the server.",
        });
        return;
      }

      let active = true;
      setVerifyingReturn(true);
      setFeedback({
        kind: "info",
        text: "Verifying your subscription directly with PayPal servers...",
      });

      (async () => {
        try {
          const token = await getIdToken(true);
          if (!token) throw new Error("Please sign in with Google again.");
          const res = await verifyPayPalSubscription(token, subId);
          if (!active) return;
          applyMembershipUpdate({
            isPro: res.isPro,
            subscription: res.subscription,
            payments: res.payments,
          });
          setFeedback({
            kind: res.isPro ? "success" : "info",
            text: res.isPro
              ? "PayPal subscription verified. Studio PRO is now active on your account and ready to sync with Android."
              : `PayPal returned status "${res.subscription.subscriptionStatus}". PRO will unlock automatically once payment clears.`,
          });
        } catch (err) {
          if (!active) return;
          setFeedback({
            kind: "error",
            text:
              err instanceof Error
                ? err.message
                : "Unable to verify PayPal subscription right now.",
          });
        } finally {
          if (active) {
            setVerifyingReturn(false);
            window.history.replaceState({}, "", "/pro");
          }
        }
      })();

      return () => {
        active = false;
      };
    }
  }, [applyMembershipUpdate, getIdToken, loadingAuth, user]);

  const handleSubscribe = async (planKey: StudioProPlanKey) => {
    setFeedback(null);
    setSelectedPlan(planKey);

    if (!user) {
      if (!firebaseConfigured) {
        const missingLabel =
          firebaseMissingVars.length > 0
            ? firebaseMissingVars.join(" & ")
            : "VITE_FIREBASE_API_KEY & VITE_FIREBASE_APP_ID";
        setFeedback({
          kind: "error",
          text: loadingFirebaseConfig
            ? "Checking Google Sign-In configuration..."
            : `Google Sign-In is not configured on this deployment yet (missing ${missingLabel}).`,
        });
        return;
      }
      try {
        await signInWithGoogle();
      } catch {
        // handled via authError
      }
      return;
    }

    if (paypalStatus && !paypalStatus.configured) {
      setFeedback({
        kind: "info",
        text: "PayPal subscriptions are not live yet. Server credentials (PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET, PAYPAL_PLAN_MONTHLY_ID, PAYPAL_PLAN_YEARLY_ID) must be configured on Cloudflare Pages first.",
      });
      return;
    }

    setSubmittingPlan(planKey);
    try {
      const token = await getIdToken(true);
      if (!token) throw new Error("Authentication session expired. Please sign in again.");
      const created = await createPayPalSubscription(token, planKey);
      window.location.assign(created.approvalUrl);
    } catch (err) {
      setFeedback({
        kind: "error",
        text:
          err instanceof Error
            ? err.message
            : "Could not start PayPal subscription checkout.",
      });
    } finally {
      setSubmittingPlan(null);
    }
  };

  const handleCancelSubscription = async () => {
    if (!user) return;
    setCancelling(true);
    setFeedback(null);
    try {
      const token = await getIdToken(true);
      if (!token) throw new Error("Please sign in again to cancel your subscription.");
      const res = await cancelMyPayPalSubscription(token);
      applyMembershipUpdate({
        isPro: res.isPro,
        subscription: res.subscription,
        payments: res.payments,
      });
      setConfirmCancel(false);
      setFeedback({
        kind: "info",
        text: res.isPro
          ? `Your PayPal subscription has been cancelled. You retain Studio PRO access until ${formatDate(res.subscription.expiresAtEpochMs)}.`
          : "Your PayPal subscription has been cancelled and future billing has stopped.",
      });
    } catch (err) {
      setFeedback({
        kind: "error",
        text:
          err instanceof Error
            ? err.message
            : "Unable to cancel PayPal subscription.",
      });
    } finally {
      setCancelling(false);
    }
  };

  const copySubscriptionId = (value: string) => {
    navigator.clipboard?.writeText(value).catch(() => undefined);
    setCopiedId(true);
    window.setTimeout(() => setCopiedId(false), 1800);
  };

  const monthlyPlan = plans.find((p) => p.key === "monthly") ?? {
    key: "monthly" as const,
    productId: "studio_pro_monthly",
    label: "Studio PRO Monthly",
    priceAmount: 5,
    currency: "USD" as const,
    intervalLabel: "month",
    durationDays: 31,
  };
  const yearlyPlan = plans.find((p) => p.key === "yearly") ?? {
    key: "yearly" as const,
    productId: "studio_pro_yearly",
    label: "Studio PRO Yearly",
    priceAmount: 69,
    currency: "USD" as const,
    intervalLabel: "year",
    durationDays: 366,
  };

  const badge = statusMeta(membership?.subscriptionStatus, isPro);
  const isPayPalActive =
    membership?.provider === "paypal" &&
    Boolean(membership.paypalSubscriptionId) &&
    (membership.subscriptionStatus === "active" ||
      membership.subscriptionStatus === "approval_pending" ||
      membership.subscriptionStatus === "payment_failed");

  return (
    <div className="relative pt-28 md:pt-36 pb-16 max-w-6xl mx-auto px-6">
      {/* Subtle Studio Ambient Glow */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute -top-12 left-1/2 -translate-x-1/2 w-[780px] h-[380px] blur-[140px] rounded-full -z-10 ${
          isChristmas
            ? "bg-gradient-to-r from-[#0f3827]/35 via-[#b91c1c]/22 to-[#d4af6a]/20"
            : "bg-[#e50914]/[0.11]"
        }`}
      />

      {/* Top Hero + Account Identity Strip */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-8 mb-14">
        <ScrollReveal className="space-y-5 max-w-2xl">
          <div
            className={`flex items-center gap-2.5 text-xs font-semibold uppercase tracking-[0.18em] ${
              isChristmas ? "text-[#f3d285]" : "text-[#ff3b47]"
            }`}
          >
            <Sparkles className="w-4 h-4 shrink-0" />
            <span>
              {isChristmas
                ? "NOVA MUSIC Studio PRO · Christmas Edition"
                : "NOVA MUSIC Studio PRO"}
            </span>
          </div>

          <h1 className="font-display text-4xl sm:text-5xl lg:text-6xl font-semibold tracking-tight text-white leading-[1.04]">
            Studio-Grade Audio.
            <span className="block text-zinc-400">One Account Everywhere.</span>
          </h1>

          <p className="text-base sm:text-lg text-zinc-300 leading-relaxed max-w-xl">
            Unlock Reverb &amp; Spatial Effects, Advanced Equalizer controls,
            Smart Shuffle, Smart Crossfade, Advanced Fade In/Out, Gapless
            Playback, and Smart Silence Skip — linked to your Google account.
          </p>
        </ScrollReveal>

        {/* Google Account Identity Box */}
        <ScrollReveal delay={0.05} className="w-full lg:w-[360px] shrink-0">
          <section className="rounded-3xl bg-[#0b0b0f]/95 border border-white/[0.11] p-5 space-y-4">
            {loadingAuth ? (
              <p className="text-xs text-zinc-400 py-2">
                Checking Google sign-in session...
              </p>
            ) : user ? (
              <>
                <div className="flex items-center gap-3.5 min-w-0">
                  {user.photoURL ? (
                    <img
                      src={user.photoURL}
                      alt={user.displayName || "Account avatar"}
                      referrerPolicy="no-referrer"
                      className="w-11 h-11 rounded-2xl border border-white/15 object-cover shrink-0"
                    />
                  ) : (
                    <div className="w-11 h-11 rounded-2xl bg-[#e50914]/20 border border-[#e50914]/40 flex items-center justify-center text-sm font-semibold text-white shrink-0">
                      {(user.displayName || user.email || "N")
                        .charAt(0)
                        .toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-white truncate">
                      {user.displayName || "NOVA Listener"}
                    </p>
                    <p className="text-xs text-zinc-400 truncate">
                      {user.email}
                    </p>
                  </div>
                </div>

                <div className="pt-3 border-t border-white/[0.08] flex items-center justify-between gap-3 text-xs">
                  <div>
                    <span className="text-zinc-500 block">Status</span>
                    <span className={`font-semibold ${badge.tone}`}>
                      {loadingMembership ? "Verifying..." : badge.label}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void refreshMembership()}
                      disabled={loadingMembership}
                      aria-label="Refresh membership status"
                      className="p-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-zinc-200 transition-colors"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${
                          loadingMembership ? "animate-spin" : ""
                        }`}
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => void signOut()}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-zinc-200 whitespace-nowrap"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>Sign Out</span>
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <div className="space-y-3.5">
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-white">
                    Link Your NOVA Account
                  </p>
                  <p className="text-xs text-zinc-400 leading-relaxed">
                    Use the same Google account as the NOVA MUSIC Android app so
                    Studio PRO unlocks automatically on every device.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => void signInWithGoogle().catch(() => undefined)}
                  className="w-full inline-flex items-center justify-center gap-2.5 px-4 py-3 rounded-2xl bg-white text-[#0a0a0c] hover:bg-zinc-200 text-sm font-semibold transition-colors whitespace-nowrap"
                >
                  <CreditCard className="w-4 h-4 shrink-0" />
                  <span>Continue with Google</span>
                </button>

                {!firebaseConfigured && loadingFirebaseConfig && (
                  <p className="text-[11px] text-zinc-400 leading-relaxed">
                    Checking Google Sign-In configuration...
                  </p>
                )}
                {!firebaseConfigured && !loadingFirebaseConfig && (
                  <p className="text-[11px] text-amber-300 leading-relaxed">
                    Firebase Web config pending (
                    {(firebaseMissingVars.length > 0
                      ? firebaseMissingVars
                      : ["VITE_FIREBASE_API_KEY", "VITE_FIREBASE_APP_ID"]
                    ).map((varName, idx, arr) => (
                      <React.Fragment key={varName}>
                        <code className="font-mono">{varName}</code>
                        {idx < arr.length - 1 ? " & " : ""}
                      </React.Fragment>
                    ))}
                    ).
                  </p>
                )}
                {authError && (
                  <p className="text-[11px] text-red-300 leading-relaxed">
                    {authError}
                  </p>
                )}
              </div>
            )}
          </section>
        </ScrollReveal>
      </div>

      {/* PayPal Environment / Readiness Notice (never pretends unconfigured payments are live) */}
      {paypalStatus && !paypalStatus.configured && (
        <div
          role="status"
          className="mb-8 rounded-2xl bg-amber-500/[0.08] border border-amber-400/25 p-4 flex items-start gap-3 text-xs text-amber-100 leading-relaxed"
        >
          <AlertCircle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
          <p>
            PayPal checkout is currently waiting for server credentials (
            <code className="font-mono">PAYPAL_CLIENT_ID</code>,{" "}
            <code className="font-mono">PAYPAL_CLIENT_SECRET</code>,{" "}
            <code className="font-mono">PAYPAL_PLAN_MONTHLY_ID</code>,{" "}
            <code className="font-mono">PAYPAL_PLAN_YEARLY_ID</code>). No real
            charges can be processed until PayPal plans and webhooks are
            connected on Cloudflare Pages.
          </p>
        </div>
      )}

      {paypalStatus?.configured && paypalStatus.environment === "sandbox" && (
        <div
          role="status"
          className="mb-8 rounded-2xl bg-white/[0.04] border border-white/15 p-4 flex items-start gap-3 text-xs text-zinc-200 leading-relaxed"
        >
          <ShieldCheck className="w-4 h-4 text-[#ff3b47] shrink-0 mt-0.5" />
          <p>
            PayPal is currently connected in{" "}
            <strong className="text-white">Sandbox Testing Mode</strong>. Use a
            PayPal Sandbox buyer account to test recurring billing and webhooks.
          </p>
        </div>
      )}

      {(feedback || membershipError) && (
        <div
          role={feedback?.kind === "error" || membershipError ? "alert" : "status"}
          className={`mb-8 rounded-2xl p-4 flex items-start gap-3 text-xs leading-relaxed border ${
            feedback?.kind === "success"
              ? "bg-emerald-500/10 border-emerald-400/25 text-emerald-200"
              : feedback?.kind === "error" || membershipError
              ? "bg-red-500/10 border-red-400/30 text-red-200"
              : "bg-white/[0.05] border-white/15 text-zinc-200"
          }`}
        >
          {feedback?.kind === "success" ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-current" />
          )}
          <p>{verifyingReturn ? "Verifying with PayPal..." : feedback?.text || membershipError}</p>
        </div>
      )}

      {/* Christmas Special — 7 Days Free Studio PRO Promotion */}
      <ChristmasPromoCard variant="hero" />

      {/* Live Invite & Earn Referral Dashboard (shown to signed-in users) */}
      {user && <ReferralDashboardCard />}

      {/* Two PayPal Subscription Plans */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-16">
        {/* Monthly Plan */}
        <ScrollReveal>
          <div
            className={`h-full rounded-3xl p-7 sm:p-8 flex flex-col justify-between gap-8 border transition-colors ${
              selectedPlan === "monthly"
                ? "bg-[#0d0a0c] border-[#e50914]/65"
                : "bg-[#0a0a0d] border-white/[0.11] hover:border-white/20"
            }`}
          >
            <div className="space-y-5">
              <div className="flex items-center justify-between gap-3">
                <h2 className="font-display text-xl font-semibold text-white">
                  Monthly
                </h2>
                <span className="text-xs font-mono text-zinc-400">
                  Billed monthly
                </span>
              </div>

              <div className="flex items-baseline gap-2">
                <span className="font-display text-5xl font-semibold text-white tabular-nums">
                  ${monthlyPlan.priceAmount}
                </span>
                <span className="text-sm text-zinc-400">/ month (USD)</span>
              </div>

              <p className="text-sm text-zinc-400 leading-relaxed">
                Flexible month-to-month access to the full Studio PRO audio
                engineering engine. Cancel anytime via PayPal.
              </p>

              <ul className="space-y-2.5 text-xs text-zinc-300 pt-2 border-t border-white/[0.08]">
                <li className="flex items-center gap-2.5">
                  <Check className="w-4 h-4 text-[#ff3b47] shrink-0" />
                  <span>Full Reverb &amp; Spatial Effects suite</span>
                </li>
                <li className="flex items-center gap-2.5">
                  <Check className="w-4 h-4 text-[#ff3b47] shrink-0" />
                  <span>Advanced Equalizer, Crossfade &amp; Fade In/Out</span>
                </li>
                <li className="flex items-center gap-2.5">
                  <Check className="w-4 h-4 text-[#ff3b47] shrink-0" />
                  <span>Smart Shuffle, Gapless &amp; Smart Silence Skip</span>
                </li>
                <li className="flex items-center gap-2.5">
                  <Check className="w-4 h-4 text-[#ff3b47] shrink-0" />
                  <span>Automatic sync across web &amp; Android</span>
                </li>
              </ul>
            </div>

            <button
              type="button"
              disabled={submittingPlan !== null || verifyingReturn}
              onClick={() => void handleSubscribe("monthly")}
              className="w-full inline-flex items-center justify-center gap-2 px-6 py-4 rounded-2xl bg-white/[0.09] hover:bg-white/[0.14] border border-white/15 text-sm font-semibold text-white transition-colors disabled:opacity-60 whitespace-nowrap"
            >
              <span>
                {submittingPlan === "monthly"
                  ? "Connecting to PayPal..."
                  : !user
                  ? "Sign In & Subscribe — $5/month"
                  : isPro && membership?.plan === "monthly"
                  ? "Current Monthly Plan"
                  : "Subscribe with PayPal — $5/month"}
              </span>
            </button>
          </div>
        </ScrollReveal>

        {/* Yearly Plan (Featured with NOVA Red accent) */}
        <ScrollReveal delay={0.05}>
          <div
            className={`h-full rounded-3xl p-7 sm:p-8 flex flex-col justify-between gap-8 border transition-colors ${
              selectedPlan === "yearly"
                ? "bg-[#11080a] border-[#e50914]/80"
                : "bg-[#0d080a] border-[#e50914]/45 hover:border-[#e50914]/75"
            }`}
          >
            <div className="space-y-5">
              <div className="flex items-center justify-between gap-3">
                <h2 className="font-display text-xl font-semibold text-white">
                  Yearly
                </h2>
                <span className="text-xs font-mono text-[#ff5b66]">
                  Billed annually
                </span>
              </div>

              <div className="flex items-baseline gap-2">
                <span className="font-display text-5xl font-semibold text-white tabular-nums">
                  ${yearlyPlan.priceAmount}
                </span>
                <span className="text-sm text-zinc-400">/ year (USD)</span>
              </div>

              <p className="text-sm text-zinc-300 leading-relaxed">
                Uninterrupted annual Studio PRO membership billed once per year
                through PayPal. Renews automatically until cancelled.
              </p>

              <ul className="space-y-2.5 text-xs text-zinc-200 pt-2 border-t border-[#e50914]/20">
                <li className="flex items-center gap-2.5">
                  <Check className="w-4 h-4 text-[#ff3b47] shrink-0" />
                  <span>Everything in Studio PRO Monthly</span>
                </li>
                <li className="flex items-center gap-2.5">
                  <Check className="w-4 h-4 text-[#ff3b47] shrink-0" />
                  <span>Single annual PayPal invoice</span>
                </li>
                <li className="flex items-center gap-2.5">
                  <Check className="w-4 h-4 text-[#ff3b47] shrink-0" />
                  <span>Server-verified renewal &amp; instant Android unlock</span>
                </li>
                <li className="flex items-center gap-2.5">
                  <Check className="w-4 h-4 text-[#ff3b47] shrink-0" />
                  <span>Cancel anytime before the next billing cycle</span>
                </li>
              </ul>
            </div>

            <button
              type="button"
              disabled={submittingPlan !== null || verifyingReturn}
              onClick={() => void handleSubscribe("yearly")}
              className="w-full inline-flex items-center justify-center gap-2 px-6 py-4 rounded-2xl bg-[#e50914] hover:bg-[#ff1f2c] text-sm font-semibold text-white transition-colors disabled:opacity-60 whitespace-nowrap"
            >
              <span>
                {submittingPlan === "yearly"
                  ? "Connecting to PayPal..."
                  : !user
                  ? "Sign In & Subscribe — $69/year"
                  : isPro && membership?.plan === "yearly"
                  ? "Current Yearly Plan"
                  : "Subscribe with PayPal — $69/year"}
              </span>
            </button>
          </div>
        </ScrollReveal>
      </section>

      {/* Signed-In Membership Status & Subscription Management */}
      {user && (
        <ScrollReveal>
          <section className="mb-20 rounded-3xl bg-[#0a0a0d] border border-white/[0.11] p-6 sm:p-8 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-white/[0.08]">
              <div className="space-y-1">
                <h2 className="font-display text-2xl font-semibold text-white">
                  Your Membership &amp; Billing
                </h2>
                <p className="text-xs text-zinc-400">
                  Server-verified entitlement bound to Firebase UID{" "}
                  <code className="font-mono text-zinc-300">
                    {user.uid.slice(0, 12)}…
                  </code>
                </p>
              </div>
              <span className={`text-sm font-semibold ${badge.tone}`}>
                {badge.label}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
              <div className="rounded-2xl bg-black/50 border border-white/[0.08] p-4 space-y-1">
                <span className="text-zinc-500 block">Plan / Access</span>
                <span className="text-white font-semibold text-sm capitalize">
                  {membership?.permanent
                    ? "Permanent PRO"
                    : membership?.plan && membership.plan !== "none"
                    ? membership.plan
                    : "Free Plan"}
                </span>
              </div>
              <div className="rounded-2xl bg-black/50 border border-white/[0.08] p-4 space-y-1">
                <span className="text-zinc-500 block">Provider</span>
                <span className="text-white font-semibold text-sm">
                  {membership?.provider === "paypal"
                    ? "PayPal Subscription"
                    : membership?.provider === "manual"
                    ? "Manual Admin Grant"
                    : "None"}
                </span>
              </div>
              <div className="rounded-2xl bg-black/50 border border-white/[0.08] p-4 space-y-1">
                <span className="text-zinc-500 block">
                  {membership?.cancelAtPeriodEnd
                    ? "Access Ends"
                    : membership?.nextBillingAtEpochMs
                    ? "Next Billing Date"
                    : "Expiration Date"}
                </span>
                <span className="text-white font-semibold text-sm tabular-nums">
                  {membership?.permanent
                    ? "Never (Permanent)"
                    : formatDate(
                        membership?.nextBillingAtEpochMs ||
                          membership?.expiresAtEpochMs
                      )}
                </span>
              </div>
              <div className="rounded-2xl bg-black/50 border border-white/[0.08] p-4 space-y-1">
                <span className="text-zinc-500 block">Last Verified Payment</span>
                <span className="text-white font-semibold text-sm tabular-nums">
                  {formatDate(membership?.lastVerifiedPaymentAtEpochMs)}
                </span>
              </div>
            </div>

            {membership?.paypalSubscriptionId && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white/[0.03] border border-white/[0.08] px-4 py-3 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-zinc-400 shrink-0">
                    PayPal Subscription ID:
                  </span>
                  <code className="font-mono text-zinc-200 truncate">
                    {membership.paypalSubscriptionId}
                  </code>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    copySubscriptionId(membership.paypalSubscriptionId || "")
                  }
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-zinc-200 shrink-0"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>{copiedId ? "Copied" : "Copy"}</span>
                </button>
              </div>
            )}

            {/* Cancel PayPal Subscription Flow (two-step inline confirmation) */}
            {isPayPalActive && (
              <div className="pt-2">
                {!confirmCancel ? (
                  <button
                    type="button"
                    onClick={() => setConfirmCancel(true)}
                    className="px-4 py-2.5 rounded-xl bg-red-500/10 hover:bg-red-500/20 border border-red-400/25 text-xs font-medium text-red-200 transition-colors"
                  >
                    Cancel PayPal Subscription
                  </button>
                ) : (
                  <div className="rounded-2xl bg-red-500/10 border border-red-400/30 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs">
                    <p className="text-red-100 leading-relaxed">
                      Cancel recurring billing on PayPal? You will keep Studio
                      PRO until the end of your current paid period.
                    </p>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={cancelling}
                        onClick={() => setConfirmCancel(false)}
                        className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-zinc-200 font-medium"
                      >
                        Keep Plan
                      </button>
                      <button
                        type="button"
                        disabled={cancelling}
                        onClick={() => void handleCancelSubscription()}
                        className="px-4 py-2 rounded-xl bg-[#e50914] hover:bg-[#ff1f2c] text-white font-semibold"
                      >
                        {cancelling ? "Cancelling..." : "Confirm Cancel"}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Payment & Grant History */}
            <div className="pt-4 border-t border-white/[0.08] space-y-3">
              <h3 className="text-sm font-semibold text-white">
                Payment &amp; Grant History
              </h3>
              {payments.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse min-w-[560px] text-xs">
                    <thead>
                      <tr className="border-b border-white/[0.08] text-zinc-500">
                        <th className="py-2.5 pr-4 font-medium">Date</th>
                        <th className="py-2.5 px-4 font-medium">Event</th>
                        <th className="py-2.5 px-4 font-medium">Provider</th>
                        <th className="py-2.5 px-4 font-medium">Amount</th>
                        <th className="py-2.5 pl-4 font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05]">
                      {payments.map((p) => (
                        <tr key={p.id}>
                          <td className="py-3 pr-4 font-mono text-zinc-300 tabular-nums">
                            {formatDateTime(p.paidAtEpochMs)}
                          </td>
                          <td className="py-3 px-4 text-zinc-200">
                            {p.eventType}
                          </td>
                          <td className="py-3 px-4 text-zinc-400 capitalize">
                            {p.provider}
                          </td>
                          <td className="py-3 px-4 font-mono text-zinc-200 tabular-nums">
                            {p.amount !== null && p.currency
                              ? `${p.amount.toFixed(2)} ${p.currency}`
                              : "—"}
                          </td>
                          <td className="py-3 pl-4 font-medium text-zinc-200 capitalize">
                            {p.status.replace(/_/g, " ")}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-xs text-zinc-500">
                  No verified PayPal payments or admin grants recorded yet.
                </p>
              )}
            </div>
          </section>
        </ScrollReveal>
      )}

      {/* Accurate Studio PRO Audio Features Grid */}
      <ScrollReveal>
        <section className="mb-20">
          <div className="mb-10 space-y-2">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#ff3b47]">
              Included in Studio PRO
            </p>
            <h2 className="font-display text-3xl font-semibold tracking-tight text-white">
              Precision audio engineering built into NOVA MUSIC.
            </h2>
            <p className="text-sm text-zinc-400 max-w-2xl">
              Every feature below is built into NOVA MUSIC for Android. Advanced
              Listening Statistics and Premium Themes remain free for everyone.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {proFeatures.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.title}
                  className="rounded-3xl bg-[#0a0a0d] border border-white/[0.09] p-6 space-y-3"
                >
                  <Icon className="w-5 h-5 text-[#ff3b47]" />
                  <h3 className="font-display text-base font-semibold text-white">
                    {item.title}
                  </h3>
                  <p className="text-xs text-zinc-400 leading-relaxed">
                    {item.description}
                  </p>
                </div>
              );
            })}
          </div>
        </section>
      </ScrollReveal>

      {/* Feature Comparison Table */}
      <ScrollReveal>
        <section className="rounded-3xl bg-[#0a0a0d] border border-white/[0.11] p-6 sm:p-10 mb-20 overflow-hidden">
          <div className="mb-8 space-y-2">
            <h2 className="font-display text-2xl sm:text-3xl font-semibold text-white">
              Free vs. Studio PRO
            </h2>
            <p className="text-sm text-zinc-400">
              Honest breakdown of what stays free forever and what Studio PRO
              unlocks.
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[540px]">
              <thead>
                <tr className="border-b border-white/10 text-xs text-zinc-400">
                  <th className="py-3.5 pr-4 font-medium">Feature</th>
                  <th className="py-3.5 px-4 font-medium">NOVA MUSIC (Free)</th>
                  <th className="py-3.5 pl-4 font-medium text-[#ff4d58]">
                    Studio PRO ($5/mo · $69/yr)
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06] text-sm">
                {comparisonRows.map((row) => (
                  <tr key={row.feature}>
                    <td className="py-4 pr-4 text-zinc-200">{row.feature}</td>
                    <td className="py-4 px-4 text-zinc-400">
                      <span className="inline-flex items-center gap-2">
                        {row.freeHas ? (
                          <Check className="w-4 h-4 text-emerald-300 shrink-0" />
                        ) : (
                          <Minus className="w-4 h-4 text-zinc-600 shrink-0" />
                        )}
                        <span>{row.free}</span>
                      </span>
                    </td>
                    <td className="py-4 pl-4 text-white font-medium">
                      <span className="inline-flex items-center gap-2">
                        <Check className="w-4 h-4 text-[#ff3b47] shrink-0" />
                        <span>{row.pro}</span>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </ScrollReveal>

      {/* FAQ */}
      <ScrollReveal>
        <section className="max-w-3xl mx-auto space-y-6">
          <div className="text-center space-y-2 mb-8">
            <h2 className="font-display text-2xl sm:text-3xl font-semibold text-white">
              Studio PRO Questions
            </h2>
            <p className="text-sm text-zinc-400">
              PayPal billing, cross-device sync, and free feature details.
            </p>
          </div>

          <div className="space-y-3">
            {proFaqs.map((faq, idx) => {
              const isOpen = openFaqIndex === idx;
              return (
                <div
                  key={faq.question}
                  className="rounded-2xl bg-[#0a0a0d] border border-white/[0.09] overflow-hidden"
                >
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setOpenFaqIndex(isOpen ? null : idx)}
                    className="w-full px-6 py-4 text-left flex items-center justify-between gap-4 hover:bg-white/[0.03] transition-colors"
                  >
                    <span className="text-sm font-medium text-white">
                      {faq.question}
                    </span>
                    <ChevronDown
                      className={`w-4 h-4 text-zinc-400 shrink-0 transition-transform duration-200 ${
                        isOpen ? "rotate-180" : ""
                      }`}
                    />
                  </button>
                  {isOpen && (
                    <div className="px-6 pb-5 text-sm text-zinc-400 leading-relaxed border-t border-white/[0.06] pt-3">
                      {faq.answer}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="pt-6 text-center">
            <button
              type="button"
              onClick={() => onNavigate("support")}
              className="text-xs font-medium text-[#ff4d58] hover:text-[#ff757e] transition-colors"
            >
              Need help with your subscription? Visit Support &amp; FAQ
            </button>
          </div>
        </section>
      </ScrollReveal>
    </div>
  );
};
