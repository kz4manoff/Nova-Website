import "dotenv/config";
import express, { type Request as ExpressRequest, type Response as ExpressResponse } from "express";
import http from "node:http";
import path from "node:path";
import { createServer as createViteServer } from "vite";
import type { ProEnv } from "./server/pro/env.ts";
import { onRequestPost as authPost } from "./functions/api/broadcast/auth.ts";
import { onRequestGet as sessionGet } from "./functions/api/broadcast/session.ts";
import { onRequestPost as logoutPost } from "./functions/api/broadcast/logout.ts";
import { onRequestGet as overviewGet } from "./functions/api/broadcast/overview.ts";
import { onRequestPost as sendPost } from "./functions/api/broadcast/send.ts";
import { onRequestPost as testDevicePost } from "./functions/api/broadcast/test-device.ts";
import {
  onRequestPost as registerDevicePost,
  onRequestDelete as registerDeviceDelete,
} from "./functions/api/broadcast/devices/register.ts";
import {
  onRequestGet as downloadsGet,
  onRequestPost as downloadsPost,
} from "./functions/api/downloads.ts";
import { onRequestGet as proConfigGet } from "./functions/api/pro/config.ts";
import { onRequestGet as proMembershipGet } from "./functions/api/pro/membership.ts";
import { onRequestPost as proSubCreatePost } from "./functions/api/pro/subscriptions/create.ts";
import { onRequestPost as proSubVerifyPost } from "./functions/api/pro/subscriptions/verify.ts";
import { onRequestPost as proSubCancelPost } from "./functions/api/pro/subscriptions/cancel.ts";
import { onRequestPost as paypalWebhookPost } from "./functions/api/paypal/webhook.ts";
import { onRequestGet as proAdminUsersGet } from "./functions/api/pro/admin/users.ts";
import { onRequestGet as proAdminUserDetailGet } from "./functions/api/pro/admin/users/[uid].ts";
import { onRequestPost as proAdminMembershipPost } from "./functions/api/pro/admin/membership.ts";
import { onRequestGet as proAdminPayPalDiagGet } from "./functions/api/pro/admin/paypal-diagnostics.ts";
import {
  onRequestGet as proAdminGiftCodesGet,
  onRequestPost as proAdminGiftCodesPost,
} from "./functions/api/pro/admin/gift-codes/index.ts";
import {
  onRequestGet as proAdminGiftCodeDetailGet,
  onRequestPost as proAdminGiftCodeDetailPost,
} from "./functions/api/pro/admin/gift-codes/[id].ts";
import {
  onRequestPost as proGiftCodeRedeemPost,
  onRequestOptions as proGiftCodeRedeemOptions,
  onRequest as proGiftCodeRedeemFallback,
} from "./functions/api/pro/gift-codes/redeem.ts";
import {
  onRequestPost as rewardsRedeemPost,
  onRequestOptions as rewardsRedeemOptions,
  onRequest as rewardsRedeemFallback,
} from "./functions/api/rewards/redeem.ts";
import {
  onRequestGet as rewardsStatusGet,
  onRequestOptions as rewardsStatusOptions,
} from "./functions/api/rewards/status.ts";
import {
  onRequestPost as rewardsReferralPost,
  onRequestOptions as rewardsReferralOptions,
} from "./functions/api/rewards/referral.ts";
import {
  onRequestPost as rewardsWelcomePost,
  onRequestOptions as rewardsWelcomeOptions,
} from "./functions/api/rewards/welcome.ts";
import {
  onRequestGet as proTrialGet,
  onRequestPost as proTrialPost,
} from "./functions/api/pro/trial.ts";
import { onRequestGet as themeCampaignGet } from "./functions/api/theme/campaign.ts";
import {
  onRequestGet as referralsMeGet,
  onRequestOptions as referralsMeOptions,
} from "./functions/api/referrals/me.ts";
import {
  onRequestGet as referralsValidateGet,
  onRequestOptions as referralsValidateOptions,
} from "./functions/api/referrals/validate.ts";
import {
  onRequestPost as referralsAttributePost,
  onRequestOptions as referralsAttributeOptions,
} from "./functions/api/referrals/attribute.ts";

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === "production";

