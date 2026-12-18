import { createHmac } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { call, insertVoucher, startTestApp, TEST_SECRETS } from "./setup.js";

let app;
let fakes;
let collections;
let stop;
let adminCookie;

beforeAll(async () => {
  ({ app, fakes, collections, stop } = await startTestApp());
  const login = await call(app, "post", "/api/admin/login")
    .send({ password: TEST_SECRETS.adminPassword })
    .expect(200);
  adminCookie = login.headers["set-cookie"][0].split(";")[0];
});

afterAll(async () => {
  await stop?.();
});

beforeEach(async () => {
  fakes.reset();
  await collections.vouchers.deleteMany({});
  await collections.logs.deleteMany({});
});

function statusPayload(messageId, status, extra = {}) {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "WABA",
        changes: [
          {
            field: "messages",
            value: {
              statuses: [
                {
                  id: messageId,
                  status,
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  ...extra,
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

function sign(body, secret = TEST_SECRETS.whatsappAppSecret) {
  return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
}

function postWebhook(payload, { signature } = {}) {
  const body = JSON.stringify(payload);
  return call(app, "post", "/api/webhooks/whatsapp")
    .set("Content-Type", "application/json")
    .set("X-Hub-Signature-256", signature ?? sign(body))
    .send(body);
}

async function insertAcceptedVoucher(messageId = "wamid.TEST1") {
  return insertVoucher(collections, {
    whatsapp: { status: "sent", messageId, attempts: 1 },
  });
}

async function whatsappOf(voucher) {
  const stored = await collections.vouchers.findOne({
    voucherCode: voucher.voucherCode,
  });
  return stored.whatsapp;
}

describe("WhatsApp webhook verification handshake", () => {
  it("echoes the challenge only for the right verify token", async () => {
    const ok = await call(
      app,
      "get",
      `/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${TEST_SECRETS.whatsappVerifyToken}&hub.challenge=1158201444`,
    ).expect(200);
    expect(ok.text).toBe("1158201444");

    await call(
      app,
      "get",
      "/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong-token-0000000&hub.challenge=1158201444",
    ).expect(403);
  });
});

describe("WhatsApp delivery status webhook", () => {
  it("rejects unsigned or wrongly signed requests", async () => {
    const voucher = await insertAcceptedVoucher();
    const payload = statusPayload("wamid.TEST1", "delivered");

    await postWebhook(payload, { signature: "sha256=" + "0".repeat(64) }).expect(
      401,
    );
    await postWebhook(payload, {
      signature: sign(JSON.stringify(payload), "another-secret"),
    }).expect(401);

    expect((await whatsappOf(voucher)).delivery).toBeUndefined();
  });

  it("marks a message delivered and logs it", async () => {
    const voucher = await insertAcceptedVoucher();

    await postWebhook(statusPayload("wamid.TEST1", "delivered")).expect(200);

    expect(await whatsappOf(voucher)).toMatchObject({
      status: "sent",
      delivery: "delivered",
      deliveryError: null,
    });
    const log = await collections.logs.findOne({ event: "whatsapp.delivery" });
    expect(log).toMatchObject({
      outcome: "success",
      voucherCode: voucher.voucherCode,
      result: "delivered",
    });

    const list = await call(app, "get", "/api/admin/vouchers?q=")
      .set("Cookie", adminCookie)
      .expect(200);
    expect(list.body.vouchers[0].whatsapp).toMatchObject({
      status: "sent",
      delivery: "delivered",
    });
  });

  it("records a failed delivery with Meta's error code", async () => {
    const voucher = await insertAcceptedVoucher();

    await postWebhook(
      statusPayload("wamid.TEST1", "failed", {
        errors: [{ code: 131049, title: "Message failed to send" }],
      }),
    ).expect(200);

    expect(await whatsappOf(voucher)).toMatchObject({
      delivery: "failed",
      deliveryError: "131049",
    });
    const log = await collections.logs.findOne({ event: "whatsapp.delivery" });
    expect(log).toMatchObject({ outcome: "failure", error: "131049" });
  });

  it("never moves a delivery status backwards when events arrive out of order", async () => {
    const voucher = await insertAcceptedVoucher();

    await postWebhook(statusPayload("wamid.TEST1", "read")).expect(200);
    await postWebhook(statusPayload("wamid.TEST1", "delivered")).expect(200);
    await postWebhook(statusPayload("wamid.TEST1", "sent")).expect(200);
    await postWebhook(statusPayload("wamid.TEST1", "failed")).expect(200);

    expect((await whatsappOf(voucher)).delivery).toBe("read");
  });

  it("ignores status events for unknown messages", async () => {
    const voucher = await insertAcceptedVoucher("wamid.MINE");

    await postWebhook(statusPayload("wamid.SOMEONE-ELSE", "delivered")).expect(
      200,
    );

    expect((await whatsappOf(voucher)).delivery).toBeUndefined();
  });

  it("clears the old delivery status when the voucher is resent", async () => {
    const voucher = await insertAcceptedVoucher();
    await postWebhook(
      statusPayload("wamid.TEST1", "failed", { errors: [{ code: 131049 }] }),
    ).expect(200);

    await call(app, "post", `/api/admin/vouchers/${voucher.voucherCode}/whatsapp`)
      .set("Cookie", adminCookie)
      .expect(200);

    const whatsapp = await whatsappOf(voucher);
    expect(whatsapp.status).toBe("sent");
    expect(whatsapp.messageId).toBe("wamid.1");
    expect(whatsapp.delivery).toBeUndefined();
    expect(whatsapp.deliveryError).toBeUndefined();
  });
});
