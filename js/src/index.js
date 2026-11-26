// BankGateway SDK cho Node.js 18+ (dùng fetch có sẵn, không cần thư viện ngoài).
// Tài liệu: https://developer.bankgateway.vn/api-docs/overview
import crypto from "node:crypto";

export const DEFAULT_BASE_URL = "https://api.bankgateway.vn";

export class BankGatewayError extends Error {
  /**
   * @param {string} message
   * @param {{ status: number, code?: string, retryable?: boolean, requestId?: string, body?: unknown }} info
   */
  constructor(message, info) {
    super(message);
    this.name = "BankGatewayError";
    this.status = info.status;
    this.code = info.code;
    this.retryable = info.retryable ?? (info.status === 429 || info.status >= 500);
    this.requestId = info.requestId;
    this.body = info.body;
  }
}

async function request(baseUrl, path, { method = "GET", headers = {}, body, timeoutMs = 15000 } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: body === undefined ? headers : { "Content-Type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }

  // Ba nhóm API trả lỗi theo ba định dạng khác nhau; gom về một BankGatewayError.
  const failed = !res.ok || data.success === false || data.status === "error";
  if (failed) {
    const err = data.error || data;
    throw new BankGatewayError(err.message || `HTTP ${res.status}`, {
      status: res.status,
      code: err.code,
      retryable: err.retryable,
      requestId: err.requestId || data.requestId,
      body: data,
    });
  }
  return data;
}

const hmacHex = (secret, value) => crypto.createHmac("sha256", secret).update(value).digest("hex");

/* ---------------------------------------------------------------- ① Tra cứu tài khoản (API key) */

export class BankGateway {
  /**
   * @param {{ apiKey: string, baseUrl?: string, timeoutMs?: number }} options
   *   apiKey: API key bg_live_… (Dashboard › Khóa API). Chỉ dùng ở máy chủ.
   */
  constructor({ apiKey, baseUrl = DEFAULT_BASE_URL, timeoutMs = 15000 } = {}) {
    if (!apiKey) throw new Error("Thiếu apiKey (Dashboard › Khóa API)");
    this.apiKey = apiKey;
    this.baseUrl = baseUrl.replace(/\/$/, "");
    this.timeoutMs = timeoutMs;
  }

  #call(path, opts = {}) {
    return request(this.baseUrl, path, {
      ...opts,
      timeoutMs: this.timeoutMs,
      headers: { "X-API-Key": this.apiKey, ...(opts.headers || {}) },
    });
  }

  /**
   * Tra cứu tên chủ tài khoản. bankCode nhận mã (MB, VCB…) hoặc BIN (970422).
   * Gửi lại cùng idempotencyKey khi retry để không bị tính phí hai lần.
   * @returns {Promise<{ accountName: string, bankCode: string, accountNumber: string, feeChargedVnd: number, requestId: string }>}
   */
  async lookup({ bankCode, accountNumber }, { idempotencyKey = crypto.randomUUID() } = {}) {
    if (typeof accountNumber !== "string") throw new TypeError("accountNumber phải là chuỗi (giữ số 0 ở đầu)");
    const res = await this.#call("/api/v1/lookup", {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey },
      body: { bankCode, accountNumber },
    });
    return res.data;
  }

  /** Tra cứu tối đa 1.000 tài khoản, xử lý nền. Trả về jobId. */
  async createBatch(items, { webhookUrl, webhookSecret, idempotencyKey = crypto.randomUUID() } = {}) {
    const res = await this.#call("/api/v1/lookup/batch", {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey },
      body: { items, webhookUrl, webhookSecret },
    });
    return res.data;
  }

  async getBatch(jobId) {
    return (await this.#call(`/api/v1/lookup/batch/${encodeURIComponent(jobId)}`)).data;
  }

  async cancelBatch(jobId) {
    return (await this.#call(`/api/v1/lookup/batch/${encodeURIComponent(jobId)}/cancel`, { method: "POST", body: {} })).data;
  }

  /** Số dư ví và lượt gói còn lại. */
  async getWallet() {
    return (await this.#call("/api/v1/wallet/balance")).data;
  }
}

/* ---------------------------------------------------------------- ② Lịch sử giao dịch (token tài khoản) */

/**
 * Đọc giao dịch và số dư của tài khoản ngân hàng đã liên kết. KHÔNG dùng API key.
 * token: Dashboard › Tài khoản ngân hàng › cột Token (mỗi tài khoản một token).
 * @returns {Promise<Array<{ transactionID: string, amount: number, type: "IN"|"OUT", description: string, balanceAfter: number, bookingDateTime: string }>>}
 */
export async function getTransactions({ accountNumber, token, limit = 50, sync = false, baseUrl = DEFAULT_BASE_URL }) {
  const qs = new URLSearchParams({ accountNumber, limit: String(limit) });
  if (sync) qs.set("sync", "true");
  const res = await request(baseUrl.replace(/\/$/, ""), `/api/v1/gateway/history?${qs}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return res.transactions || [];
}

/* ---------------------------------------------------------------- ③ Cổng thanh toán (Merchant ID + Secret key) */

export class Checkout {
  /**
   * @param {{ merchantId: string, secretKey: string, environment?: "LIVE"|"SANDBOX", baseUrl?: string }} options
   *   secretKey: sk_live_… cho LIVE, sk_test_… cho SANDBOX (Dashboard › Cổng thanh toán › Cài đặt › Xem key).
   */
  constructor({ merchantId, secretKey, environment = "LIVE", baseUrl = DEFAULT_BASE_URL }) {
    if (!merchantId || !secretKey) throw new Error("Thiếu merchantId hoặc secretKey");
    this.merchantId = merchantId;
    this.secretKey = secretKey;
    this.environment = environment;
    this.baseUrl = baseUrl.replace(/\/$/, "");
  }

  /**
   * Tạo đơn VietQR. Trả về checkoutUrl để chuyển khách tới trang thanh toán.
   * Có returnUrl/cancelUrl/webhookUrl thì tự dùng chữ ký v2.
   */
  async createOrder({ orderId, amount, description, returnUrl, cancelUrl, webhookUrl, nodeId }) {
    const timestamp = Date.now();
    const v2 = Boolean(returnUrl || cancelUrl || webhookUrl || nodeId);
    const canonical = v2
      ? [this.merchantId, this.environment, orderId, Math.round(amount), timestamp, returnUrl || "", cancelUrl || "", webhookUrl || "", nodeId || ""].join("|")
      : [this.merchantId, orderId, Math.round(amount), timestamp].join("|");
    const res = await request(this.baseUrl, "/api/v1/payment-gateway/checkout", {
      method: "POST",
      body: {
        merchantId: this.merchantId, orderId, amount, description, timestamp,
        environment: this.environment, signatureVersion: v2 ? "2" : "1",
        returnUrl, cancelUrl, webhookUrl, nodeId,
        signature: hmacHex(this.secretKey, canonical),
      },
    });
    return res.data;
  }

  /** Trạng thái đơn theo orderId của bạn: PENDING, PAID, REVIEW_REQUIRED, EXPIRED… */
  async getOrder(orderId) {
    const timestamp = Date.now();
    const res = await request(this.baseUrl, `/api/v1/payment-gateway/checkout/by-order/${encodeURIComponent(orderId)}`, {
      headers: {
        "X-Merchant-Id": this.merchantId,
        "X-Timestamp": String(timestamp),
        "X-Signature": hmacHex(this.secretKey, `${this.merchantId}|${orderId}|${timestamp}`),
      },
    });
    return res.data;
  }
}

/* ---------------------------------------------------------------- Webhook */

/**
 * Xác minh chữ ký webhook BankGateway (webhook tích hợp, IPN thanh toán, batch).
 * rawBody: chuỗi body GỐC, chưa JSON.parse. Trả về true/false.
 */
export function verifyWebhook(rawBody, headers, secret, toleranceSec = 300) {
  const h = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)]));
  const header = h["x-bankgateway-signature"] || h["x-bgw-signature-256"] || "";
  let t;
  let v1;
  if (header.includes("v1=")) {
    for (const part of header.split(",")) {
      const [k, v] = part.split("=");
      if (k === "t") t = v;
      if (k === "v1") v1 = v;
    }
  } else {
    t = h["x-bankgateway-timestamp"];
    v1 = header;
  }
  if (!t || !v1) return false;
  const tsMs = Number(t) > 1e12 ? Number(t) : Number(t) * 1000;
  if (!Number.isFinite(tsMs) || Math.abs(Date.now() - tsMs) > toleranceSec * 1000) return false;
  const expected = Buffer.from(hmacHex(secret, `${t}.${rawBody}`));
  const given = Buffer.from(v1);
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}
