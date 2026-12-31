import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Navbar } from "./components/Navbar";
import { Footer } from "./components/Footer";
import { HomePage } from "./pages/HomePage";
import { FeaturesPage } from "./pages/FeaturesPage";
import { DownloadPage } from "./pages/DownloadPage";
import { ProPage } from "./pages/ProPage";
import { AboutPage } from "./pages/AboutPage";
import { SupportPage } from "./pages/SupportPage";
import { RegisterPage } from "./pages/RegisterPage";
import { NovaControlPage } from "./pages/NovaControlPage";
import { applyPageSeo } from "./utils/seo";
import { DownloadStatsProvider } from "./context/DownloadStatsContext";
import { AuthProvider } from "./context/AuthContext";
import { SeasonalThemeProvider } from "./context/SeasonalThemeContext";
import { SeasonalAtmosphere } from "./components/SeasonalAtmosphere";
import { ChristmasPromoPopup } from "./components/ChristmasPromoPopup";
import { pathToRoute, routeToPath, type AppRoute } from "./types/navigation";

const seoByRoute: Record<
  AppRoute,
  { title: string; description: string; noIndex?: boolean }
> = {
  home: {
    title: "NOVA MUSIC — Your Music, Your Experience",
    description:
      "Discover NOVA MUSIC, a modern music player designed for a premium listening experience. Explore music, enjoy powerful audio features and download the latest version.",
  },
  features: {
    title: "Features — NOVA MUSIC Android Music Player",
    description:
      "Explore NOVA MUSIC features: smooth Liquid Glass UI, smart local library organization, multi-band audio controls, headphone detection, and playback gestures.",
  },
  download: {
    title: "Download NOVA MUSIC APK for Android",
    description:
      "Download the official NOVA MUSIC APK for Android directly from GitHub Releases. View latest version details, SHA-256 checksum verification, and install steps.",
  },
  pro: {
    title: "NOVA MUSIC Studio PRO — PayPal Subscriptions",
    description:
      "Unlock NOVA MUSIC Studio PRO audio engineering: Reverb & Spatial Effects, Advanced Equalizer, Smart Crossfade, Smart Shuffle, Gapless Playback, and Smart Silence Skip.",
  },
  register: {
    title: "Join NOVA MUSIC — Create Your Account",
    description:
      "Accept your NOVA MUSIC invite and create your account with Google or email to sync your playlists, audio settings, and Studio PRO access.",
  },
  about: {
    title: "About NOVA MUSIC — Design & Developer Story",
    description:
      "Learn about the vision and minimalist engineering behind NOVA MUSIC, an independent Android music player crafted by kz4man, Mohamed.",
  },
  support: {
    title: "Support & FAQ — NOVA MUSIC Android App",
    description:
      "Find answers on installing the NOVA MUSIC Android APK, automatic in-app updates, device compatibility, and direct support options.",
  },
  "nova-control": {
    title: "NOVA BROADCAST — Private Control Center",
    description: "Private internal notification management for NOVA MUSIC.",
    noIndex: true,
  },
};

export default function App() {
  const shouldReduceMotion = useReducedMotion();
  const [activeRoute, setActiveRoute] = useState<AppRoute>(() =>
    pathToRoute(window.location.pathname)
  );

  const navigate = useCallback((route: AppRoute) => {
    const nextPath = routeToPath[route];
    if (window.location.pathname !== nextPath) {
      window.history.pushState({ route }, "", nextPath);
    }
    setActiveRoute(route);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  useEffect(() => {
    const handlePopState = () => {
      setActiveRoute(pathToRoute(window.location.pathname));
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  useEffect(() => {
    const meta = seoByRoute[activeRoute];
    applyPageSeo({
      title: meta.title,
      description: meta.description,
      path: routeToPath[activeRoute],
      noIndex: Boolean(meta.noIndex),
    });
  }, [activeRoute]);

  const renderPage = () => {
    switch (activeRoute) {
      case "home":
        return <HomePage onNavigate={navigate} />;
      case "features":
        return <FeaturesPage onNavigate={navigate} />;
      case "download":
        return <DownloadPage onNavigate={navigate} />;
      case "pro":
        return <ProPage onNavigate={navigate} />;
      case "register":
        return <RegisterPage onNavigate={navigate} />;
      case "about":
        return <AboutPage onNavigate={navigate} />;
      case "support":
        return <SupportPage />;
      case "nova-control":
        return <NovaControlPage />;
    }
  };

  return (
    <SeasonalThemeProvider>
      <AuthProvider>
        <DownloadStatsProvider>
          <div className="nova-app-shell relative min-h-screen flex flex-col bg-[#050507] text-[#F4F6FB]">
            <SeasonalAtmosphere activeRoute={activeRoute} />
            <Navbar activeRoute={activeRoute} onNavigate={navigate} />

            <div className="relative z-10 flex-1">
              <AnimatePresence mode="wait">
                <motion.main
                  key={activeRoute}
                  initial={shouldReduceMotion ? false : { opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={shouldReduceMotion ? undefined : { opacity: 0, y: -8 }}
                  transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
                >
                  {renderPage()}
                </motion.main>
              </AnimatePresence>
            </div>

            <div className="relative z-10">
              <Footer onNavigate={navigate} />
            </div>
            <ChristmasPromoPopup activeRoute={activeRoute} onNavigate={navigate} />
          </div>
        </DownloadStatsProvider>
      </AuthProvider>
    </SeasonalThemeProvider>
  );
}
