import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  call,
  downloadTokenFor,
  insertVoucher,
  randomIp,
  signAdminCookie,
  startTestApp,
  TEST_SECRETS,
} from "./setup.js";

let app;
let fakes;
let collections;
let stop;
let adminCookie;

const TWO_YEARS_AGO = () => new Date(Date.now() - 2 * 365 * 24 * 60 * 60 * 1000);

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
});

function downloadPdf(voucherCode, token) {
  const request = call(app, "get", `/api/vouchers/${voucherCode}/pdf`);
  return token ? request.set("Authorization", `Bearer ${token}`) : request;
}

describe("customer voucher PDF download", () => {
  it("returns the PDF with the voucher's download token", async () => {
    const voucher = await insertVoucher(collections);

    const response = await downloadPdf(
      voucher.voucherCode,
      downloadTokenFor(voucher),
    ).expect(200);

    expect(response.headers["content-type"]).toBe("application/pdf");
    expect(response.headers["cache-control"]).toContain("no-store");
    expect(response.body.subarray(0, 5).toString()).toBe("%PDF-");
  });

  it("returns 404 without a token or with a wrong token", async () => {
    const voucher = await insertVoucher(collections);

    await downloadPdf(voucher.voucherCode).expect(404);
    await downloadPdf(voucher.voucherCode, "A".repeat(43)).expect(404);
  });

  it("returns 404 when using another voucher's token", async () => {
    const mine = await insertVoucher(collections);
    const other = await insertVoucher(collections);

    await downloadPdf(other.voucherCode, downloadTokenFor(mine)).expect(404);
  });

  it("returns 404 for redeemed and expired vouchers, even with a valid token", async () => {
    const redeemed = await insertVoucher(collections, { status: "redeemed" });
    const expired = await insertVoucher(collections, {
      createdAt: TWO_YEARS_AGO(),
    });

    await downloadPdf(redeemed.voucherCode, downloadTokenFor(redeemed)).expect(404);
    await downloadPdf(expired.voucherCode, downloadTokenFor(expired)).expect(404);
  });

  it("returns 400 for a malformed voucher code", async () => {
    await downloadPdf("not-a-code", "A".repeat(43)).expect(400);
  });
});

describe("admin authentication", () => {
  const adminEndpoints = [
    ["get", "/api/admin/vouchers?q="],
    ["post", "/api/admin/vouchers"],
    ["patch", "/api/admin/vouchers/GRZ-ABCDEF/redeem"],
    ["get", "/api/admin/vouchers/GRZ-ABCDEF/pdf"],
    ["post", "/api/admin/vouchers/GRZ-ABCDEF/whatsapp"],
    ["patch", "/api/admin/vouchers/GRZ-ABCDEF/void"],
    ["get", "/api/admin/logs"],
  ];

  it.each(adminEndpoints)("%s %s requires a session", async (method, path) => {
    await call(app, method, path).expect(401);
  });

  it.each(adminEndpoints)(
    "%s %s rejects forged and expired session cookies",
    async (method, path) => {
      const forged = `gratzia_admin=${encodeURIComponent(
        `${Buffer.from(JSON.stringify({ expiresAt: Date.now() + 3600000 })).toString("base64url")}.forged-signature`,
      )}`;
      const expired = signAdminCookie(Date.now() - 1000);

      await call(app, method, path).set("Cookie", forged).expect(401);
      await call(app, method, path).set("Cookie", expired).expect(401);
    },
  );

  it("accepts a valid session", async () => {
    await call(app, "get", "/api/admin/vouchers?q=")
      .set("Cookie", adminCookie)
      .expect(200);
  });

  it("rejects a wrong password and sets an HttpOnly cookie on success", async () => {
    await call(app, "post", "/api/admin/login")
      .send({ password: "wrong-password-0000000" })
      .expect(401);

    const response = await call(app, "post", "/api/admin/login")
      .send({ password: TEST_SECRETS.adminPassword })
      .expect(200);
    const cookie = response.headers["set-cookie"][0];
    expect(cookie).toMatch(/^gratzia_admin=/);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Strict");
  });

  it("rate-limits repeated login attempts from the same IP", async () => {
    const ip = randomIp();
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await call(app, "post", "/api/admin/login", ip)
        .send({ password: "wrong-password-0000000" })
        .expect(401);
    }

    // Even the correct password is refused once the limit is reached.
    await call(app, "post", "/api/admin/login", ip)
      .send({ password: TEST_SECRETS.adminPassword })
      .expect(429);
  });
});

