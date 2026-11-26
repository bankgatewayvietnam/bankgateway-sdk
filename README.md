<div align="center">

<img src="https://bankgateway.vn/icon.png" width="72" height="72" alt="BankGateway">

# BankGateway SDK

**SDK chính thức cho [BankGateway](https://bankgateway.vn): tra cứu tên chủ tài khoản ngân hàng Việt Nam, đọc lịch sử giao dịch và nhận thanh toán VietQR.**

Official SDKs for the BankGateway API — Vietnamese bank account name lookup (Napas 24/7), bank transaction history and VietQR checkout. JavaScript · Python · PHP, zero dependencies.

[![Website](https://img.shields.io/badge/website-bankgateway.vn-e6482c)](https://bankgateway.vn)
[![Docs](https://img.shields.io/badge/docs-developer.bankgateway.vn-111827)](https://developer.bankgateway.vn/api-docs/overview)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

[Tài liệu API](https://developer.bankgateway.vn/api-docs/overview) · [Bắt đầu nhanh](https://developer.bankgateway.vn/api-docs/quickstart) · [Bảng giá](https://bankgateway.vn/bang-gia-api-tra-cuu-tai-khoan) · [Trạng thái hệ thống](https://bankgateway.vn/status)

</div>

---

## Chọn API theo nhu cầu

BankGateway có 3 API độc lập. **Mỗi API dùng một loại khóa riêng**, lấy ở một trang riêng trong Dashboard:

| Bạn muốn… | API | Khóa cần có | Lấy ở |
|---|---|---|---|
| Biết tên chủ tài khoản trước khi chuyển tiền | ① Tra cứu tài khoản `POST /api/v1/lookup` | API key `bg_live_…` (header `X-API-Key`) | [Dashboard › Khóa API](https://bankgateway.vn/dashboard/api-keys) |
| Đọc giao dịch, số dư tài khoản **của bạn** để tự gạch nợ | ② Lịch sử giao dịch `GET /api/v1/gateway/history` | Token của tài khoản ngân hàng (`Authorization: Bearer`) | [Dashboard › Tài khoản ngân hàng](https://bankgateway.vn/dashboard/bank-accounts) |
| Cho khách trả tiền đơn hàng bằng VietQR | ③ Cổng thanh toán `POST /api/v1/payment-gateway/checkout` | Merchant ID + Secret key (ký HMAC) | [Dashboard › Cổng thanh toán](https://bankgateway.vn/dashboard/checkout/settings) |

> ⚠️ Khóa không dùng chéo được. API lịch sử giao dịch **không** dùng API key. Chỉ gọi API từ máy chủ, không đặt khóa trong app di động hay JavaScript chạy trên trình duyệt.

## Cài đặt

Mỗi SDK là một file, không phụ thuộc thư viện ngoài.

| Ngôn ngữ | Thư mục | Yêu cầu |
|---|---|---|
| JavaScript / TypeScript | [`js/`](js) | Node.js 18+ |
| Python | [`python/`](python) | Python 3.8+ |
| PHP | [`php/`](php) | PHP 7.4+, ext-curl |

```bash
git clone https://github.com/bankgatewayvietnam/bankgateway-sdk.git
```

Sau đó chép thư mục ngôn ngữ bạn dùng vào dự án.

---

## ① Tra cứu tên chủ tài khoản

`bankCode` nhận mã ngân hàng (`MB`, `VCB`, `TCB`…) hoặc mã BIN (`970422`). `accountNumber` **luôn là chuỗi** để giữ số 0 ở đầu.

<details open>
<summary><b>cURL</b></summary>

```bash
curl -X POST https://api.bankgateway.vn/api/v1/lookup \
  -H "X-API-Key: $BANKGATEWAY_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{ "bankCode": "MB", "accountNumber": "0783825888" }'
```
</details>

<details open>
<summary><b>JavaScript</b></summary>

```js
import { BankGateway, BankGatewayError } from "./js/src/index.js";

const bg = new BankGateway({ apiKey: process.env.BANKGATEWAY_API_KEY });

try {
  const { accountName, feeChargedVnd } = await bg.lookup({ bankCode: "MB", accountNumber: "0783825888" });
  console.log(accountName); // "NGUYEN VAN A"
} catch (e) {
  if (e instanceof BankGatewayError && e.status === 404) console.log("Số tài khoản không tồn tại");
  else if (e instanceof BankGatewayError && e.retryable) console.log("Ngân hàng chậm, thử lại sau");
  else throw e;
}
```
</details>

<details>
<summary><b>Python</b></summary>

```python
import os
from bankgateway import BankGateway, BankGatewayError

bg = BankGateway(os.environ["BANKGATEWAY_API_KEY"])
try:
    print(bg.lookup("MB", "0783825888")["accountName"])
except BankGatewayError as e:
    print(e.status, e.code, e.retryable)
```
</details>

<details>
<summary><b>PHP</b></summary>

```php
require 'php/src/BankGateway.php';

$bg = new BankGateway\Client(getenv('BANKGATEWAY_API_KEY'));
try {
    echo $bg->lookup('MB', '0783825888')['accountName'];
} catch (BankGateway\BankGatewayException $e) {
    echo $e->status . ' ' . $e->errorCode;
}
```
</details>

**Kết quả và tính phí**

| HTTP | Ý nghĩa | Nên làm | Tính phí |
|---|---|---|---|
| `200` | Tìm thấy, có `accountName` | Hiển thị tên để người dùng xác nhận | Có |
| `404` | Ngân hàng xác nhận tài khoản không tồn tại | Báo người dùng kiểm tra lại | Có |
| `422` | Tài khoản đóng, không nhận tiền hoặc không xác minh được | Không chuyển tiền | Không |
| `429`, `5xx` | Giới hạn tốc độ, ngân hàng chậm hoặc bảo trì | Thử lại với **cùng** `Idempotency-Key` | Không |

Đơn giá xem tại [bảng giá](https://bankgateway.vn/bang-gia-api-tra-cuu-tai-khoan). SDK cũng có `createBatch()` (tối đa 1.000 tài khoản/lần) và `getWallet()`.

---

## ② Lịch sử giao dịch tài khoản đã liên kết

Liên kết tài khoản MBBank hoặc Techcombank tại [Dashboard › Tài khoản ngân hàng](https://bankgateway.vn/dashboard/bank-accounts), sao chép token ở cột **Token**.

```js
import { getTransactions } from "./js/src/index.js";

const txs = await getTransactions({
  accountNumber: "0783825888",
  token: process.env.BGW_ACCOUNT_TOKEN, // token của tài khoản, KHÔNG phải API key
  limit: 50,
});

for (const tx of txs.filter((t) => t.type === "IN")) {
  // tx.transactionID: chống trùng khi gạch nợ · tx.description: nội dung chuyển khoản để khớp mã đơn
  console.log(tx.transactionID, tx.amount, tx.description);
}
```

```python
from bankgateway import get_transactions
txs = get_transactions("0783825888", os.environ["BGW_ACCOUNT_TOKEN"])
```

Giới hạn 30 request/phút mỗi IP. Muốn nhận giao dịch ngay khi tiền vào, dùng [webhook](#webhook) thay vì gọi liên tục.

---

## ③ Cổng thanh toán VietQR

```js
import { Checkout } from "./js/src/index.js";

const checkout = new Checkout({
  merchantId: process.env.BGW_MERCHANT_ID,  // BGW_XXXXXXXX
  secretKey: process.env.BGW_SECRET_KEY,    // sk_live_… (hoặc sk_test_… với environment: "SANDBOX")
});

const order = await checkout.createOrder({ orderId: "DH10293", amount: 150000, description: "Đơn hàng DH10293" });
// Chuyển khách tới order.checkoutUrl. Khi tiền vào, BankGateway gửi IPN PAYMENT_PAID tới URL IPN của bạn.

const status = await checkout.getOrder("DH10293"); // PENDING | PAID | REVIEW_REQUIRED | EXPIRED | …
```

SDK tự ký HMAC-SHA256 (v1, hoặc v2 khi bạn truyền `returnUrl`/`cancelUrl`/`webhookUrl`). Chi tiết: [tài liệu cổng thanh toán](https://developer.bankgateway.vn/api-docs/checkout).

---

## Webhook

Luôn xác minh chữ ký trên **body gốc** (chưa `JSON.parse`) trước khi xử lý.

```js
import express from "express";
import { verifyWebhook } from "./js/src/index.js";

const app = express();
app.post("/webhooks/bankgateway", express.raw({ type: "*/*" }), (req, res) => {
  const raw = req.body.toString("utf8");
  if (!verifyWebhook(raw, req.headers, process.env.BGW_WEBHOOK_SECRET)) return res.sendStatus(401);
  const event = JSON.parse(raw);
  // Bỏ qua nếu event id đã xử lý (header X-BankGateway-Event-Id)
  res.sendStatus(200);
});
```

Python: `verify_webhook(raw_body, headers, secret)`. PHP: `BankGateway\Webhook::verify($raw, getallheaders(), $secret)`. Xem thêm [`examples/`](examples).

---

## Mã ngân hàng thường dùng

| Ngân hàng | `bankCode` | BIN |
|---|---|---|
| MBBank | `MB` | `970422` |
| Vietcombank | `VCB` | `970436` |
| Techcombank | `TCB` | `970407` |
| VietinBank | `CTG` | `970415` |
| BIDV | `BIDV` | `970418` |
| Agribank | `VBA` | `970405` |
| ACB | `ACB` | `970416` |
| VPBank | `VPB` | `970432` |
| TPBank | `TPB` | `970423` |
| Sacombank | `STB` | `970403` |

Danh sách đầy đủ: [banks.json](https://developer.bankgateway.vn/developer/banks.json) · [tra cứu mã ngân hàng](https://developer.bankgateway.vn/api-docs/bank-list).

## Tài nguyên

- [Tài liệu API](https://developer.bankgateway.vn/api-docs/overview) · [OpenAPI](https://developer.bankgateway.vn/developer/openapi.json) · [Postman collection](https://developer.bankgateway.vn/developer/postman.json)
- [Trạng thái hệ thống](https://bankgateway.vn/status) · [Bài viết hướng dẫn](https://bankgateway.vn/bai-viet)
- Hỗ trợ: Telegram [@bankgateway_bot](https://t.me/bankgateway_bot) · [Facebook](https://www.facebook.com/bankgateway)

## Đóng góp

Báo lỗi hoặc đề xuất qua [Issues](https://github.com/bankgatewayvietnam/bankgateway-sdk/issues). Chạy test JS: `cd js && npm test`.

## Giấy phép

[MIT](LICENSE) © 2026 BankGateway
