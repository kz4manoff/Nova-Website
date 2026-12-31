import React, { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  Gift,
  LogIn,
  Mail,
  ShieldCheck,
  Sparkles,
  UserPlus,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useSeasonalTheme } from "../context/SeasonalThemeContext";
import { ReferralDashboardCard } from "../components/ReferralDashboardCard";
import { isLikelyInAppBrowser } from "../lib/firebase";
import {
  validateReferralCode,
  type ReferralValidationResult,
} from "../services/referralService";
import {
  captureReferralCodeFromUrl,
  getPendingReferralCode,
  normalizeClientReferralCode,
  savePendingReferralCode,
} from "../utils/referralStorage";
import type { AppRoute } from "../types/navigation";

interface RegisterPageProps {
  onNavigate: (route: AppRoute) => void;
}

export const RegisterPage: React.FC<RegisterPageProps> = ({ onNavigate }) => {
  const { isChristmas } = useSeasonalTheme();
  const {
    user,
    loadingAuth,
    firebaseConfigured,
    loadingFirebaseConfig,
    firebaseMissingVars,
    authError,
    pendingReferralCode,
    referralAttributionFeedback,
    attributingReferral,
    setPendingReferralCodeValue,
    signInWithGoogle,
    registerWithEmail,
    signInWithEmail,
  } = useAuth();

  const urlRefCode = useMemo(() => captureReferralCodeFromUrl(), []);
  const activeRefCode = urlRefCode || pendingReferralCode || getPendingReferralCode();

  const [manualCode, setManualCode] = useState(activeRefCode || "");
  const [validation, setValidation] = useState<ReferralValidationResult | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [validating, setValidating] = useState(false);

  const [mode, setMode] = useState<"register" | "signin">("register");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const inAppBrowser = useMemo(() => isLikelyInAppBrowser(), []);

  useEffect(() => {
    if (urlRefCode) {
      setPendingReferralCodeValue(urlRefCode);
      setManualCode(urlRefCode);
    }
  }, [urlRefCode, setPendingReferralCodeValue]);

  useEffect(() => {
    if (!activeRefCode) {
      setValidation(null);
      setValidationError(null);
      return;
    }

    let alive = true;
    setValidating(true);
    setValidationError(null);
    validateReferralCode(activeRefCode)
      .then((res) => {
        if (!alive) return;
        setValidation(res);
      })
      .catch((err) => {
        if (!alive) return;
        setValidation(null);
        setValidationError(
          err instanceof Error
            ? err.message
            : "This invite link code could not be verified."
        );
      })
      .finally(() => {
        if (!alive) return;
        setValidating(false);
      });

    return () => {
      alive = false;
    };
  }, [activeRefCode]);

  const applyManualCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setValidationError(null);
    const saved = savePendingReferralCode(manualCode);
    if (!saved) {
      setValidation(null);
      setValidationError("Enter a valid NOVA invite code (e.g. NOVA-ABCD2345).");
      return;
    }
    setManualCode(saved);
    setPendingReferralCodeValue(saved);
    setValidating(true);
    try {
      const res = await validateReferralCode(saved);
      setValidation(res);
    } catch (err) {
      setValidation(null);
      setValidationError(
        err instanceof Error ? err.message : "Invite code not found."
      );
    } finally {
      setValidating(false);
    }
  };

  const handleGoogleAuth = async () => {
    setFormError(null);
    // Ensure latest code is persisted before popup or OAuth redirect
    const codeToKeep = normalizeClientReferralCode(manualCode || activeRefCode);
    if (codeToKeep) savePendingReferralCode(codeToKeep);
    setSubmitting(true);
    try {
      await signInWithGoogle({ allowRedirectFallback: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Google Sign-In failed.";
      if (!msg.toLowerCase().includes("popup-closed-by-user")) {
        setFormError(msg);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!email.trim() || !password) {
      setFormError("Please enter both your email and password.");
      return;
    }
    if (mode === "register" && password.length < 6) {
      setFormError("Password must be at least 6 characters long.");
      return;
    }

    const codeToKeep = normalizeClientReferralCode(manualCode || activeRefCode);
    if (codeToKeep) savePendingReferralCode(codeToKeep);

    setSubmitting(true);
    try {
      if (mode === "register") {
        await registerWithEmail(email, password, displayName);
      } else {
        await signInWithEmail(email, password);
      }
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : mode === "register"
          ? "Could not create your account."
          : "Could not sign in."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="pt-28 md:pt-36 pb-20 px-5 sm:px-6 max-w-4xl mx-auto">
      {/* Header */}
      <div className="text-center max-w-2xl mx-auto space-y-4 mb-10">
        <div
          className={`inline-flex items-center gap-2 text-xs font-mono uppercase tracking-wider px-3.5 py-1.5 rounded-full border ${
            isChristmas
              ? "text-[#f6d993] border-[#d4af6a]/35 bg-[#d4af6a]/10"
              : "text-sky-300 border-sky-400/25 bg-sky-400/10"
          }`}
        >
          <Gift className="w-3.5 h-3.5" />
          <span>NOVA MUSIC Invite</span>
        </div>

        <h1 className="font-display text-3xl sm:text-5xl font-semibold tracking-tight text-white">
          {validation
            ? `${validation.inviterDisplayName} invited you to NOVA MUSIC`
            : "Create Your NOVA MUSIC Account"}
        </h1>

        <p className="text-sm sm:text-base text-zinc-400 leading-relaxed">
          {validation
            ? `Register a new account below using invite code ${validation.code}. Your inviter automatically earns ${validation.rewardHours} hours of Studio PRO once your account is verified.`
            : "Sign up with Google or email to sync your favorites, playlists, Studio PRO entitlement, and personal referral code across web and Android."}
        </p>
      </div>

      {/* Referral Attribution Feedback Banner (after sign-in/registration) */}
      {(attributingReferral || referralAttributionFeedback) && (
        <div
          className={`mb-6 flex items-start gap-3 rounded-2xl border px-4 py-3.5 text-sm ${
            attributingReferral
              ? "border-white/15 bg-white/[0.04] text-zinc-200"
              : referralAttributionFeedback?.kind === "success"
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
              : referralAttributionFeedback?.kind === "info"
              ? "border-sky-400/30 bg-sky-400/10 text-sky-200"
              : "border-amber-500/30 bg-amber-500/10 text-amber-200"
          }`}
        >
          {referralAttributionFeedback?.kind === "success" ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-300" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-current" />
          )}
          <p>
            {attributingReferral
              ? "Verifying your new account and applying the referral invite..."
              : referralAttributionFeedback?.text}
          </p>
        </div>
      )}

      {/* Signed-in View */}
      {user ? (
        <div className="space-y-6">
          <div className="rounded-3xl border border-white/[0.11] bg-[#0a0a0d] p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-emerald-300 text-sm font-medium">
                <CheckCircle2 className="w-4 h-4" />
                <span>Signed in as {user.displayName || user.email}</span>
              </div>
              <p className="text-xs sm:text-sm text-zinc-400">
                Download the NOVA MUSIC Android app and sign in with the exact
                same account to listen everywhere.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => onNavigate("download")}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-white text-zinc-950 hover:bg-zinc-200 transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Get Android App</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate("pro")}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-medium bg-white/[0.08] text-white border border-white/[0.12] hover:bg-white/[0.14] transition-colors"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>View Studio PRO</span>
              </button>
            </div>
          </div>

          <ReferralDashboardCard compact />
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Invite Code Verification Card */}
          <div className="lg:col-span-5 space-y-4">
            <div className="rounded-3xl border border-white/[0.1] bg-[#0a0a0d] p-6 space-y-4">
              <h2 className="font-display text-lg font-semibold text-white">
                Invite Code
              </h2>

              {validating ? (
                <p className="text-xs text-zinc-400">Checking invite code...</p>
              ) : validation ? (
                <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 space-y-1.5">
                  <div className="flex items-center gap-2 text-emerald-300 text-sm font-medium">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>Valid invite applied</span>
                  </div>
                  <p className="font-mono text-base font-semibold text-white tracking-wider">
                    {validation.code}
                  </p>
                  <p className="text-xs text-emerald-100/80">
                    Invited by {validation.inviterDisplayName}. Saved securely
                    throughout Google Sign-In and registration.
                  </p>
                </div>
              ) : validationError ? (
                <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3.5 flex items-start gap-2 text-xs text-amber-200">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{validationError}</span>
                </div>
              ) : (
                <p className="text-xs text-zinc-400 leading-relaxed">
                  Have a friend&apos;s invite code? Enter it below before
                  creating your account.
                </p>
              )}

              <form onSubmit={applyManualCode} className="flex items-center gap-2">
                <input
                  type="text"
                  value={manualCode}
                  onChange={(e) => setManualCode(e.target.value)}
                  placeholder="NOVA-ABCD2345"
                  aria-label="Referral code"
                  className="flex-1 min-w-0 rounded-xl bg-black/50 border border-white/[0.12] px-3 py-2 text-sm font-mono uppercase text-white placeholder:text-zinc-600 focus:outline-none focus:ring-2 focus:ring-sky-400/50"
                />
                <button
                  type="submit"
                  disabled={validating}
                  className="px-3.5 py-2 rounded-xl text-xs font-medium bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.12] text-white transition-colors disabled:opacity-50 shrink-0"
                >
                  Apply
                </button>
              </form>

              <div className="pt-3 border-t border-white/[0.07] space-y-2 text-xs text-zinc-400">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                  <span>Verified server-side after account creation</span>
                </div>
                <div className="flex items-center gap-2">
                  <Gift className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                  <span>Link clicks never count — only new accounts</span>
                </div>
              </div>
            </div>

            {inAppBrowser && (
              <div className="rounded-2xl border border-amber-500/25 bg-amber-500/10 p-4 text-xs text-amber-100/90 space-y-1.5">
                <p className="font-medium flex items-center gap-1.5">
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                  <span>Opened inside an in-app browser?</span>
                </p>
                <p className="text-amber-100/75 leading-relaxed">
                  Your invite code is saved in this browser. If Google Sign-In
                  blocks popups in WhatsApp, tap the menu (⋮) and select{" "}
                  <strong>Open in Chrome</strong> — or register with Email below.
                </p>
              </div>
            )}
          </div>

          {/* Right: Registration & Google Sign-In Card */}
          <div className="lg:col-span-7 rounded-3xl border border-white/[0.11] bg-[#0a0a0d] p-6 sm:p-8 space-y-6">
            <div className="flex items-center justify-between gap-2 p-1 rounded-2xl bg-black/50 border border-white/[0.08]">
              <button
                type="button"
                onClick={() => {
                  setMode("register");
                  setFormError(null);
                }}
                className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-medium transition-colors ${
                  mode === "register"
                    ? "bg-white text-zinc-950"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>Create Account</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode("signin");
                  setFormError(null);
                }}
                className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-medium transition-colors ${
                  mode === "signin"
                    ? "bg-white text-zinc-950"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Sign In</span>
              </button>
            </div>

            {!loadingFirebaseConfig && !firebaseConfigured && (
              <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-200">
                Firebase Authentication web config is missing (
                {firebaseMissingVars.join(", ") || "VITE_FIREBASE_API_KEY"}).
                Please configure it in Cloudflare Pages to enable sign-up.
              </div>
            )}

            <button
              type="button"
              onClick={handleGoogleAuth}
              disabled={submitting || loadingAuth || loadingFirebaseConfig || !firebaseConfigured}
              className="w-full inline-flex items-center justify-center gap-3 px-5 py-3 rounded-2xl text-sm font-semibold bg-white text-zinc-950 hover:bg-zinc-200 transition-colors disabled:opacity-50"
            >
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                />
                <path
                  fill="#34A853"
                  d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                />
                <path
                  fill="#EA4335"
                  d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                />
              </svg>
              <span>Continue with Google</span>
            </button>

            <div className="flex items-center gap-3 text-xs text-zinc-500">
              <div className="flex-1 h-px bg-white/[0.08]" />
              <span>or use email</span>
              <div className="flex-1 h-px bg-white/[0.08]" />
            </div>

            <form onSubmit={handleEmailAuth} className="space-y-3.5">
              {mode === "register" && (
                <div>
                  <label
                    htmlFor="reg-name"
                    className="block text-xs font-medium text-zinc-400 mb-1.5"
                  >
                    Display Name (optional)
                  </label>
                  <input
                    id="reg-name"
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Your name"
                    maxLength={80}
                    className="w-full rounded-xl bg-black/50 border border-white/[0.12] px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:ring-2 focus:ring-sky-400/50"
                  />
                </div>
              )}

              <div>
                <label
                  htmlFor="reg-email"
                  className="block text-xs font-medium text-zinc-400 mb-1.5"
                >
                  Email Address
                </label>
                <input
                  id="reg-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  autoComplete="email"
                  className="w-full rounded-xl bg-black/50 border border-white/[0.12] px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:ring-2 focus:ring-sky-400/50"
                />
              </div>

              <div>
                <label
                  htmlFor="reg-password"
                  className="block text-xs font-medium text-zinc-400 mb-1.5"
                >
                  Password
                </label>
                <input
                  id="reg-password"
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === "register" ? "At least 6 characters" : "Your password"}
                  autoComplete={mode === "register" ? "new-password" : "current-password"}
                  className="w-full rounded-xl bg-black/50 border border-white/[0.12] px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:ring-2 focus:ring-sky-400/50"
                />
              </div>

              {(formError || authError) && (
                <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 flex items-start gap-2 text-xs text-red-200">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-300" />
                  <span>{formError || authError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || loadingAuth || loadingFirebaseConfig || !firebaseConfigured}
                className={`w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-2xl text-sm font-semibold transition-colors disabled:opacity-50 ${
                  isChristmas
                    ? "bg-[#f3d285] hover:bg-[#fae2a4] text-[#1a0b0d]"
                    : "bg-white/[0.12] hover:bg-white/[0.18] text-white border border-white/[0.16]"
                }`}
              >
                <Mail className="w-4 h-4" />
                <span>
                  {submitting
                    ? "Please wait..."
                    : mode === "register"
                    ? "Create Account"
                    : "Sign In"}
                </span>
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