type PagesHandler = (ctx: {
  request: Request;
  env: ProEnv;
  params?: Record<string, string>;
}) => Promise<Response>;

function buildServerEnv(): ProEnv {
  return {
    NOVA_BROADCAST_ADMIN_CODE: process.env.NOVA_BROADCAST_ADMIN_CODE,
    NOVA_BROADCAST_SESSION_SECRET: process.env.NOVA_BROADCAST_SESSION_SECRET,
    NOVA_ANDROID_REG_KEY: process.env.NOVA_ANDROID_REG_KEY,
    NOVA_BROADCAST_CLIENT_KEY: process.env.NOVA_BROADCAST_CLIENT_KEY,
    FIREBASE_SERVICE_ACCOUNT: process.env.FIREBASE_SERVICE_ACCOUNT,
    FIREBASE_SERVICE_ACCOUNT_JSON: process.env.FIREBASE_SERVICE_ACCOUNT_JSON,
    FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID,
    FIREBASE_CLIENT_EMAIL: process.env.FIREBASE_CLIENT_EMAIL,
    FIREBASE_PRIVATE_KEY: process.env.FIREBASE_PRIVATE_KEY,
    FIRESTORE_DATABASE_ID: process.env.FIRESTORE_DATABASE_ID,
    VITE_FIREBASE_API_KEY: process.env.VITE_FIREBASE_API_KEY,
    VITE_FIREBASE_AUTH_DOMAIN: process.env.VITE_FIREBASE_AUTH_DOMAIN,
    VITE_FIREBASE_PROJECT_ID: process.env.VITE_FIREBASE_PROJECT_ID,
    VITE_FIREBASE_STORAGE_BUCKET: process.env.VITE_FIREBASE_STORAGE_BUCKET,
    VITE_FIREBASE_MESSAGING_SENDER_ID: process.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    VITE_FIREBASE_APP_ID: process.env.VITE_FIREBASE_APP_ID,
    PAYPAL_ENV: process.env.PAYPAL_ENV,
    PAYPAL_CLIENT_ID: process.env.PAYPAL_CLIENT_ID,
    PAYPAL_CLIENT_SECRET: process.env.PAYPAL_CLIENT_SECRET,
    PAYPAL_PLAN_MONTHLY_ID: process.env.PAYPAL_PLAN_MONTHLY_ID,
    PAYPAL_PLAN_YEARLY_ID: process.env.PAYPAL_PLAN_YEARLY_ID,
    PAYPAL_WEBHOOK_ID: process.env.PAYPAL_WEBHOOK_ID,
    APP_URL: process.env.APP_URL,
    APP_ORIGIN: process.env.APP_ORIGIN,
    NOVA_ADMIN_UIDS: process.env.NOVA_ADMIN_UIDS,
    GIFT_CODE_ENCRYPTION_KEY: process.env.GIFT_CODE_ENCRYPTION_KEY,
    CHRISTMAS_THEME_START_ISO: process.env.CHRISTMAS_THEME_START_ISO,
    CHRISTMAS_THEME_END_ISO: process.env.CHRISTMAS_THEME_END_ISO,
  };
}

