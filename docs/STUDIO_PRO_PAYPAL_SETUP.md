# NOVA MUSIC Studio PRO & PayPal Integration — Deployment & Setup Guide

This guide covers everything needed to take the Studio PRO & PayPal subscription system from code to Sandbox testing and Live production on Cloudflare Pages (`nova-website-1tg.pages.dev`) and the existing Firebase project (`nova-broadcast`).

## 1. Required Cloudflare Pages Environment Variables & Secrets

Go to **Cloudflare Dashboard → Pages → Your Project → Settings → Variables and Secrets → Production** (and Preview if testing).

### A. Server-Side Secrets (NEVER prefix with `VITE_`)
| Name | Purpose |
| --- | --- |
| `FIREBASE_SERVICE_ACCOUNT` (or `FIREBASE_SERVICE_ACCOUNT_JSON`) | Service account JSON for project `nova-broadcast`. Used server-side for both FCM broadcasts and Firestore Studio PRO entitlement writes. |
| `NOVA_BROADCAST_ADMIN_CODE` | Already configured. Protects `/nova-control`. |
| `NOVA_BROADCAST_SESSION_SECRET` | Already configured. Signs `/nova-control` HttpOnly session cookies. |
| `PAYPAL_ENV` | `"sandbox"` for testing, `"live"` only after live plans + webhook are ready. |
| `PAYPAL_CLIENT_ID` | PayPal REST App Client ID. |
| `PAYPAL_CLIENT_SECRET` | PayPal REST App Secret (secret!). |
| `PAYPAL_PLAN_MONTHLY_ID` | PayPal Subscription Plan ID for **$5 / month**. |
| `PAYPAL_PLAN_YEARLY_ID` | PayPal Subscription Plan ID for **$69 / year**. |
| `PAYPAL_WEBHOOK_ID` | PayPal Webhook ID used to cryptographically verify webhook signatures. |
| `APP_ORIGIN` | `https://nova-website-1tg.pages.dev` (used for PayPal return/cancel URLs). |
| `NOVA_ADMIN_UIDS` | *(Optional)* Comma-separated Firebase UIDs allowed to call `/api/pro/admin/*` via Bearer token in addition to `/nova-control` session auth. |

### B. Public Firebase Web App Vars (Google Sign-In on Website)
In **Firebase Console → Project Settings (`nova-broadcast`) → General → Your apps → Web app**, create or copy your Web App config into Cloudflare Pages variables (these are public client identifiers, NOT secrets):
- `VITE_FIREBASE_API_KEY`
- `VITE_FIREBASE_AUTH_DOMAIN` (`nova-broadcast.firebaseapp.com`)
- `VITE_FIREBASE_PROJECT_ID` (`nova-broadcast`)
- `VITE_FIREBASE_STORAGE_BUCKET` (`nova-broadcast.firebasestorage.app`)
- `VITE_FIREBASE_MESSAGING_SENDER_ID` (`307641096386`)
- `VITE_FIREBASE_APP_ID`

Also add `nova-website-1tg.pages.dev` (and `localhost` for dev) under **Firebase Console → Authentication → Settings → Authorized domains**, and ensure **Google** sign-in provider is enabled.

> Important: Because Vite embeds `VITE_*` variables at build time, **trigger a new Cloudflare Pages deployment** after adding or changing them.

---

## 2. Firestore Collections & Security Rules

Deploy `/firestore.rules` to your `nova-broadcast` Firebase project:
```bash
firebase deploy --only firestore:rules --project nova-broadcast
```

Collections used:
- `users/{uid}/private/profile` — Google user profile (owner read/update non-privileged fields)
- `users/{uid}/private/entitlement` — **Android-compatible authoritative entitlement** (owner read-only; server-write-only)
- `users/{uid}/private/subscription` — Rich PayPal/manual billing record (owner read-only; server-write-only)
- `users/{uid}/private/payments/items/{paymentId}` — Verified payment & grant history (owner read-only; server-write-only)
- `paypal_subscriptions/{subscriptionId}` — Server-only index mapping PayPal ID → Firebase UID
- `paypal_webhook_events/{eventId}` — Server-only atomic webhook idempotency ledger
- `paypal_sales/{saleId}` — Server-only sale ID index for refund/reversal webhooks
- `nova_users/{uid}` — Server-only searchable directory for `/nova-control` Admin Manager
- `admin_audit_logs/{logId}` — Server-only immutable log of manual grants/revocations/expiry updates
- `admins/{uid}` — Optional Firebase UID admin allowlist (`{ active: true }`)

---

## 3. Required 2-Line Android Update (`kz4manoff/Nova-Music`)