describe("voucher redemption", () => {
  function redeem(voucherCode) {
    return call(app, "patch", `/api/admin/vouchers/${voucherCode}/redeem`).set(
      "Cookie",
      adminCookie,
    );
  }

  it("redeems a valid voucher once", async () => {
    const voucher = await insertVoucher(collections);

    const response = await redeem(voucher.voucherCode).expect(200);
    expect(response.body.voucher.status).toBe("redeemed");
    expect(response.body.voucher.redeemedAt).toEqual(expect.any(String));

    await redeem(voucher.voucherCode).expect(409);
  });

  it("lets only one of many simultaneous redemptions succeed", async () => {
    const voucher = await insertVoucher(collections);

    // Enough parallel requests that their database calls interleave.
    const results = await Promise.all(
      Array.from({ length: 10 }, () => redeem(voucher.voucherCode)),
    );

    const statuses = results.map((result) => result.status);
    expect(statuses.filter((status) => status === 200)).toHaveLength(1);
    expect(statuses.filter((status) => status === 409)).toHaveLength(9);
    const stored = await collections.vouchers.findOne({
      voucherCode: voucher.voucherCode,
    });
    expect(stored.status).toBe("redeemed");
  });

  it("refuses expired vouchers with 410 and unknown codes with 404", async () => {
    const expired = await insertVoucher(collections, {
      createdAt: TWO_YEARS_AGO(),
    });

    await redeem(expired.voucherCode).expect(410);
    await redeem("GRZ-ZZZZZZ").expect(404);

    const stored = await collections.vouchers.findOne({
      voucherCode: expired.voucherCode,
    });
    expect(stored.status).toBe("paid");
  });
});

describe("voucher void (after refund)", () => {
  function voidVoucher(voucherCode) {
    return call(app, "patch", `/api/admin/vouchers/${voucherCode}/void`).set(
      "Cookie",
      adminCookie,
    );
  }

  it("voids a paid voucher once and logs it", async () => {
    const voucher = await insertVoucher(collections);

    const response = await voidVoucher(voucher.voucherCode).expect(200);
    expect(response.body.voucher.status).toBe("voided");
    expect(response.body.voucher.voidedAt).toEqual(expect.any(String));

    const second = await voidVoucher(voucher.voucherCode).expect(409);
    expect(second.body).toMatchObject({ status: "voided" });

    const log = await collections.logs.findOne({
      event: "admin.voucher.void",
      outcome: "success",
      voucherCode: voucher.voucherCode,
    });
    expect(log).toMatchObject({ amount: voucher.amount });
  });

  it("blocks redeeming, downloading and WhatsApp-sending a voided voucher", async () => {
    const voucher = await insertVoucher(collections);
    await voidVoucher(voucher.voucherCode).expect(200);

    const redeem = await call(
      app,
      "patch",
      `/api/admin/vouchers/${voucher.voucherCode}/redeem`,
    )
      .set("Cookie", adminCookie)
      .expect(409);
    expect(redeem.body).toMatchObject({ status: "voided" });

    await downloadPdf(voucher.voucherCode, downloadTokenFor(voucher)).expect(404);
    await call(app, "get", `/api/admin/vouchers/${voucher.voucherCode}/pdf`)
      .set("Cookie", adminCookie)
      .expect(404);
    await call(app, "post", `/api/admin/vouchers/${voucher.voucherCode}/whatsapp`)
      .set("Cookie", adminCookie)
      .expect(409);
    expect(fakes.whatsapp.sentMessages).toHaveLength(0);
  });

  it("does not void a redeemed voucher, and returns 404 for unknown codes", async () => {
    const redeemed = await insertVoucher(collections, {
      status: "redeemed",
      redeemedAt: new Date(),
    });

    const response = await voidVoucher(redeemed.voucherCode).expect(409);
    expect(response.body).toMatchObject({ status: "redeemed" });
    await voidVoucher("GRZ-ZZZZZZ").expect(404);
    await voidVoucher("not-a-code").expect(400);
  });
});