function adaptPagesFunction(handler: PagesHandler) {
  return async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      const protocol =
        req.get("x-forwarded-proto") || (req.secure ? "https" : "http");
      const host = req.get("host") || `localhost:${PORT}`;
      const fullUrl = `${protocol}://${host}${req.originalUrl}`;

      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (Array.isArray(value)) {
          for (const item of value) headers.append(key, item);
        } else if (typeof value === "string") {
          headers.set(key, value);
        }
      }

      const method = req.method.toUpperCase();
      const hasBody = method !== "GET" && method !== "HEAD";
      let bodyInit: string | undefined;
      if (hasBody && req.body !== undefined) {
        bodyInit =
          typeof req.body === "string" ? req.body : JSON.stringify(req.body);
      }

      const webRequest = new Request(fullUrl, {
        method,
        headers,
        body: bodyInit,
      });

      const webResponse = await handler({
        request: webRequest,
        env: buildServerEnv(),
        params: req.params,
      });

      res.status(webResponse.status);

      const anyHeaders = webResponse.headers as Headers & {
        getSetCookie?: () => string[];
      };
      const setCookies =
        typeof anyHeaders.getSetCookie === "function"
          ? anyHeaders.getSetCookie()
          : [];
      if (setCookies.length > 0) {
        res.setHeader("Set-Cookie", setCookies);
      }

      webResponse.headers.forEach((value, key) => {
        if (key.toLowerCase() === "set-cookie" && setCookies.length > 0) {
          return;
        }
        res.setHeader(key, value);
      });

      const arrayBuf = await webResponse.arrayBuffer();
      res.send(Buffer.from(arrayBuf));
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Internal server error.";
      res.status(500).json({ error: message });
    }
  };
}

