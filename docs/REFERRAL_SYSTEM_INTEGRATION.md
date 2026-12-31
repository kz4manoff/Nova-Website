# NOVA MUSIC Invite & Referral System — Android Integration Contract (`kz4manoff/Nova-Music`)

The backend API, Cloudflare Pages Functions, Firestore schema, security rules, and `/register?ref=REFERRAL_CODE` web landing page live in `kz4manoff/Nova-Website`.

> **Important:** The `kz4manoff/Nova-Music` Android repository is **not** mounted in this workspace. Apply the contract below in the Android app's **Invite & Earn** screen and sign-up flow so Web and Android share one single source of truth.

---

## 1. Production Base URL & Invite Link Format

- **API Base URL:** `https://nova-website-1tg.pages.dev`
- **Shareable Invite Link:** `https://nova-website-1tg.pages.dev/register?ref={REFERRAL_CODE}`
  - Always returned verbatim by the backend in `inviteLink`.
  - **Never** construct invite links from `localhost`, preview domains, or hardcoded guesses.

---

## 2. Backend Endpoints

All authenticated routes require:
```http
Authorization: Bearer <firebase_id_token>
Content-Type: application/json
```

### A. `GET /api/referrals/me` (Authenticated)
Returns the signed-in user's permanent referral code (generated atomically on first call if absent), canonical production invite link, verified referral stats, masked recent referrals, and current Studio PRO entitlement summary.

```json
{
  "ok": true,
  "uid": "firebase_uid",
  "referralCode": "NOVA-ABCD2345",
  "inviteLink": "https://nova-website-1tg.pages.dev/register?ref=NOVA-ABCD2345",
  "rewardHoursPerReferral": 24,
  "stats": {
    "totalReferrals": 2,
    "totalRewardsGranted": 2,
    "totalRewardHoursEarned": 48,
    "bankedBonusHours": 0,
    "lastRewardAtEpochMs": 1798720000000
  },
  "referredBy": {
    "attributed": false,
    "referralCode": null,
    "attributedAtEpochMs": null
  },
  "recentReferrals": [
    {
      "id": "invitee_uid",
      "inviteeDisplayName": "Alex",
      "inviteeEmailMasked": "al***@gmail.com",
      "referralCode": "NOVA-ABCD2345",
      "status": "rewarded",
      "rewardHours": 24,
      "rewardGranted": true,
      "pendingRewardCredit": false,
      "attributedAtEpochMs": 1798720000000,
      "rewardedAtEpochMs": 1798720000000
    }
  ],
  "membership": {
    "isPro": true,
    "provider": "manual",
    "subscriptionStatus": "active",
    "expiresAtEpochMs": 1798806400000,
    "permanent": false
  }
}
```

### B. `GET /api/referrals/validate?code=NOVA-ABCD2345` (Public, Read-Only)
- Validates code format and existence **without** counting link clicks.
- `200 OK`: `{ "ok": true, "valid": true, "code": "NOVA-ABCD2345", "rewardHours": 24, "inviterDisplayName": "Mohamed" }`
- `400`: `INVALID_REFERRAL_CODE`
- `404`: `REFERRAL_CODE_NOT_FOUND`

### C. `POST /api/referrals/attribute` (Authenticated)
Call once right after a **new** user completes registration / Google Sign-In with a saved referral code.

Request body:
```json
{
  "referralCode": "NOVA-ABCD2345",
  "channel": "android"
}
```
Success (`200 OK`):
```json
{
  "ok": true,
  "attributed": true,
  "referralCode": "NOVA-ABCD2345",
  "status": "rewarded",
  "rewardGranted": true,
  "pendingRewardCredit": false,
  "rewardHours": 24,
  "attributedAtEpochMs": 1798720000000,
  "message": "Invite applied! Your friend just unlocked 24 hours of Studio PRO."
}
```

Error codes (`{ "ok": false, "code": "...", "error": "..." }`):
| HTTP | `code` | Meaning |
| --- | --- | --- |
| `400` | `INVALID_REFERRAL_CODE` | Malformed code |
| `400` | `SELF_REFERRAL` | User attempted to use their own code |
| `401` | `UNAUTHORIZED` | Missing/expired Firebase ID token |
| `404` | `REFERRAL_CODE_NOT_FOUND` | Unknown code |
| `409` | `ALREADY_REFERRED` | This Firebase UID was already attributed |
| `409` | `ACCOUNT_NOT_ELIGIBLE` | Account is older than 24 hours |
| `409` | `CONFLICT_RETRY` | Concurrent transaction conflict — retry |

---

## 3. Firestore Schema (All Client Writes Denied)

- `referral_codes/{code}` — server-only index (`code`, `ownerUid`, `createdAtEpochMs`)
- `referrals/{inviteeUid}` — server-only atomic ledger keyed strictly by `inviteeUid`
- `users/{uid}/private/referral` — owner read-only summary (`referralCode`, `inviteLink`, `totalReferrals`, `totalRewardsGranted`, `totalRewardHoursEarned`, `bankedBonusHours`, `referredByCode`)
- `users/{inviterUid}/private/referrals/items/{inviteeUid}` — owner read-only masked referral history
- `users/{inviterUid}/private/payments/items/referral_reward_{inviteeUid}` — reuses existing 6-segment ledger
- `users/{inviterUid}/private/entitlement` — extended by `+24h` (`source: "admin_grant"`, `tier: "PREMIUM"`, `serverVerified: true`) **only** when inviter does **not** already have an active PayPal subscription or permanent PRO grant. Paid/permanent plans are **never** overwritten or cancelled (the 24h reward is recorded in `bankedBonusHours`).

---

## 4. Required Android UI Fixes (`Invite & Earn`)

### Copy Invite Link
```kotlin
fun copyInviteLink(context: Context, inviteLink: String) {
    val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
    clipboard.setPrimaryClip(ClipData.newPlainText("NOVA MUSIC Invite Link", inviteLink))
    Toast.makeText(context, "Invite link copied!", Toast.LENGTH_SHORT).show()
}
```

### Share Invite Link via Android Sharesheet
```kotlin
fun shareInviteLink(context: Context, referralCode: String, inviteLink: String) {
    val shareMessage = buildString {
        append("Join me on NOVA MUSIC! ")
        append("Create your account with my invite link ($referralCode):\n")
        append(inviteLink)
    }
    val sendIntent = Intent(Intent.ACTION_SEND).apply {
        type = "text/plain"
        putExtra(Intent.EXTRA_SUBJECT, "Join NOVA MUSIC")
        putExtra(Intent.EXTRA_TEXT, shareMessage)
    }
    val chooser = Intent.createChooser(sendIntent, "Share NOVA MUSIC Invite")
    context.startActivity(chooser)
}
```

### Refresh & Error Handling Checklist
1. Call `GET /api/referrals/me` with `FirebaseAuth.getInstance().currentUser?.getIdToken(false)`.
2. Render `referralCode`, `inviteLink`, `stats.totalReferrals`, `stats.totalRewardHoursEarned`, `stats.bankedBonusHours`, `recentReferrals`, and `membership.isPro` / `membership.expiresAtEpochMs`.
3. Provide a manual Refresh action (and refresh on screen resume) so newly earned 24-hour Studio PRO rewards appear immediately.
4. Surface the backend's `error` message clearly in a Snackbar/inline state whenever loading, copying, or attribution fails.
5. Never touch or alter the Gift Code endpoints or redemption screen.
