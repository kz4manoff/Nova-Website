# Gift Code Redemption Integration Contract (Website & Android)

Both the NOVA Website Admin Dashboard and the NOVA MUSIC Android app share **one server-authoritative Firestore schema** and **one redemption API endpoint**.

## 1. Why direct Firestore redemption from Android fails
- `gift_codes/{codeHash}` is **server-only** (`allow read, write: if false;` in `firestore.rules`).
- Plaintext gift codes are **never stored** in Firestore. Document IDs are `SHA-256("nova-gift-code-v1:" + normalizedCode)`.
- `users/{uid}/private/entitlement` and `users/{uid}/private/subscription` are strictly **server-write-only**.
- Therefore, Android **must** call the shared backend endpoint below instead of querying Firestore directly.

## 2. Shared Redemption Endpoint

```http
POST https://nova-website-1tg.pages.dev/api/pro/gift-codes/redeem
Authorization: Bearer <Firebase ID Token>
Content-Type: application/json

{
  "code": "NOVA-ABCD-EFGH-JKLM",
  "channel": "android"
}
```

- Server verifies the Firebase ID token cryptographically and **always uses the token's `uid`**. Any client-supplied `uid` is ignored.
- Code normalization on server: removes zero-width chars, converts Unicode dashes (`–`, `—`, `−`) to `-`, trims whitespace, removes spaces, uppercases.

### Success Response (`200 OK`)
```json
{
  "ok": true,
  "redeemed": true,
  "isPro": true,
  "codeMasked": "NOVA-****-****-JKLM",
  "durationLabel": "30 Days",
  "durationHours": 720,
  "rewardExpiresAtEpochMs": 1798720000000,
  "expiresAtEpochMs": 1798720000000,
  "redeemedAtEpochMs": 1796128000000,
  "message": "Gift code redeemed! Studio PRO (30 Days) is now active on your account.",
  "subscription": { ... },
  "entitlement": {
    "uid": "<firebaseUid>",
    "tier": "PREMIUM",
    "status": "active",
    "productId": "studio_pro_gift",
    "expiresAtEpochMs": 1798720000000,
    "verifiedAtEpochMs": 1796128000000,
    "source": "admin_grant",
    "serverVerified": true
  },
  "paymentsEntry": { ... }
}
```

### Error Response (`400 / 401 / 403 / 404 / 409 / 500`)
Always returns both `error` and `message` with a machine-readable `code`:
```json
{
  "ok": false,
  "code": "CODE_EXPIRED",
  "error": "This gift code has expired.",
  "message": "This gift code has expired."
}
```

| HTTP | `code` | Meaning |
| --- | --- | --- |
| 400 | `EMPTY_CODE` / `INVALID_CODE` | Blank or malformed code |
| 401 | `AUTH_REQUIRED` / `INVALID_TOKEN` | Missing/expired Firebase ID token |
| 403 | `CODE_RESTRICTED` | Assigned to a different Firebase UID |
| 404 | `INVALID_CODE` | Code does not exist |
| 409 | `CODE_REVOKED` | Revoked by admin |
| 409 | `CODE_EXPIRED` | Past expiration timestamp |
| 409 | `ALREADY_REDEEMED` | Already redeemed by this UID |
| 409 | `CODE_EXHAUSTED` | Reached `maxRedemptions` |
| 409 | `ALREADY_PERMANENT` | User already has lifetime PRO |
| 409 | `PAYPAL_SUBSCRIPTION_PROTECTED` | Active PayPal subscription preserved |

## 3. Shared Firestore Collections
- `gift_codes/{sha256Hash}` — Hashed gift code definition (server-only)
- `gift_code_redemptions/{codeHash}__{uid}` — Atomic per-user redemption ledger (server-only)
- `users/{uid}/private/entitlement` — Authoritative entitlement read by Android & Web (owner read-only, server write-only)
- `users/{uid}/private/subscription` — Detailed subscription state (owner read-only, server write-only)
- `users/{uid}/private/payments/items/{paymentId}` — Payment, trial & gift history (6 alternating segments; owner read-only, server write-only)
- `nova_users/{uid}` — Admin directory summary (server-only)

## 4. Android Client Requirement (`kz4manoff/Nova-Music`)
In the Redeem Code screen:
1. Obtain a fresh Firebase ID token via `user.getIdToken(true)`.
2. `POST` `{ "code": input, "channel": "android" }` to `https://nova-website-1tg.pages.dev/api/pro/gift-codes/redeem`.
3. On non-2xx responses, parse `json.optString("error").ifBlank { json.optString("message") }` and display that exact message instead of a generic `"This gift code could not be redeemed."`.
4. On `200 OK`, trigger an immediate entitlement refresh reading `users/{uid}/private/entitlement` (or `GET /api/pro/membership`).