async function startServer() {
  const app = express();
  app.set("trust proxy", true);
  app.use(express.json({ limit: "1mb" }));

  // NOVA BROADCAST Admin & Device APIs
  app.get("/api/broadcast/session", adaptPagesFunction(sessionGet));
  app.post("/api/broadcast/auth", adaptPagesFunction(authPost));
  app.post("/api/broadcast/logout", adaptPagesFunction(logoutPost));
  app.get("/api/broadcast/overview", adaptPagesFunction(overviewGet));
  app.post("/api/broadcast/send", adaptPagesFunction(sendPost));
  app.post("/api/broadcast/test-device", adaptPagesFunction(testDevicePost));
  app.post("/api/broadcast/devices/register", adaptPagesFunction(registerDevicePost));
  app.delete("/api/broadcast/devices/register", adaptPagesFunction(registerDeviceDelete));

  // NOVA Studio PRO & PayPal Subscription APIs
  app.get("/api/pro/config", adaptPagesFunction(proConfigGet));
  app.get("/api/pro/membership", adaptPagesFunction(proMembershipGet));
  app.post("/api/pro/subscriptions/create", adaptPagesFunction(proSubCreatePost));
  app.post("/api/pro/subscriptions/verify", adaptPagesFunction(proSubVerifyPost));
  app.post("/api/pro/subscriptions/cancel", adaptPagesFunction(proSubCancelPost));
  app.post("/api/paypal/webhook", adaptPagesFunction(paypalWebhookPost));

  // Studio PRO Admin Management APIs (/nova-control)
  app.get("/api/pro/admin/users", adaptPagesFunction(proAdminUsersGet));
  app.get("/api/pro/admin/users/:uid", adaptPagesFunction(proAdminUserDetailGet));
  app.post("/api/pro/admin/membership", adaptPagesFunction(proAdminMembershipPost));
  app.get("/api/pro/admin/paypal-diagnostics", adaptPagesFunction(proAdminPayPalDiagGet));

  // Studio PRO Gift Code Manager & Shared Redemption APIs
  app.get("/api/pro/admin/gift-codes", adaptPagesFunction(proAdminGiftCodesGet));
  app.post("/api/pro/admin/gift-codes", adaptPagesFunction(proAdminGiftCodesPost));
  app.get("/api/pro/admin/gift-codes/:id", adaptPagesFunction(proAdminGiftCodeDetailGet));
  app.post("/api/pro/admin/gift-codes/:id", adaptPagesFunction(proAdminGiftCodeDetailPost));
  app.options("/api/pro/gift-codes/redeem", adaptPagesFunction(proGiftCodeRedeemOptions));
  app.post("/api/pro/gift-codes/redeem", adaptPagesFunction(proGiftCodeRedeemPost));
  app.all("/api/pro/gift-codes/redeem", adaptPagesFunction(proGiftCodeRedeemFallback));

  // Android Rewards compatibility APIs (exact paths called by kz4manoff/Nova-Music RewardsRepository.kt)
  app.options("/api/rewards/redeem", adaptPagesFunction(rewardsRedeemOptions));
  app.post("/api/rewards/redeem", adaptPagesFunction(rewardsRedeemPost));
  app.all("/api/rewards/redeem", adaptPagesFunction(rewardsRedeemFallback));
  app.options("/api/rewards/status", adaptPagesFunction(rewardsStatusOptions));
  app.get("/api/rewards/status", adaptPagesFunction(rewardsStatusGet));
  app.options("/api/rewards/referral", adaptPagesFunction(rewardsReferralOptions));
  app.post("/api/rewards/referral", adaptPagesFunction(rewardsReferralPost));
  app.options("/api/rewards/welcome", adaptPagesFunction(rewardsWelcomeOptions));
  app.post("/api/rewards/welcome", adaptPagesFunction(rewardsWelcomePost));

  // Studio PRO 7-Day Free Trial (Christmas Special Edition)
  app.get("/api/pro/trial", adaptPagesFunction(proTrialGet));
  app.post("/api/pro/trial", adaptPagesFunction(proTrialPost));

  // Server-authoritative 7-day seasonal theme campaign status
  app.get("/api/theme/campaign", adaptPagesFunction(themeCampaignGet));

  // NOVA MUSIC Invite & Referral System APIs
  app.options("/api/referrals/me", adaptPagesFunction(referralsMeOptions));
  app.get("/api/referrals/me", adaptPagesFunction(referralsMeGet));
  app.options("/api/referrals/validate", adaptPagesFunction(referralsValidateOptions));
  app.get("/api/referrals/validate", adaptPagesFunction(referralsValidateGet));
  app.options("/api/referrals/attribute", adaptPagesFunction(referralsAttributeOptions));
  app.post("/api/referrals/attribute", adaptPagesFunction(referralsAttributePost));

  // Persistent APK Download Counter API
  app.get("/api/downloads", adaptPagesFunction(downloadsGet));
  app.post("/api/downloads", adaptPagesFunction(downloadsPost));

  // Any unmatched /api/* path should always return JSON 404, never index.html
  app.all("/api/*", (_req, res) => {
    res.status(404).json({ error: "API endpoint not found." });
  });

  const httpServer = http.createServer(app);

  if (!isProduction) {
    const disableHmr = process.env.DISABLE_HMR === "true";
    const useSecureProxyWs =
      process.env.VITE_HMR_PROTOCOL === "wss" || Boolean(process.env.K_SERVICE);

    // Vite 8 still injects /@vite/client and unconditionally runs transport.connect()
    // toward port 24678 even when server.hmr === false and server.ws === false.
    // Only when DISABLE_HMR=true, short-circuit that client connection call while
    // keeping style helpers, ErrorOverlay, and createHotContext exports intact.
    const disableHmrClientConnectPlugin = {
      name: "nova:disable-hmr-client-connect",
      apply: "serve" as const,
      enforce: "post" as const,
      transform(code: string, id: string) {
        const normalizedId = id.split("?")[0].replace(/\\/g, "/");
        if (!normalizedId.endsWith("/vite/dist/client/client.mjs")) {
          return null;
        }
        const connectCall = "transport.connect(createHMRHandler(handleMessage));";
        if (!code.includes(connectCall)) {
          return null;
        }
        return {
          code: code.replace(
            connectCall,
            "/* HMR WebSocket disabled because DISABLE_HMR=true */"
          ),
          map: null,
        };
      },
    };

    const vite = await createViteServer({
      plugins: disableHmr ? [disableHmrClientConnectPlugin] : [],
      server: {
        middlewareMode: true,
        // Use Vite 8's server.ws.* API (server.hmr.* socket options are deprecated).
        // Attach WebSocket upgrades directly to Express's httpServer so reverse proxies
        // forwarding PORT handle ws/wss upgrades without targeting unexposed port 24678.
        hmr: !disableHmr,
        ws: disableHmr
          ? false
          : useSecureProxyWs
          ? {
              server: httpServer,
              protocol: "wss",
              clientPort: 443,
            }
          : {
              server: httpServer,
            },
        watch: disableHmr ? null : {},
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`NOVA MUSIC server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
