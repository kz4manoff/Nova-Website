import React from "react";
import { NovaLogo } from "./NovaLogo";
import { MinimalPineAccent } from "./ChristmasDecorations";
import { useSeasonalTheme } from "../context/SeasonalThemeContext";
import { siteConfig } from "../config/siteConfig";
import type { AppRoute } from "../types/navigation";

interface FooterProps {
  onNavigate: (route: AppRoute) => void;
}

const footerLinks: { route: AppRoute; label: string }[] = [
  { route: "home", label: "Home" },
  { route: "features", label: "Features" },
  { route: "download", label: "Download" },
  { route: "pro", label: "NOVA PRO" },
  { route: "about", label: "About" },
  { route: "support", label: "Support & FAQ" },
];

export const Footer: React.FC<FooterProps> = ({ onNavigate }) => {
  const { isChristmas } = useSeasonalTheme();

  return (
    <footer className="relative overflow-hidden border-t border-white/[0.07] bg-[#040406] mt-24">
      {isChristmas && (
        <>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[1px] bg-gradient-to-r from-transparent via-[#f3d285]/55 to-transparent"
          />
          <MinimalPineAccent className="hidden sm:block absolute bottom-0 left-4 w-10 h-14 opacity-40" />
          <MinimalPineAccent
            flip
            className="hidden sm:block absolute bottom-0 right-4 w-10 h-14 opacity-35"
          />
        </>
      )}

      <div className="relative max-w-6xl mx-auto px-6 py-14">
        <div
          className={`flex flex-col md:flex-row md:items-center justify-between gap-8 pb-10 border-b ${
            isChristmas ? "border-[#d4af6a]/15" : "border-white/[0.06]"
          }`}
        >
          <div className="space-y-3 max-w-sm">
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                onNavigate("home");
              }}
              className="inline-block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 rounded-lg"
            >
              <NovaLogo size="sm" />
            </a>
            <p className="text-sm text-zinc-400 leading-relaxed">
              {siteConfig.brand.heroDescription} Crafted for Android with a
              focus on local audio clarity and Liquid Glass calm.
            </p>
          </div>

          <nav
            aria-label="Footer navigation"
            className="flex flex-wrap items-center gap-x-7 gap-y-3"
          >
            {footerLinks.map((link) => (
              <a
                key={link.route}
                href={link.route === "home" ? "/" : `/${link.route}`}
                onClick={(e) => {
                  e.preventDefault();
                  onNavigate(link.route);
                }}
                className={`text-sm transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 rounded ${
                  isChristmas
                    ? "text-zinc-300 hover:text-[#f3d285]"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                {link.label}
              </a>
            ))}
          </nav>
        </div>

        <div className="pt-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs text-zinc-500">
          <div className="space-y-1">
            <p>{siteConfig.brand.copyright}</p>
            {isChristmas && (
              <p className="text-[#f2d28b]/90 font-medium">
                Merry Christmas &amp; Happy New Year from NOVA MUSIC ❤️
              </p>
            )}
          </div>
          <p>
            Designed &amp; Engineered by{" "}
            <span className="text-zinc-300 font-medium">
              {siteConfig.brand.developer}
            </span>
          </p>
        </div>
      </div>
    </footer>
  );
};