describe("admin log viewer", () => {
  const minute = 60 * 1000;

  beforeEach(async () => {
    await collections.logs.deleteMany({});
    const base = Date.now();
    await collections.logs.insertMany([
      { at: new Date(base - 4 * minute), event: "paypal.capture", outcome: "success", orderId: "ORDER-1", voucherCode: "GRZ-AAAAAA" },
      { at: new Date(base - 3 * minute), event: "whatsapp.send", outcome: "failure", voucherCode: "GRZ-AAAAAA", error: "400:132000" },
      { at: new Date(base - 2 * minute), event: "admin.voucher.redeem", outcome: "success", voucherCode: "GRZ-BBBBBB" },
      { at: new Date(base - 1 * minute), event: "paypal.capture", outcome: "failure", orderId: "ORDER-2", reason: "capture_not_completed" },
    ]);
  });

  function getLogs(query = "") {
    return call(app, "get", `/api/admin/logs${query}`).set("Cookie", adminCookie);
  }

  it("returns logs newest first", async () => {
    const response = await getLogs().expect(200);
    const events = response.body.logs.map((entry) => entry.event);
    expect(events).toEqual([
      "paypal.capture",
      "admin.voucher.redeem",
      "whatsapp.send",
      "paypal.capture",
    ]);
    expect(response.body.logs[0]).toMatchObject({
      id: expect.any(String),
      outcome: "failure",
      orderId: "ORDER-2",
    });
    expect(response.body.logs[0]).not.toHaveProperty("_id");
    expect(response.body.nextBefore).toBeNull();
  });

  it("filters by category, outcome and voucher code or order ID", async () => {
    const payments = await getLogs("?category=paypal").expect(200);
    expect(payments.body.logs.map((entry) => entry.orderId)).toEqual([
      "ORDER-2",
      "ORDER-1",
    ]);

    const failures = await getLogs("?outcome=failure").expect(200);
    expect(failures.body.logs.map((entry) => entry.event)).toEqual([
      "paypal.capture",
      "whatsapp.send",
    ]);

    // Voucher codes match case-insensitively by uppercasing the query.
    const byVoucher = await getLogs("?q=grz-aaaaaa").expect(200);
    expect(byVoucher.body.logs).toHaveLength(2);
    const byOrder = await getLogs("?q=ORDER-2").expect(200);
    expect(byOrder.body.logs).toHaveLength(1);
  });

  it("pages with the before cursor", async () => {
    await collections.logs.insertMany(
      Array.from({ length: 50 }, (_, i) => ({
        at: new Date(Date.now() - (10 + i) * minute),
        event: "admin.login",
        outcome: "success",
      })),
    );

    const first = await getLogs().expect(200);
    expect(first.body.logs).toHaveLength(50);
    expect(first.body.nextBefore).toEqual(expect.any(String));

    const second = await getLogs(
      `?before=${encodeURIComponent(first.body.nextBefore)}`,
    ).expect(200);
    expect(second.body.logs).toHaveLength(4);
    expect(second.body.nextBefore).toBeNull();
    const firstIds = new Set(first.body.logs.map((entry) => entry.id));
    expect(second.body.logs.some((entry) => firstIds.has(entry.id))).toBe(false);
  });

  it("rejects invalid filters", async () => {
    await getLogs("?category=secrets").expect(400);
    await getLogs("?outcome=maybe").expect(400);
    await getLogs("?before=not-a-date").expect(400);
    await getLogs(`?q=${"x".repeat(200)}`).expect(400);
  });
});
