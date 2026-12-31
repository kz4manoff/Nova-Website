import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

export type SeasonalThemeId = "default" | "christmas";
export type SeasonalCampaignStatus = "scheduled" | "active" | "expired";

export interface SeasonalCampaignPayload {
  campaignId: string;
  theme: SeasonalThemeId;
  active: boolean;
  status: SeasonalCampaignStatus;
  startAtEpochMs: number;
  endAtEpochMs: number;
  startAtIso: string;
  endAtIso: string;
  serverNowEpochMs: number;
  remainingMs: number;
  durationDays: number;
  source: "default" | "env";
}

interface SeasonalThemeContextValue {
  theme: SeasonalThemeId;
  active: boolean;
  isChristmas: boolean;
  loading: boolean;
  campaign: SeasonalCampaignPayload | null;
  remainingMs: number;
  refreshCampaign: () => Promise<void>;
}

const SeasonalThemeContext = createContext<SeasonalThemeContextValue>({
  theme: "default",
  active: false,
  isChristmas: false,
  loading: true,
  campaign: null,
  remainingMs: 0,
  refreshCampaign: async () => {},
});

const MAX_TIMEOUT_MS = 2_147_483_000; // Max safe 32-bit timer (~24.8 days)
const RESYNC_INTERVAL_MS = 10 * 60 * 1000; // Re-verify with server every 10 minutes

interface ServerClockAnchor {
  serverNowEpochMs: number;
  perfNowMs: number;
}

function getEstimatedServerNow(anchor: ServerClockAnchor | null): number | null {
  if (!anchor) return null;
  const elapsed = Math.max(0, performance.now() - anchor.perfNowMs);
  return anchor.serverNowEpochMs + elapsed;
}

function applyThemeAttribute(active: boolean) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (active) {
    if (root.dataset.seasonalTheme !== "christmas") {
      root.dataset.seasonalTheme = "christmas";
    }
  } else if (root.dataset.seasonalTheme !== undefined) {
    delete root.dataset.seasonalTheme;
  }
}

export const SeasonalThemeProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [campaign, setCampaign] = useState<SeasonalCampaignPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [isActive, setIsActive] = useState(false);
  const [remainingMs, setRemainingMs] = useState(0);

  const anchorRef = useRef<ServerClockAnchor | null>(null);
  const transitionTimerRef = useRef<number | null>(null);

  const clearTransitionTimer = useCallback(() => {
    if (transitionTimerRef.current !== null) {
      window.clearTimeout(transitionTimerRef.current);
      transitionTimerRef.current = null;
    }
  }, []);

  const syncFromCampaign = useCallback(
    (payload: SeasonalCampaignPayload | null) => {
      clearTransitionTimer();

      if (!payload) {
        anchorRef.current = null;
        setCampaign(null);
        setIsActive(false);
        setRemainingMs(0);
        applyThemeAttribute(false);
        return;
      }

      const anchor: ServerClockAnchor = {
        serverNowEpochMs: payload.serverNowEpochMs,
        perfNowMs: performance.now(),
      };
      anchorRef.current = anchor;
      setCampaign(payload);

      const estNow = getEstimatedServerNow(anchor) ?? payload.serverNowEpochMs;
      const withinWindow =
        payload.active &&
        payload.theme === "christmas" &&
        estNow >= payload.startAtEpochMs &&
        estNow < payload.endAtEpochMs;

      if (withinWindow) {
        const msLeft = Math.max(0, payload.endAtEpochMs - estNow);
        setIsActive(true);
        setRemainingMs(msLeft);
        applyThemeAttribute(true);

        // Automatically revert to original NOVA MUSIC theme at exact expiry
        const waitMs = Math.min(Math.max(1000, msLeft + 250), MAX_TIMEOUT_MS);
        transitionTimerRef.current = window.setTimeout(() => {
          const checkNow = getEstimatedServerNow(anchorRef.current);
          if (checkNow !== null && checkNow >= payload.endAtEpochMs) {
            setIsActive(false);
            setRemainingMs(0);
            setCampaign((prev) =>
              prev
                ? {
                    ...prev,
                    theme: "default",
                    active: false,
                    status: "expired",
                    remainingMs: 0,
                  }
                : null
            );
            applyThemeAttribute(false);
          }
          // Re-verify against server authority as soon as boundary hits
          void fetchCampaignRef.current();
        }, waitMs);
      } else {
        setIsActive(false);
        setRemainingMs(0);
        applyThemeAttribute(false);

        // If scheduled in the near future, schedule server re-check at start boundary
        if (payload.status === "scheduled" && payload.startAtEpochMs > estNow) {
          const waitUntilStart = Math.min(
            Math.max(1000, payload.startAtEpochMs - estNow + 250),
            MAX_TIMEOUT_MS
          );
          transitionTimerRef.current = window.setTimeout(() => {
            void fetchCampaignRef.current();
          }, waitUntilStart);
        }
      }
    },
    [clearTransitionTimer]
  );

  const fetchCampaignRef = useRef<() => Promise<void>>(async () => {});

  const refreshCampaign = useCallback(async () => {
    try {
      const response = await fetch("/api/theme/campaign", {
        method: "GET",
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const data = (await response.json()) as SeasonalCampaignPayload;
      if (
        typeof data?.serverNowEpochMs !== "number" ||
        typeof data?.startAtEpochMs !== "number" ||
        typeof data?.endAtEpochMs !== "number"
      ) {
        throw new Error("Invalid campaign payload");
      }
      syncFromCampaign(data);
    } catch {
      // Fail closed to original theme if campaign API is unreachable
      syncFromCampaign(null);
    } finally {
      setLoading(false);
    }
  }, [syncFromCampaign]);

  useEffect(() => {
    fetchCampaignRef.current = refreshCampaign;
  }, [refreshCampaign]);

  useEffect(() => {
    void refreshCampaign();

    const interval = window.setInterval(() => {
      void refreshCampaign();
    }, RESYNC_INTERVAL_MS);

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        void refreshCampaign();
      }
    };

    const handleFocus = () => {
      void refreshCampaign();
    };

    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("focus", handleFocus);

    return () => {
      clearTransitionTimer();
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("focus", handleFocus);
    };
  }, [clearTransitionTimer, refreshCampaign]);

  // Periodically refresh displayed remainingMs from monotonic server clock anchor
  useEffect(() => {
    if (!isActive || !campaign) return;
    const tick = window.setInterval(() => {
      const estNow = getEstimatedServerNow(anchorRef.current);
      if (estNow === null) return;
      const msLeft = Math.max(0, campaign.endAtEpochMs - estNow);
      setRemainingMs(msLeft);
      if (msLeft <= 0) {
        setIsActive(false);
        applyThemeAttribute(false);
        void refreshCampaign();
      }
    }, 60_000);
    return () => window.clearInterval(tick);
  }, [campaign, isActive, refreshCampaign]);

  // Ensure data attribute is cleaned up if provider unmounts
  useEffect(() => {
    return () => {
      applyThemeAttribute(false);
    };
  }, []);

  const value = useMemo<SeasonalThemeContextValue>(
    () => ({
      theme: isActive ? "christmas" : "default",
      active: isActive,
      isChristmas: isActive,
      loading,
      campaign,
      remainingMs,
      refreshCampaign,
    }),
    [campaign, isActive, loading, refreshCampaign, remainingMs]
  );

  return (
    <SeasonalThemeContext.Provider value={value}>
      {children}
    </SeasonalThemeContext.Provider>
  );
};

export function useSeasonalTheme(): SeasonalThemeContextValue {
  return useContext(SeasonalThemeContext);
}
