// Chạy: npm test (không gọi API thật; dựng server giả lập trên localhost).
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import crypto from "node:crypto";
import { BankGateway, BankGatewayError, Checkout, getTransactions, verifyWebhook } from "../src/index.js";

function mockServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const { status = 200, json } = handler(req, body ? JSON.parse(body) : undefined);
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(json));
      });
    });
    server.listen(0, "127.0.0.1", () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` }));
  });
}

test("lookup gửi X-API-Key, Idempotency-Key và body { bankCode, accountNumber }", async () => {
  let seen;
  const { server, url } = await mockServer((req, body) => {
    seen = { path: req.url, key: req.headers["x-api-key"], idem: req.headers["idempotency-key"], body };
    return { json: { success: true, data: { accountName: "NGUYEN VAN A", bankCode: "MB", accountNumber: "0783825888" } } };
  });
  const bg = new BankGateway({ apiKey: "bg_live_test", baseUrl: url });
  const r = await bg.lookup({ bankCode: "MB", accountNumber: "0783825888" }, { idempotencyKey: "k1" });
  server.close();
  assert.equal(r.accountName, "NGUYEN VAN A");
  assert.deepEqual(seen, { path: "/api/v1/lookup", key: "bg_live_test", idem: "k1", body: { bankCode: "MB", accountNumber: "0783825888" } });
});

test("lookup từ chối accountNumber không phải chuỗi", async () => {
  const bg = new BankGateway({ apiKey: "x", baseUrl: "http://127.0.0.1:1" });
  await assert.rejects(bg.lookup({ bankCode: "MB", accountNumber: 783825888 }), TypeError);
});

test("lỗi API thành BankGatewayError có code và retryable", async () => {
  const { server, url } = await mockServer(() => ({ status: 504, json: { success: false, error: { code: "UPSTREAM_TIMEOUT", message: "Ngân hàng chậm", retryable: true, requestId: "r1" } } }));
  const bg = new BankGateway({ apiKey: "x", baseUrl: url });
  await assert.rejects(bg.lookup({ bankCode: "MB", accountNumber: "1" }), (e) => {
    assert.ok(e instanceof BankGatewayError);
    assert.equal(e.status, 504);
    assert.equal(e.code, "UPSTREAM_TIMEOUT");
    assert.equal(e.retryable, true);
    return true;
  });
  server.close();
});

test("getTransactions dùng Authorization: Bearer, không dùng API key", async () => {
  let seen;
  const { server, url } = await mockServer((req) => {
    seen = { path: req.url, auth: req.headers.authorization, apiKey: req.headers["x-api-key"] };
    return { json: { status: "success", transactions: [{ transactionID: "FT1", amount: 150000, type: "IN" }] } };
  });
  const txs = await getTransactions({ accountNumber: "001411", token: "bgw_live_tok", limit: 20, baseUrl: url });
  server.close();
  assert.equal(txs.length, 1);
  assert.deepEqual(seen, { path: "/api/v1/gateway/history?accountNumber=001411&limit=20", auth: "Bearer bgw_live_tok", apiKey: undefined });
});

test("getTransactions báo lỗi khi status = error", async () => {
  const { server, url } = await mockServer(() => ({ status: 401, json: { status: "error", message: "Token sai", transactions: [] } }));
  await assert.rejects(getTransactions({ accountNumber: "1", token: "x", baseUrl: url }), (e) => e.status === 401);
  server.close();
});

test("createOrder ký v1 đúng công thức merchantId|orderId|amount|timestamp", async () => {
  let body;
  const { server, url } = await mockServer((_req, b) => {
    body = b;
    return { status: 201, json: { success: true, data: { sessionId: "pay_1", checkoutUrl: "https://payment.bankgateway.vn/pay/pay_1" } } };
  });
  const co = new Checkout({ merchantId: "BGW_TEST", secretKey: "sk_live_x", baseUrl: url });
  const order = await co.createOrder({ orderId: "DH1", amount: 150000 });
  server.close();
  const expected = crypto.createHmac("sha256", "sk_live_x").update(`BGW_TEST|DH1|150000|${body.timestamp}`).digest("hex");
  assert.equal(body.signature, expected);
  assert.equal(body.signatureVersion, "1");
  assert.equal(order.checkoutUrl, "https://payment.bankgateway.vn/pay/pay_1");
});

test("createOrder có returnUrl thì ký v2", async () => {
  let body;
  const { server, url } = await mockServer((_req, b) => { body = b; return { json: { success: true, data: {} } }; });
  const co = new Checkout({ merchantId: "BGW_TEST", secretKey: "sk_test_x", environment: "SANDBOX", baseUrl: url });
  await co.createOrder({ orderId: "DH2", amount: 2000, returnUrl: "https://shop.vn/ok" });
  server.close();
  const canonical = `BGW_TEST|SANDBOX|DH2|2000|${body.timestamp}|https://shop.vn/ok|||`;
  assert.equal(body.signatureVersion, "2");
  assert.equal(body.signature, crypto.createHmac("sha256", "sk_test_x").update(canonical).digest("hex"));
});

test("verifyWebhook: webhook tích hợp (t=…,v1=…) và IPN (timestamp mili giây)", () => {
  const raw = JSON.stringify({ event: "TX_IN", data: { amountVnd: 150000 } });
  const t = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac("sha256", "whsec").update(`${t}.${raw}`).digest("hex");
  assert.equal(verifyWebhook(raw, { "X-BankGateway-Signature": `t=${t},v1=${sig}` }, "whsec"), true);
  assert.equal(verifyWebhook(raw + " ", { "X-BankGateway-Signature": `t=${t},v1=${sig}` }, "whsec"), false);

  const ms = Date.now();
  const ipn = crypto.createHmac("sha256", "sk_live_x").update(`${ms}.${raw}`).digest("hex");
  assert.equal(verifyWebhook(raw, { "x-bankgateway-signature": ipn, "x-bankgateway-timestamp": String(ms) }, "sk_live_x"), true);

  const old = t - 3600;
  const oldSig = crypto.createHmac("sha256", "whsec").update(`${old}.${raw}`).digest("hex");
  assert.equal(verifyWebhook(raw, { "X-BankGateway-Signature": `t=${old},v1=${oldSig}` }, "whsec"), false);
});
