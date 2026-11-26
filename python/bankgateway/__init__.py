"""BankGateway SDK cho Python 3.8+ (chỉ dùng thư viện chuẩn).

Tài liệu: https://developer.bankgateway.vn/api-docs/overview
"""
import hashlib
import hmac
import json
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

__all__ = ["BankGateway", "Checkout", "BankGatewayError", "get_transactions", "verify_webhook"]
__version__ = "1.0.0"

DEFAULT_BASE_URL = "https://api.bankgateway.vn"


class BankGatewayError(Exception):
    def __init__(self, message, status, code=None, retryable=None, request_id=None, body=None):
        super().__init__(message)
        self.status = status
        self.code = code
        self.retryable = retryable if retryable is not None else (status == 429 or status >= 500)
        self.request_id = request_id
        self.body = body


def _request(base_url, path, method="GET", headers=None, body=None, timeout=15):
    data = None
    headers = dict(headers or {})
    headers.setdefault("User-Agent", f"bankgateway-python/{__version__}")
    if body is not None:
        data = json.dumps({k: v for k, v in body.items() if v is not None}).encode()
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(base_url.rstrip("/") + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            status, raw = res.status, res.read()
    except urllib.error.HTTPError as e:
        status, raw = e.code, e.read()
    try:
        payload = json.loads(raw or b"{}")
    except ValueError:
        payload = {"raw": raw.decode(errors="replace")}
    if status >= 400 or payload.get("success") is False or payload.get("status") == "error":
        err = payload.get("error") or payload
        raise BankGatewayError(err.get("message") or f"HTTP {status}", status, err.get("code"),
                               err.get("retryable"), err.get("requestId") or payload.get("requestId"), payload)
    return payload


def _hmac_hex(secret, value):
    return hmac.new(secret.encode(), value.encode(), hashlib.sha256).hexdigest()


# ① Tra cứu tài khoản — API key (Dashboard › Khóa API)
class BankGateway:
    def __init__(self, api_key, base_url=DEFAULT_BASE_URL, timeout=15):
        if not api_key:
            raise ValueError("Thiếu api_key (Dashboard › Khóa API)")
        self.api_key, self.base_url, self.timeout = api_key, base_url, timeout

    def _call(self, path, method="GET", body=None, headers=None):
        h = {"X-API-Key": self.api_key, **(headers or {})}
        return _request(self.base_url, path, method, h, body, self.timeout)

    def lookup(self, bank_code, account_number, idempotency_key=None):
        """Tra cứu tên chủ tài khoản. bank_code: MB, VCB… hoặc BIN 970422. account_number phải là chuỗi."""
        if not isinstance(account_number, str):
            raise TypeError("account_number phải là chuỗi (giữ số 0 ở đầu)")
        res = self._call("/api/v1/lookup", "POST",
                         {"bankCode": bank_code, "accountNumber": account_number},
                         {"Idempotency-Key": idempotency_key or str(uuid.uuid4())})
        return res["data"]

    def create_batch(self, items, webhook_url=None, webhook_secret=None, idempotency_key=None):
        res = self._call("/api/v1/lookup/batch", "POST",
                         {"items": items, "webhookUrl": webhook_url, "webhookSecret": webhook_secret},
                         {"Idempotency-Key": idempotency_key or str(uuid.uuid4())})
        return res["data"]

    def get_batch(self, job_id):
        return self._call(f"/api/v1/lookup/batch/{urllib.parse.quote(job_id)}")["data"]

    def get_wallet(self):
        return self._call("/api/v1/wallet/balance")["data"]


# ② Lịch sử giao dịch — token của tài khoản ngân hàng, KHÔNG dùng API key
def get_transactions(account_number, token, limit=50, sync=False, base_url=DEFAULT_BASE_URL, timeout=15):
    qs = {"accountNumber": account_number, "limit": str(limit)}
    if sync:
        qs["sync"] = "true"
    res = _request(base_url, "/api/v1/gateway/history?" + urllib.parse.urlencode(qs),
                   headers={"Authorization": f"Bearer {token}"}, timeout=timeout)
    return res.get("transactions", [])


# ③ Cổng thanh toán — Merchant ID + Secret key (sk_live_ / sk_test_)
class Checkout:
    def __init__(self, merchant_id, secret_key, environment="LIVE", base_url=DEFAULT_BASE_URL):
        self.merchant_id, self.secret_key = merchant_id, secret_key
        self.environment, self.base_url = environment, base_url

    def create_order(self, order_id, amount, description=None, return_url=None, cancel_url=None,
                     webhook_url=None, node_id=None):
        ts = int(time.time() * 1000)
        v2 = any([return_url, cancel_url, webhook_url, node_id])
        if v2:
            canonical = "|".join([self.merchant_id, self.environment, order_id, str(round(amount)), str(ts),
                                  return_url or "", cancel_url or "", webhook_url or "", node_id or ""])
        else:
            canonical = f"{self.merchant_id}|{order_id}|{round(amount)}|{ts}"
        body = {
            "merchantId": self.merchant_id, "orderId": order_id, "amount": amount, "timestamp": ts,
            "description": description, "environment": self.environment, "signatureVersion": "2" if v2 else "1",
            "returnUrl": return_url, "cancelUrl": cancel_url, "webhookUrl": webhook_url, "nodeId": node_id,
            "signature": _hmac_hex(self.secret_key, canonical),
        }
        return _request(self.base_url, "/api/v1/payment-gateway/checkout", "POST", body=body)["data"]

    def get_order(self, order_id):
        ts = int(time.time() * 1000)
        headers = {
            "X-Merchant-Id": self.merchant_id,
            "X-Timestamp": str(ts),
            "X-Signature": _hmac_hex(self.secret_key, f"{self.merchant_id}|{order_id}|{ts}"),
        }
        path = f"/api/v1/payment-gateway/checkout/by-order/{urllib.parse.quote(order_id)}"
        return _request(self.base_url, path, headers=headers)["data"]


# Webhook
def verify_webhook(raw_body, headers, secret, tolerance=300):
    """raw_body: bytes hoặc chuỗi body GỐC (chưa parse JSON)."""
    if isinstance(raw_body, bytes):
        raw_body = raw_body.decode()
    h = {k.lower(): v for k, v in headers.items()}
    header = h.get("x-bankgateway-signature") or h.get("x-bgw-signature-256") or ""
    if "v1=" in header:
        parts = dict(p.split("=", 1) for p in header.split(",") if "=" in p)
        t, v1 = parts.get("t"), parts.get("v1")
    else:
        t, v1 = h.get("x-bankgateway-timestamp"), header
    if not t or not v1:
        return False
    ts_ms = int(t) if int(t) > 1e12 else int(t) * 1000
    if abs(time.time() * 1000 - ts_ms) > tolerance * 1000:
        return False
    return hmac.compare_digest(_hmac_hex(secret, f"{t}.{raw_body}"), v1)
