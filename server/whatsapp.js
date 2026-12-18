import { createHmac, timingSafeEqual } from "node:crypto";
import { logEvent } from "./eventLog.js";
import { createVoucherPdf } from "./voucherPdf.js";

// WhatsApp Cloud API (Meta). The voucher PDF is uploaded as private media and
// sent inside a pre-approved message template, so no public PDF URL is needed.
const accessToken = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
const templateName = process.env.WHATSAPP_TEMPLATE_NAME?.trim();
const templateLanguage = process.env.WHATSAPP_TEMPLATE_LANGUAGE?.trim() || "he";
const defaultCountryCode =
  process.env.WHATSAPP_DEFAULT_COUNTRY_CODE?.trim() || "972";
const apiVersion = process.env.WHATSAPP_API_VERSION?.trim() || "v23.0";
// Delivery status webhook (Meta app → Webhooks → WhatsApp → messages).
const appSecret = process.env.WHATSAPP_APP_SECRET?.trim();
const webhookVerifyToken = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.trim();
export const whatsappWebhookConfigured = Boolean(
  appSecret && webhookVerifyToken && webhookVerifyToken.length >= 16,
);
const REQUEST_TIMEOUT_MS = 10000;
// A send stuck in "sending" this long (e.g. the function was killed) may be
// claimed again.
const STALE_SENDING_MS = 2 * 60 * 1000;

export const whatsappConfigured = Boolean(
  accessToken &&
  phoneNumberId &&
  /^\d+$/.test(phoneNumberId) &&
  templateName &&
  /^v\d+\.\d+$/.test(apiVersion),
);

class WhatsAppError extends Error {
  constructor(status, code) {
    super("WhatsApp request failed");
    this.status = status;
    this.code = code;
  }

  // Network errors, timeouts, rate limits and Meta outages are worth retrying;
  // other 4xx errors (bad number, template mismatch, bad token) are not.
  get transient() {
    return !this.status || this.status === 429 || this.status >= 500;
  }
}

/** Converts a user-entered phone number to WhatsApp's digits-only E.164 form. */
export function toWhatsAppNumber(phone) {
  const trimmed = String(phone ?? "").trim();
  let digits = trimmed.replace(/\D/g, "");
  if (!trimmed.startsWith("+")) {
    if (digits.startsWith("00")) digits = digits.slice(2);
    else if (digits.startsWith("0")) {
      digits = defaultCountryCode + digits.slice(1);
    }
  }
  return /^[1-9]\d{7,14}$/.test(digits) ? digits : null;
}

async function graphRequest(pathname, init) {
  let response;
  try {
    response = await fetch(
      `https://graph.facebook.com/${apiVersion}/${phoneNumberId}/${pathname}`,
      {
        ...init,
        headers: { Authorization: `Bearer ${accessToken}`, ...init.headers },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
    );
  } catch {
    throw new WhatsAppError(0);
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    throw new WhatsAppError(response.status, data?.error?.code);
  }
  return data;
}

async function uploadPdf(pdfBytes, filename) {
  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append("type", "application/pdf");
  form.append(
    "file",
    new Blob([pdfBytes], { type: "application/pdf" }),
    filename,
  );
  const data = await graphRequest("media", { method: "POST", body: form });
  if (typeof data.id !== "string") throw new WhatsAppError(502);
  return data.id;
}

// The approved template has a Document header and fixed body text with no
// variables, so only the header parameter is sent. Meta rejects a message
// whose parameters do not match the template exactly (error 132000).
async function sendTemplate(to, mediaId, filename) {
  const data = await graphRequest("messages", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to,
      type: "template",
      template: {
        name: templateName,
        language: { code: templateLanguage },
        components: [
          {
            type: "header",
            parameters: [
              { type: "document", document: { id: mediaId, filename } },
            ],
          },
        ],
      },
    }),
  });
  const messageId = data.messages?.[0]?.id;
  if (typeof messageId !== "string") throw new WhatsAppError(502);
  return messageId;
}

/**
 * Sends the voucher PDF to the buyer's WhatsApp. Safe to call repeatedly and
 * concurrently: an atomic claim on the voucher document ensures one sender at
 * a time, and a voucher already sent (or permanently failed) is skipped
 * unless `force` is set (manual resend from the admin page).
 *
 * Never throws. Returns the resulting status:
 *   "sent" | "failed" (permanent) | "retry" (transient) | "skipped"
 */
