<?php
/**
 * BankGateway SDK cho PHP 7.4+ (chỉ cần ext-curl, ext-json).
 * Tài liệu: https://developer.bankgateway.vn/api-docs/overview
 */

namespace BankGateway;

class BankGatewayException extends \RuntimeException
{
    public int $status;
    public ?string $errorCode;
    public bool $retryable;
    public $body;

    public function __construct(string $message, int $status, ?string $errorCode = null, ?bool $retryable = null, $body = null)
    {
        parent::__construct($message, $status);
        $this->status = $status;
        $this->errorCode = $errorCode;
        $this->retryable = $retryable ?? ($status === 429 || $status >= 500);
        $this->body = $body;
    }
}

final class Http
{
    public static function request(string $url, string $method = 'GET', array $headers = [], ?array $body = null, int $timeout = 15): array
    {
        $ch = curl_init($url);
        $h = [];
        foreach ($headers as $k => $v) {
            $h[] = "$k: $v";
        }
        if ($body !== null) {
            $h[] = 'Content-Type: application/json';
            curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode(array_filter($body, fn ($v) => $v !== null), JSON_UNESCAPED_UNICODE));
        }
        curl_setopt_array($ch, [
            CURLOPT_CUSTOMREQUEST => $method,
            CURLOPT_HTTPHEADER => $h,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => $timeout,
        ]);
        $raw = curl_exec($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        $curlError = curl_error($ch);
        if (PHP_VERSION_ID < 80000) {
            curl_close($ch); // từ PHP 8 handle tự giải phóng; PHP 8.5 báo deprecated nếu gọi
        }
        if ($raw === false) {
            throw new BankGatewayException("Không kết nối được BankGateway: $curlError", 0, 'NETWORK_ERROR', true);
        }
        $data = json_decode($raw, true) ?? ['raw' => $raw];
        if ($status >= 400 || ($data['success'] ?? null) === false || ($data['status'] ?? null) === 'error') {
            $err = $data['error'] ?? $data;
            throw new BankGatewayException($err['message'] ?? "HTTP $status", $status, $err['code'] ?? null, $err['retryable'] ?? null, $data);
        }
        return $data;
    }
}

/** ① Tra cứu tài khoản — API key (Dashboard › Khóa API). */
class Client
{
    private string $apiKey;
    private string $baseUrl;

    public function __construct(string $apiKey, string $baseUrl = 'https://api.bankgateway.vn')
    {
        $this->apiKey = $apiKey;
        $this->baseUrl = rtrim($baseUrl, '/');
    }

    /** $bankCode: MB, VCB… hoặc BIN 970422. $accountNumber luôn là chuỗi. */
    public function lookup(string $bankCode, string $accountNumber, ?string $idempotencyKey = null): array
    {
        $res = Http::request("{$this->baseUrl}/api/v1/lookup", 'POST', [
            'X-API-Key' => $this->apiKey,
            'Idempotency-Key' => $idempotencyKey ?? bin2hex(random_bytes(16)),
        ], ['bankCode' => $bankCode, 'accountNumber' => $accountNumber]);
        return $res['data'];
    }

    public function wallet(): array
    {
        return Http::request("{$this->baseUrl}/api/v1/wallet/balance", 'GET', ['X-API-Key' => $this->apiKey])['data'];
    }
}

/** ② Lịch sử giao dịch — token của tài khoản ngân hàng, KHÔNG dùng API key. */
class Transactions
{
    public static function list(string $accountNumber, string $token, int $limit = 50, string $baseUrl = 'https://api.bankgateway.vn'): array
    {
        $qs = http_build_query(['accountNumber' => $accountNumber, 'limit' => $limit]);
        $res = Http::request(rtrim($baseUrl, '/') . "/api/v1/gateway/history?$qs", 'GET', ['Authorization' => "Bearer $token"]);
        return $res['transactions'] ?? [];
    }
}

/** ③ Cổng thanh toán — Merchant ID + Secret key (sk_live_ / sk_test_). */
class Checkout
{
    private string $merchantId;
    private string $secretKey;
    private string $environment;
    private string $baseUrl;

    public function __construct(string $merchantId, string $secretKey, string $environment = 'LIVE', string $baseUrl = 'https://api.bankgateway.vn')
    {
        $this->merchantId = $merchantId;
        $this->secretKey = $secretKey;
        $this->environment = $environment;
        $this->baseUrl = rtrim($baseUrl, '/');
    }

    /** Trả về mảng có 'checkoutUrl' để redirect khách. */
    public function createOrder(string $orderId, int $amount, ?string $description = null): array
    {
        $ts = (int) round(microtime(true) * 1000);
        $signature = hash_hmac('sha256', "{$this->merchantId}|$orderId|$amount|$ts", $this->secretKey);
        $res = Http::request("{$this->baseUrl}/api/v1/payment-gateway/checkout", 'POST', [], [
            'merchantId' => $this->merchantId, 'orderId' => $orderId, 'amount' => $amount, 'timestamp' => $ts,
            'description' => $description, 'environment' => $this->environment, 'signature' => $signature,
        ]);
        return $res['data'];
    }

    public function getOrder(string $orderId): array
    {
        $ts = (int) round(microtime(true) * 1000);
        return Http::request("{$this->baseUrl}/api/v1/payment-gateway/checkout/by-order/" . rawurlencode($orderId), 'GET', [
            'X-Merchant-Id' => $this->merchantId,
            'X-Timestamp' => (string) $ts,
            'X-Signature' => hash_hmac('sha256', "{$this->merchantId}|$orderId|$ts", $this->secretKey),
        ])['data'];
    }
}

/** Xác minh chữ ký webhook / IPN. $rawBody là body gốc: file_get_contents('php://input'). */
class Webhook
{
    public static function verify(string $rawBody, array $headers, string $secret, int $tolerance = 300): bool
    {
        $h = array_change_key_case($headers, CASE_LOWER);
        $header = $h['x-bankgateway-signature'] ?? ($h['x-bgw-signature-256'] ?? '');
        if (strpos($header, 'v1=') !== false) {
            parse_str(str_replace(',', '&', $header), $p);
            $t = $p['t'] ?? null;
            $v1 = $p['v1'] ?? null;
        } else {
            $t = $h['x-bankgateway-timestamp'] ?? null;
            $v1 = $header;
        }
        if (!$t || !$v1) {
            return false;
        }
        $tsMs = $t > 1e12 ? (int) $t : (int) $t * 1000;
        if (abs(round(microtime(true) * 1000) - $tsMs) > $tolerance * 1000) {
            return false;
        }
        return hash_equals(hash_hmac('sha256', $t . '.' . $rawBody, $secret), $v1);
    }
}