In `app/src/main/java/com/novamusic/player/auth/AccountModels.kt`, add `"paypal_server"` to `TRUSTED_SOURCES` so the Android app accepts server-verified PayPal entitlements alongside `"admin_grant"`:

```kotlin
const val SOURCE_PAYPAL_SERVER = "paypal_server"

private val TRUSTED_SOURCES = setOf(
    SubscriptionEntitlement.SOURCE_PLAY_BILLING_SERVER,
    SubscriptionEntitlement.SOURCE_STRIPE_SERVER,
    SubscriptionEntitlement.SOURCE_PAYPAL_SERVER,
    SubscriptionEntitlement.SOURCE_ADMIN_GRANT
)
```

Also ensure `firebase-blueprint.json` / `firestore.rules` in the Android repo stays synced with `/firestore.rules` in this repo (manual admin grants using `source: "admin_grant"` already work immediately in the existing Android APK!).

---

## 4. PayPal Sandbox Setup Instructions

1. Open [developer.paypal.com](https://developer.paypal.com/dashboard/) → **Apps & Credentials → Sandbox**.
2. Create a REST API app named `NOVA MUSIC Sandbox`.
3. Copy **Client ID** → `PAYPAL_CLIENT_ID` and **Secret** → `PAYPAL_CLIENT_SECRET`.
4. Under **Sandbox → Business Accounts / Products & Plans** (or via PayPal REST API), create a Product (`NOVA MUSIC Studio PRO`) and two recurring billing plans:
   - Monthly plan: **$5.00 USD / month** → copy Plan ID to `PAYPAL_PLAN_MONTHLY_ID`.
   - Yearly plan: **$69.00 USD / year** → copy Plan ID to `PAYPAL_PLAN_YEARLY_ID`.
5. In your Sandbox app settings, add a **Webhook**:
   - URL: `https://nova-website-1tg.pages.dev/api/paypal/webhook`
   - Events:
     - `BILLING.SUBSCRIPTION.CREATED`
     - `BILLING.SUBSCRIPTION.ACTIVATED`
     - `BILLING.SUBSCRIPTION.UPDATED`
     - `BILLING.SUBSCRIPTION.RENEWED`
     - `BILLING.SUBSCRIPTION.RE-ACTIVATED`
     - `BILLING.SUBSCRIPTION.CANCELLED`
     - `BILLING.SUBSCRIPTION.SUSPENDED`
     - `BILLING.SUBSCRIPTION.EXPIRED`
     - `BILLING.SUBSCRIPTION.PAYMENT.FAILED`
     - `PAYMENT.SALE.COMPLETED`
     - `PAYMENT.SALE.REFUNDED`
     - `PAYMENT.SALE.REVERSED`
   - Copy the generated **Webhook ID** → `PAYPAL_WEBHOOK_ID`.
6. Set `PAYPAL_ENV=sandbox` and redeploy Cloudflare Pages.
7. Test using a Sandbox Personal buyer account from Developer Dashboard.

---

## 5. PayPal Live Production Setup Instructions

1. Switch Developer Dashboard to **Live**.
2. Create your Live REST API app (`NOVA MUSIC Live`) and copy Live **Client ID** and **Secret**.
3. Create the Live Product (`NOVA MUSIC Studio PRO`) and two Live recurring plans:
   - **$5.00 USD / month** → `PAYPAL_PLAN_MONTHLY_ID`
   - **$69.00 USD / year** → `PAYPAL_PLAN_YEARLY_ID`
4. Create the Live Webhook pointing to `https://nova-website-1tg.pages.dev/api/paypal/webhook` with the same 9 event types above, and copy **Webhook ID** → `PAYPAL_WEBHOOK_ID`.
5. Update Cloudflare Pages Production secrets and set `PAYPAL_ENV=live`, then redeploy.
6. Confirm `/api/pro/config` returns `"environment": "live"`, `"configured": true`, `"webhookConfigured": true`.

---

## 6. Security Notes
- `FIREBASE_SERVICE_ACCOUNT_JSON` and `PAYPAL_CLIENT_SECRET` never leave the server.
- Returning from PayPal (`?paypal_status=success&subscription_id=...`) **never** grants PRO by itself — the server fetches the subscription directly from PayPal's API, verifies account ownership and plan ID, and only updates Firestore from verified PayPal responses.
- Webhook signatures are verified against `/v1/notifications/verify-webhook-signature`, and duplicate event IDs are rejected atomically via `paypal_webhook_events/{eventId}`.
- **Listening Statistics** and **Premium Themes** remain **FREE** in NOVA MUSIC.
