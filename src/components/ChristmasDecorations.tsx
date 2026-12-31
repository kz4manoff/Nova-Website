import React, { useMemo } from "react";

/**
 * Restrained, luxury holiday decorative elements for NOVA MUSIC Christmas Special.
 * Pure CSS/SVG compositor-only animations respecting prefers-reduced-motion.
 */

export const ChristmasSnowfall: React.FC<{
  count?: number;
  distancePx?: number;
  includeGoldParticles?: boolean;
}> = ({ count = 24, distancePx = 460, includeGoldParticles = true }) => {
  const flakes = useMemo(() => {
    // Deterministic pseudo-random distribution so particles never jump across renders
    return Array.from({ length: count }, (_, i) => {
      const seed = (i + 1) * 9301 + 49297;
      const r1 = ((seed * 13) % 1000) / 1000;
      const r2 = ((seed * 29) % 1000) / 1000;
      const r3 = ((seed * 47) % 1000) / 1000;
      const r4 = ((seed * 71) % 1000) / 1000;
      const isGold = includeGoldParticles && i % 4 === 0;
      const size = isGold ? 2 + r1 * 2.2 : 1.8 + r1 * 2.6;
      return {
        id: i,
        leftPct: r2 * 98 + 1,
        size,
        duration: 8 + r3 * 9,
        delay: -(r4 * 12),
        drift: (r1 - 0.5) * 44,
        opacity: isGold ? 0.45 + r3 * 0.4 : 0.25 + r3 * 0.38,
        isGold,
      };
    });
  }, [count, includeGoldParticles]);

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden select-none"
    >
      {flakes.map((f) => (
        <span
          key={f.id}
          className="christmas-snow-flake absolute top-0 rounded-full"
          style={
            {
              left: `${f.leftPct}%`,
              width: `${f.size}px`,
              height: `${f.size}px`,
              backgroundColor: f.isGold ? "#f2d28b" : "#f8fafc",
              boxShadow: f.isGold
                ? "0 0 8px rgba(242, 210, 139, 0.85)"
                : "0 0 5px rgba(255, 255, 255, 0.55)",
              "--flake-duration": `${f.duration}s`,
              "--flake-delay": `${f.delay}s`,
              "--flake-drift": `${f.drift}px`,
              "--flake-opacity": String(f.opacity),
              "--snow-distance": `${distancePx}px`,
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  );
};

export const ChristmasLightsGarland: React.FC<{ className?: string }> = ({
  className = "",
}) => {
  const bulbs = [
    { x: 48, y: 20, color: "#f6d88b", delay: "0s" },
    { x: 112, y: 31, color: "#ff5c66", delay: "0.7s" },
    { x: 186, y: 28, color: "#f6d88b", delay: "1.4s" },
    { x: 262, y: 18, color: "#ffe7b3", delay: "2.1s" },
    { x: 344, y: 26, color: "#f6d88b", delay: "0.4s" },
    { x: 422, y: 33, color: "#ff5c66", delay: "1.8s" },
    { x: 506, y: 22, color: "#f6d88b", delay: "1.1s" },
    { x: 586, y: 29, color: "#ffe7b3", delay: "2.5s" },
    { x: 668, y: 31, color: "#ff5c66", delay: "0.9s" },
    { x: 750, y: 19, color: "#f6d88b", delay: "1.6s" },
  ];

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none select-none overflow-hidden ${className}`}
    >
      <svg
        viewBox="0 0 800 44"
        fill="none"
        preserveAspectRatio="xMidYMin slice"
        className="w-full h-11 opacity-85"
      >
        <path
          d="M0 10 Q110 42 262 18 Q420 46 506 22 Q650 44 800 10"
          stroke="rgba(218, 181, 108, 0.35)"
          strokeWidth="1.2"
        />
        {bulbs.map((b, i) => (
          <g key={i}>
            <circle
              cx={b.x}
              cy={b.y}
              r="7.5"
              fill={b.color}
              opacity="0.16"
              className="christmas-light-bulb"
              style={
                {
                  "--bulb-delay": b.delay,
                  "--bulb-duration": `${3 + (i % 3) * 0.7}s`,
                } as React.CSSProperties
              }
            />
            <circle
              cx={b.x}
              cy={b.y}
              r="2.4"
              fill={b.color}
              className="christmas-light-bulb"
              style={
                {
                  "--bulb-delay": b.delay,
                  "--bulb-duration": `${3 + (i % 3) * 0.7}s`,
                } as React.CSSProperties
              }
            />
          </g>
        ))}
      </svg>
    </div>
  );
};

export const MinimalPineAccent: React.FC<{
  className?: string;
  flip?: boolean;
}> = ({ className = "", flip = false }) => (
  <svg
    aria-hidden="true"
    viewBox="0 0 64 84"
    fill="none"
    className={`pointer-events-none select-none ${flip ? "-scale-x-100" : ""} ${className}`}
  >
    {/* Minimalist geometric evergreen silhouette with tiny champagne-gold star */}
    <path
      d="M32 10 L46 31 H39 L51 50 H42 L55 70 H9 L22 50 H13 L25 31 H18 Z"
      fill="rgba(16, 42, 30, 0.55)"
      stroke="rgba(212, 175, 106, 0.38)"
      strokeWidth="1"
      strokeLinejoin="round"
    />
    <rect
      x="29"
      y="70"
      width="6"
      height="9"
      rx="1"
      fill="rgba(82, 54, 34, 0.7)"
    />
    <path
      d="M32 2 L33.8 6.8 L38.8 7.1 L34.9 10.2 L36.1 15 L32 12.2 L27.9 15 L29.1 10.2 L25.2 7.1 L30.2 6.8 Z"
      fill="#f3d285"
    />
    <circle cx="26" cy="40" r="1.8" fill="#ff5460" opacity="0.85" />
    <circle cx="38" cy="45" r="1.6" fill="#f6d88b" opacity="0.9" />
    <circle cx="24" cy="60" r="1.8" fill="#f6d88b" opacity="0.85" />
    <circle cx="40" cy="61" r="1.7" fill="#ff5460" opacity="0.85" />
  </svg>
);
