import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import {
  applyRuntimeFirebaseWebConfig,
  getFirebaseAuthInstance,
  getMissingFirebaseWebVars,
  isFirebaseWebConfiguredNow,
  registerWithEmailPassword,
  resolveGoogleRedirectResult,
  signInWithEmailPassword,
  signInWithGooglePopup,
  signOutFirebase,
} from "../lib/firebase";
import {
  fetchMyMembership,
  fetchProConfig,
  type PayPalPublicStatus,
  type PaymentRecord,
  type StudioProPlan,
  type SubscriptionState,
} from "../services/proService";
import {
  attributeReferralCode,
  ReferralApiError,
  TERMINAL_ATTRIBUTION_ERROR_CODES,
} from "../services/referralService";
import {
  captureReferralCodeFromUrl,
  clearPendingReferralCode,
  getPendingReferralCode,
} from "../utils/referralStorage";

export interface ReferralAttributionFeedback {
  kind: "success" | "info" | "error";
  code?: string;
  text: string;
}

interface AuthContextValue {
  user: User | null;
  loadingAuth: boolean;
  firebaseConfigured: boolean;
  loadingFirebaseConfig: boolean;
  firebaseMissingVars: string[];
  authError: string | null;
  membership: SubscriptionState | null;
  isPro: boolean;
  payments: PaymentRecord[];
  loadingMembership: boolean;
  membershipError: string | null;
  plans: StudioProPlan[];
  paypalStatus: PayPalPublicStatus | null;
  pendingReferralCode: string | null;
  referralAttributionFeedback: ReferralAttributionFeedback | null;
  attributingReferral: boolean;
  clearReferralAttributionFeedback: () => void;
  setPendingReferralCodeValue: (code: string | null) => void;
  signInWithGoogle: (options?: { allowRedirectFallback?: boolean }) => Promise<void>;
  registerWithEmail: (
    email: string,
    password: string,
    displayName?: string
  ) => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  getIdToken: (forceRefresh?: boolean) => Promise<string | null>;
  refreshMembership: () => Promise<void>;
  applyMembershipUpdate: (next: {
    isPro: boolean;
    subscription: SubscriptionState;
    payments?: PaymentRecord[];
  }) => void;
}

