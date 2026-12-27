import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import {
  applyRuntimeFirebaseWebConfig,
  getFirebaseAuthInstance,
  getMissingFirebaseWebVars,
  isFirebaseWebConfiguredNow,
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
  signInWithGoogle: () => Promise<void>;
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
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setLoadingAuth(false);
      void refreshMembershipForUser(nextUser);
    });
    return () => unsub();
  }, [firebaseConfigured, refreshMembershipForUser]);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    try {
      await signInWithGooglePopup();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Google Sign-In failed.";
      if (!msg.toLowerCase().includes("popup-closed-by-user")) {
        setAuthError(msg);
      }
      throw err;
    }
  }, []);

  const signOut = useCallback(async () => {
    setAuthError(null);
    await signOutFirebase();
    setMembership(null);
    setIsPro(false);
    setPayments([]);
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
        signInWithGoogle,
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
