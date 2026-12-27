/**
 * PayPal Webhook Receiver — verifies webhook signatures server-side,
 * prevents duplicate processing via atomic Firestore event claiming,
 * fetches authoritative subscription state directly from PayPal API,
 * and updates Firestore membership + Android entitlement accordingly.
 */
import { jsonResponse } from "../../../server/broadcast/cryptoAuth";
import {
  getPayPalSubscription,
  inspectPayPalConfig,
  verifyPayPalWebhookSignature,
} from "../../../server/paypal/paypalClient";
import type { ProEnv } from "../../../server/pro/env";
import {
  applyVerifiedPayPalSubscription,
  claimWebhookEvent,
  markWebhookEventProcessed,
  resolveSaleForRefundWebhook,
  resolveUidForWebhook,
} from "../../../server/pro/membershipService";

const HANDLED_EVENTS = new Set([
  "BILLING.SUBSCRIPTION.CREATED",
  "BILLING.SUBSCRIPTION.ACTIVATED",
  "BILLING.SUBSCRIPTION.UPDATED",
  "BILLING.SUBSCRIPTION.RENEWED",
  "BILLING.SUBSCRIPTION.RE-ACTIVATED",
  "BILLING.SUBSCRIPTION.CANCELLED",
  "BILLING.SUBSCRIPTION.SUSPENDED",
  "BILLING.SUBSCRIPTION.EXPIRED",
  "BILLING.SUBSCRIPTION.PAYMENT.FAILED",
  "PAYMENT.SALE.COMPLETED",
  "PAYMENT.SALE.REFUNDED",
  "PAYMENT.SALE.REVERSED",
]);

export const onRequestPost = async ({
  request,
  env,
}: {
  request: Request;
  env: ProEnv;
}): Promise<Response> => {
  const ppStatus = inspectPayPalConfig(env);
  if (!ppStatus.configured || !ppStatus.webhookConfigured) {
    return jsonResponse(
      { error: "PayPal webhook verification is not fully configured." },
      503
    );
  }

  let event: Record<string, unknown>;
  try {
    event = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: "Invalid JSON webhook payload." }, 400);
  }

  const eventId = typeof event.id === "string" ? event.id.trim() : "";
  const eventType =
    typeof event.event_type === "string" ? event.event_type.trim().toUpperCase() : "";

  if (!eventId || !eventType) {
    return jsonResponse({ error: "Webhook missing id or event_type." }, 400);
  }

  // 1) Cryptographically verify signature with PayPal before trusting payload
  const sigCheck = await verifyPayPalWebhookSignature(env, request.headers, event);
  if (!sigCheck.verified) {
    console.warn("[paypal-webhook] rejected invalid signature:", sigCheck.reason);
    return jsonResponse(
      { error: sigCheck.reason || "Invalid PayPal webhook signature." },
      401
    );
  }

  // 2) Atomic idempotency guard — prevent duplicate webhook processing
  const claimed = await claimWebhookEvent(env, eventId, eventType);
  if (!claimed) {
    return jsonResponse({ received: true, duplicate: true, eventId }, 200);
  }

  if (!HANDLED_EVENTS.has(eventType)) {
    await markWebhookEventProcessed(env, eventId, { status: "ignored" });
    return jsonResponse({ received: true, ignored: true, eventType }, 200);
  }

  try {
    const resource =
      event.resource && typeof event.resource === "object"
        ? (event.resource as Record<string, unknown>)
        : {};

    const isRefundEvent =
      eventType === "PAYMENT.SALE.REFUNDED" ||
      eventType === "PAYMENT.SALE.REVERSED";
    const isSaleEvent = eventType === "PAYMENT.SALE.COMPLETED" || isRefundEvent;

    const saleId = isRefundEvent
      ? typeof resource.sale_id === "string"
        ? resource.sale_id
        : typeof resource.id === "string"
        ? resource.id
        : null
      : isSaleEvent && typeof resource.id === "string"
      ? resource.id
      : null;

    let subscriptionId = isSaleEvent
      ? typeof resource.billing_agreement_id === "string"
        ? resource.billing_agreement_id
        : null
      : typeof resource.id === "string"
      ? resource.id
      : null;

    let saleFallbackUid: string | null = null;
    if (isRefundEvent && !subscriptionId && saleId) {
      const matchedSale = await resolveSaleForRefundWebhook(env, saleId);
      if (matchedSale) {
        subscriptionId = matchedSale.subscriptionId;
        saleFallbackUid = matchedSale.uid;
      }
    }

    const customId =
      typeof resource.custom_id === "string"
        ? resource.custom_id
        : typeof resource.custom === "string"
        ? resource.custom
        : null;

    if (!subscriptionId) {
      await markWebhookEventProcessed(env, eventId, {
        status: "skipped_no_subscription_id",
      });
      return jsonResponse({ received: true, skipped: true }, 200);
    }

    // Fetch latest authoritative subscription details directly from PayPal API
    const ppSub = await getPayPalSubscription(env, subscriptionId);
    const uid =
      saleFallbackUid ||
      (await resolveUidForWebhook(
        env,
        subscriptionId,
        ppSub.custom_id || customId
      ));

    if (!uid) {
      await markWebhookEventProcessed(env, eventId, {
        status: "unmatched_uid",
        note: `No Firebase UID found for subscription ${subscriptionId}`,
      });
      return jsonResponse({ received: true, unmatched: true }, 200);
    }

    const saleAmountObj =
      isSaleEvent && resource.amount && typeof resource.amount === "object"
        ? (resource.amount as { total?: string; currency?: string })
        : null;
    const saleAmount = saleAmountObj?.total ? Number(saleAmountObj.total) : null;
    const saleCurrency = saleAmountObj?.currency ?? null;
    const paidAtEpochMs =
      isSaleEvent && typeof resource.create_time === "string"
        ? Date.parse(resource.create_time)
        : null;

    await applyVerifiedPayPalSubscription(env, {
      uid,
      paypalSubscription: ppSub,
      eventType,
      eventId,
      saleId,
      saleAmount: Number.isFinite(saleAmount) ? saleAmount : null,
      saleCurrency,
      paidAtEpochMs: Number.isFinite(paidAtEpochMs) ? paidAtEpochMs : null,
    });

    await markWebhookEventProcessed(env, eventId, { status: "processed", uid });
    return jsonResponse({ received: true, processed: true, eventType }, 200);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Webhook processing error";
    await markWebhookEventProcessed(env, eventId, {
      status: "error",
      note: message.slice(0, 200),
    });
    console.error("[paypal-webhook] processing error:", message);
    // Return 500 so PayPal retries transient failures cleanly
    return jsonResponse({ error: message }, 500);
  }
};