const DEFAULT_PLANS: StudioProPlan[] = [
  {
    key: "monthly",
    productId: "studio_pro_monthly",
    label: "Studio PRO Monthly",
    priceAmount: 5,
    currency: "USD",
    intervalLabel: "month",
    durationDays: 31,
  },
  {
    key: "yearly",
    productId: "studio_pro_yearly",
    label: "Studio PRO Yearly",
    priceAmount: 69,
    currency: "USD",
    intervalLabel: "year",
    durationDays: 366,
  },
];

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [firebaseConfigured, setFirebaseConfigured] = useState(() =>
    isFirebaseWebConfiguredNow()
  );
  const [loadingFirebaseConfig, setLoadingFirebaseConfig] = useState(
    () => !isFirebaseWebConfiguredNow()
  );
  const [firebaseMissingVars, setFirebaseMissingVars] = useState<string[]>(() =>
    getMissingFirebaseWebVars()
  );
  const [user, setUser] = useState<User | null>(null);
  const [loadingAuth, setLoadingAuth] = useState(() =>
    isFirebaseWebConfiguredNow()
  );
  const [authError, setAuthError] = useState<string | null>(null);

  const [membership, setMembership] = useState<SubscriptionState | null>(null);
  const [isPro, setIsPro] = useState(false);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [loadingMembership, setLoadingMembership] = useState(false);
  const [membershipError, setMembershipError] = useState<string | null>(null);

  const [plans, setPlans] = useState<StudioProPlan[]>(DEFAULT_PLANS);
  const [paypalStatus, setPaypalStatus] = useState<PayPalPublicStatus | null>(
    null
  );

  const [pendingReferralCode, setPendingReferralCode] = useState<string | null>(
    () => captureReferralCodeFromUrl() || getPendingReferralCode()
  );
  const [referralAttributionFeedback, setReferralAttributionFeedback] =
    useState<ReferralAttributionFeedback | null>(null);
  const [attributingReferral, setAttributingReferral] = useState(false);
  const attributionInFlightRef = useRef<string | null>(null);

  // Capture ?ref= even if URL changes early
  useEffect(() => {
    const captured = captureReferralCodeFromUrl();
    if (captured) {
      setPendingReferralCode(captured);
    }
  }, []);

  // Load public non-secret plan catalog, PayPal readiness, and runtime Firebase Web config fallback
  useEffect(() => {
    let active = true;
    fetchProConfig()
      .then((cfg) => {
        if (!active) return;
        if (cfg.plans?.length) setPlans(cfg.plans);
        setPaypalStatus(cfg.paypal);

        if (!isFirebaseWebConfiguredNow() && cfg.firebaseWebConfig) {
          const applied = applyRuntimeFirebaseWebConfig(cfg.firebaseWebConfig);
          if (applied) {
            setLoadingAuth(true);
            setFirebaseConfigured(true);
            setFirebaseMissingVars([]);
            setLoadingFirebaseConfig(false);
            return;
          }
        }

        if (!isFirebaseWebConfiguredNow()) {
          const serverMissing = cfg.firebaseWebStatus?.missing;
          setFirebaseMissingVars(
            serverMissing?.length ? serverMissing : getMissingFirebaseWebVars()
          );
        }
        setLoadingFirebaseConfig(false);
      })
      .catch(() => {
        if (!active) return;
        setLoadingFirebaseConfig(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const refreshMembershipForUser = useCallback(async (targetUser: User | null) => {
    if (!targetUser) {
      setMembership(null);
      setIsPro(false);
      setPayments([]);
      setMembershipError(null);
      return;
    }

    setLoadingMembership(true);
    setMembershipError(null);
    try {
      const token = await targetUser.getIdToken();
      const snap = await fetchMyMembership(token);
      setMembership(snap.subscription);
      setIsPro(snap.isPro);
      setPayments(snap.payments);
      if (snap.plans?.length) setPlans(snap.plans);
      setPaypalStatus(snap.paypal);
    } catch (err) {
      setIsPro(false);
      setMembershipError(
        err instanceof Error
          ? err.message
          : "Could not verify Studio PRO membership right now."
      );
    } finally {
      setLoadingMembership(false);
    }
  }, []);

  const attemptPendingReferralAttribution = useCallback(
    async (targetUser: User, code: string) => {
      const flightKey = `${targetUser.uid}:${code}`;
      if (attributionInFlightRef.current === flightKey) return;
      attributionInFlightRef.current = flightKey;
      setAttributingReferral(true);

      try {
        const token = await targetUser.getIdToken();
        const result = await attributeReferralCode(token, code, "web");
        clearPendingReferralCode();
        setPendingReferralCode(null);
        setReferralAttributionFeedback({
          kind: "success",
          code: "ATTRIBUTED",
          text: result.message,
        });
      } catch (err) {
        if (err instanceof ReferralApiError) {
          if (TERMINAL_ATTRIBUTION_ERROR_CODES.has(err.code)) {
            clearPendingReferralCode();
            setPendingReferralCode(null);
            setReferralAttributionFeedback({
              kind: err.code === "ALREADY_REFERRED" ? "info" : "error",
              code: err.code,
              text: err.message,
            });
          } else {
            setReferralAttributionFeedback({
              kind: "error",
              code: err.code,
              text: err.message,
            });
          }
        } else {
          setReferralAttributionFeedback({
            kind: "error",
            text:
              err instanceof Error
                ? err.message
                : "Could not verify your referral code right now. We'll keep it saved to retry.",
          });
        }
      } finally {
        attributionInFlightRef.current = null;
        setAttributingReferral(false);
      }
    },
    []
  );

  useEffect(() => {
    if (!firebaseConfigured) {
      setLoadingAuth(false);
      return;
    }
    const auth = getFirebaseAuthInstance();
    if (!auth) {
      setLoadingAuth(false);
      return;
    }

    // Complete pending redirect sign-in (mobile Chrome / WhatsApp in-app browsers)
    void resolveGoogleRedirectResult();

    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setLoadingAuth(false);
      void refreshMembershipForUser(nextUser);
      if (nextUser) {
        const pendingCode = getPendingReferralCode();
        if (pendingCode) {
          setPendingReferralCode(pendingCode);
          void attemptPendingReferralAttribution(nextUser, pendingCode);
        }
      }
    });
    return () => unsub();
  }, [
    firebaseConfigured,
    refreshMembershipForUser,
    attemptPendingReferralAttribution,
  ]);

  const signInWithGoogle = useCallback(
    async (options?: { allowRedirectFallback?: boolean }) => {
      setAuthError(null);
      try {
        await signInWithGooglePopup(options);
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : "Google Sign-In failed.";
        if (!msg.toLowerCase().includes("popup-closed-by-user")) {
          setAuthError(msg);
        }
        throw err;
      }
    },
    []
  );

  const registerWithEmail = useCallback(
    async (email: string, password: string, displayName?: string) => {
      setAuthError(null);
      try {
        await registerWithEmailPassword(email, password, displayName);
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : "Account registration failed.";
        setAuthError(msg);
        throw err;
      }
    },
    []
  );

  const signInWithEmail = useCallback(async (email: string, password: string) => {
    setAuthError(null);
    try {
      await signInWithEmailPassword(email, password);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Sign-In failed.";
      setAuthError(msg);
      throw err;
    }
  }, []);

  const signOut = useCallback(async () => {
    setAuthError(null);
    await signOutFirebase();
    setMembership(null);
    setIsPro(false);
    setPayments([]);
    setReferralAttributionFeedback(null);
  }, []);

  const getIdToken = useCallback(
    async (forceRefresh = false): Promise<string | null> => {
      if (!user) return null;
      try {
        return await user.getIdToken(forceRefresh);
      } catch {
        return null;
      }
    },
    [user]
  );

  const refreshMembership = useCallback(async () => {
    await refreshMembershipForUser(user);
  }, [refreshMembershipForUser, user]);

  const applyMembershipUpdate = useCallback(
    (next: {
      isPro: boolean;
      subscription: SubscriptionState;
      payments?: PaymentRecord[];
    }) => {
      setIsPro(next.isPro);
      setMembership(next.subscription);
      if (next.payments) setPayments(next.payments);
    },
    []
  );

  const clearReferralAttributionFeedback = useCallback(() => {
    setReferralAttributionFeedback(null);
  }, []);

  const setPendingReferralCodeValue = useCallback((code: string | null) => {
    setPendingReferralCode(code);
  }, []);

  return (
    <AuthContext.Provider
      value={{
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
        pendingReferralCode,
        referralAttributionFeedback,
        attributingReferral,
        clearReferralAttributionFeedback,
        setPendingReferralCodeValue,
        signInWithGoogle,
        registerWithEmail,
        signInWithEmail,
        signOut,
        getIdToken,
        refreshMembership,
        applyMembershipUpdate,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return ctx;
}