export async function sendVoucherWhatsApp(
  collection,
  voucherCode,
  { force = false, trigger = "unknown" } = {},
) {
  if (!whatsappConfigured) return "skipped";

  const now = new Date();
  const claimable = force
    ? { "whatsapp.status": { $ne: "sending" } }
    : { "whatsapp.status": { $nin: ["sending", "sent", "failed"] } };

  let voucher;
  try {
    voucher = await collection.findOneAndUpdate(
      {
        voucherCode,
        status: "paid",
        $or: [
          claimable,
          {
            "whatsapp.status": "sending",
            "whatsapp.updatedAt": {
              $lt: new Date(now.getTime() - STALE_SENDING_MS),
            },
          },
        ],
      },
      {
        $set: { "whatsapp.status": "sending", "whatsapp.updatedAt": now },
        // A new send starts a new delivery: forget the previous one.
        $unset: {
          "whatsapp.delivery": "",
          "whatsapp.deliveryRank": "",
          "whatsapp.deliveryError": "",
          "whatsapp.deliveryAt": "",
        },
        $inc: { "whatsapp.attempts": 1 },
      },
      { returnDocument: "after" },
    );
  } catch (error) {
    await logEvent("whatsapp.send", "failure", {
      voucherCode,
      trigger,
      reason: "claim_failed",
      error: error?.name ?? "Error",
    });
    return "retry";
  }
  if (!voucher) return "skipped";

  const finish = async (status, fields = {}) => {
    await collection
      .updateOne(
        { voucherCode },
        {
          $set: {
            "whatsapp.status": status,
            "whatsapp.updatedAt": new Date(),
            ...fields,
          },
        },
      )
      .catch((error) =>
        console.error("WhatsApp status update failed.", error?.name ?? "Error"),
      );
    return status;
  };

  const to = toWhatsAppNumber(voucher.phone);
  if (!to) {
    await logEvent("whatsapp.send", "failure", {
      voucherCode,
      trigger,
      reason: "invalid_phone",
    });
    return finish("failed", { "whatsapp.error": "invalid_phone" });
  }

  try {
    const filename = `voucher-${voucher.voucherCode}.pdf`;
    const pdf = await createVoucherPdf(voucher);
    const mediaId = await uploadPdf(pdf, filename);
    const messageId = await sendTemplate(to, mediaId, filename);
    await logEvent("whatsapp.send", "success", {
      voucherCode,
      trigger,
      messageId,
      attempt: voucher.whatsapp?.attempts,
    });
    return finish("sent", {
      "whatsapp.messageId": messageId,
      "whatsapp.sentAt": new Date(),
      "whatsapp.error": null,
    });
  } catch (error) {
    const isApiError = error instanceof WhatsAppError;
    const errorTag = isApiError
      ? `${error.status || "network"}:${error.code ?? ""}`
      : (error?.name ?? "Error");
    const status = isApiError && !error.transient ? "failed" : "retry";
    // Only codes are logged; never the phone number or access token.
    await logEvent("whatsapp.send", "failure", {
      voucherCode,
      trigger,
      reason: status === "failed" ? "rejected_by_meta" : "temporary_error",
      error: errorTag,
      attempt: voucher.whatsapp?.attempts,
    });
    return finish(status, {
      "whatsapp.error": errorTag,
    });
  }
}

/** Answers Meta's webhook verification handshake (GET with hub.* params). */
export function verifyWhatsAppWebhookChallenge(query) {
  if (!whatsappWebhookConfigured) return null;
  const token = query["hub.verify_token"];
  const challenge = query["hub.challenge"];
  if (
    query["hub.mode"] !== "subscribe" ||
    typeof token !== "string" ||
    typeof challenge !== "string" ||
    !/^[\w-]{1,256}$/.test(challenge)
  ) {
    return null;
  }
  const supplied = Buffer.from(token);
  const expected = Buffer.from(webhookVerifyToken);
  return supplied.length === expected.length &&
    timingSafeEqual(supplied, expected)
    ? challenge
    : null;
}

/** Checks Meta's X-Hub-Signature-256 header against the raw request body. */
export function isValidWhatsAppSignature(rawBody, signatureHeader) {
  if (!whatsappWebhookConfigured || !Buffer.isBuffer(rawBody)) return false;
  const match =
    typeof signatureHeader === "string" &&
    signatureHeader.match(/^sha256=([a-f0-9]{64})$/i);
  if (!match) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody).digest();
  const supplied = Buffer.from(match[1], "hex");
  return supplied.length === expected.length &&
    timingSafeEqual(supplied, expected);
}

// Meta can deliver status events out of order; a status only replaces a less
// advanced one. "failed" can replace "sent" but not "delivered" or "read".
const DELIVERY_RANK = { sent: 10, failed: 15, delivered: 20, read: 30 };

/**
 * Applies delivery status events from a WhatsApp webhook payload to the
 * vouchers whose message they describe. Unknown messages are ignored.
 * Returns the number of vouchers updated.
 */
export async function applyWhatsAppStatuses(collection, payload) {
  const statuses = (Array.isArray(payload?.entry) ? payload.entry : [])
    .flatMap((entry) => (Array.isArray(entry?.changes) ? entry.changes : []))
    .flatMap((change) =>
      Array.isArray(change?.value?.statuses) ? change.value.statuses : [],
    );

  let updated = 0;
  for (const event of statuses) {
    const rank = DELIVERY_RANK[event?.status];
    if (
      !rank ||
      typeof event.id !== "string" ||
      event.id.length > 256
    ) {
      continue;
    }
    const firstError = Array.isArray(event.errors) ? event.errors[0] : null;
    const deliveryError =
      event.status === "failed" && firstError
        ? String(firstError.code ?? "unknown").slice(0, 20)
        : null;
    const at = /^\d{1,12}$/.test(String(event.timestamp ?? ""))
      ? new Date(Number(event.timestamp) * 1000)
      : new Date();

    const voucher = await collection.findOneAndUpdate(
      {
        "whatsapp.messageId": event.id,
        $or: [
          { "whatsapp.deliveryRank": { $exists: false } },
          { "whatsapp.deliveryRank": { $lt: rank } },
        ],
      },
      {
        $set: {
          "whatsapp.delivery": event.status,
          "whatsapp.deliveryRank": rank,
          "whatsapp.deliveryError": deliveryError,
          "whatsapp.deliveryAt": at,
        },
      },
      { projection: { voucherCode: 1 } },
    );
    if (!voucher) continue;
    updated += 1;
    await logEvent(
      "whatsapp.delivery",
      event.status === "failed" ? "failure" : "success",
      {
        voucherCode: voucher.voucherCode,
        messageId: event.id,
        result: event.status,
        ...(deliveryError && { error: deliveryError }),
      },
    );
  }
  return updated;
}
