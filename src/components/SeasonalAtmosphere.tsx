import React, { useMemo } from "react";
import { useSeasonalTheme } from "../context/SeasonalThemeContext";
import type { AppRoute } from "../types/navigation";

/**
 * Lightweight, site-wide ambient Christmas atmosphere layer.
 * Renders ONLY while the server-verified 7-day Christmas campaign is active.
 * Uses pure CSS compositor-only transform/opacity animations and respects
 * `prefers-reduced-motion`. Automatically softer on `/nova-control` so admin
 * tables and forms stay crisp and distraction-free.
 */
export const SeasonalAtmosphere: React.FC<{ activeRoute: AppRoute }> = ({
  activeRoute,
}) => {
  const { isChristmas } = useSeasonalTheme();
  const isAdmin = activeRoute === "nova-control";

  const flakes = useMemo(() => {
    const count = 24;
    return Array.from({ length: count }, (_, i) => {
      const seed = (i + 1) * 7919 + 104729;
      const r1 = ((seed * 17) % 1000) / 1000;
      const r2 = ((seed * 31) % 1000) / 1000;
      const r3 = ((seed * 53) % 1000) / 1000;
      const r4 = ((seed * 67) % 1000) / 1000;
      const isGold = i % 5 === 0;
      const size = isGold ? 2 + r1 * 2 : 1.6 + r1 * 2.6;
      return {
        id: i,
        leftPct: r2 * 98 + 1,
        size,
        duration: 14 + r3 * 14,
        delay: -(r4 * 22),
        drift: (r1 - 0.5) * 70,
        opacity: isGold ? 0.34 + r3 * 0.34 : 0.2 + r3 * 0.32,
        isGold,
        hideOnMobile: i >= 12,
      };
    });
  }, []);

  if (!isChristmas) return null;

  return (
    <div
      aria-hidden="true"
      className="seasonal-atmosphere pointer-events-none fixed inset-0 overflow-hidden select-none z-0"
    >
      {/* Subtle deep forest-green, crimson & champagne-gold atmospheric wash */}
      <div className="absolute -top-40 -left-32 w-[560px] h-[440px] rounded-full bg-[#0f3827]/32 blur-[140px]" />
      <div className="absolute -top-32 right-[-120px] w-[520px] h-[420px] rounded-full bg-[#5f0c16]/28 blur-[150px]" />
      <div className="absolute top-[38%] left-1/2 -translate-x-1/2 w-[680px] h-[360px] rounded-full bg-[#d4af6a]/[0.06] blur-[150px]" />
      <div className="absolute bottom-[-160px] left-[18%] w-[520px] h-[380px] rounded-full bg-[#0c2d20]/30 blur-[150px]" />
      <div className="absolute bottom-[-180px] right-[12%] w-[480px] h-[360px] rounded-full bg-[#4c0a12]/25 blur-[150px]" />

      {/* Delicate champagne-gold top horizon shimmer */}
      <div className="absolute inset-x-0 top-0 h-[1px] bg-gradient-to-r from-transparent via-[#f3d285]/45 to-transparent" />

      {/* Site-wide lightweight snowfall & gold dust (softer on admin panel) */}
      <div className={isAdmin ? "opacity-35" : "opacity-85"}>
        {flakes.map((f) => (
          <span
            key={f.id}
            className={`seasonal-global-flake absolute top-0 rounded-full ${
              f.hideOnMobile ? "hidden md:block" : ""
            }`}
            style={
              {
                left: `${f.leftPct}%`,
                width: `${f.size}px`,
                height: `${f.size}px`,
                backgroundColor: f.isGold ? "#f4d38c" : "#f8fafc",
                boxShadow: f.isGold
                  ? "0 0 8px rgba(244, 211, 140, 0.72)"
                  : "0 0 6px rgba(255, 255, 255, 0.45)",
                "--flake-duration": `${f.duration}s`,
                "--flake-delay": `${f.delay}s`,
                "--flake-drift": `${f.drift}px`,
                "--flake-opacity": String(f.opacity),
              } as React.CSSProperties
            }
          />
        ))}
      </div>
    </div>
  );
};
