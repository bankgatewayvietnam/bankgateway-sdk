export declare const DEFAULT_BASE_URL: string;

export declare class BankGatewayError extends Error {
  status: number;
  code?: string;
  retryable: boolean;
  requestId?: string;
  body?: unknown;
}

export interface LookupResult {
  requestId: string;
  bankCode: string;
  accountNumber: string;
  accountName: string;
  cached: boolean;
  verifiedAt: string;
  feeChargedVnd: number;
  chargeMethod: "PAY_AS_YOU_GO" | "MONTHLY_PASS_30_DAYS" | "LIFETIME_VAULT";
  quotaRemaining: { subscriptionQuota: number; vaultQuota: number; walletBalanceVnd: number };
  latencyMs: number;
}

export interface BatchItem { bankCode: string; accountNumber: string; clientRef?: string }

export declare class BankGateway {
  constructor(options: { apiKey: string; baseUrl?: string; timeoutMs?: number });
  lookup(input: { bankCode: string; accountNumber: string }, options?: { idempotencyKey?: string }): Promise<LookupResult>;
  createBatch(items: BatchItem[], options?: { webhookUrl?: string; webhookSecret?: string; idempotencyKey?: string }): Promise<{ jobId: string; totalItems: number; status: string; webhookSecret?: string }>;
  getBatch(jobId: string): Promise<Record<string, unknown>>;
  cancelBatch(jobId: string): Promise<Record<string, unknown>>;
  getWallet(): Promise<{ balanceVnd: number; availableVnd: number; subscriptionQuota: number; vaultQuota: number }>;
}

export interface BankTransaction {
  transactionID: string;
  amount: number;
  currency: "VND";
  balanceAfter: number;
  description: string;
  transactionDate: string;
  bookingDateTime: string;
  type: "IN" | "OUT";
  creditDebitIndicator: "CRDT" | "DBIT";
  bankCode: string;
  counterPartyAccount: string | null;
  counterPartyName: string | null;
}

export declare function getTransactions(input: {
  accountNumber: string;
  token: string;
  limit?: number;
  sync?: boolean;
  baseUrl?: string;
}): Promise<BankTransaction[]>;

export interface CheckoutOrder {
  sessionId: string;
  orderId: string;
  paymentCode: string;
  amount: number;
  status: "PENDING" | "PAID" | "REVIEW_REQUIRED" | "REJECTED" | "EXPIRED" | "CANCELLED";
  checkoutUrl?: string;
  qrString?: string;
  expiresAt: string;
  paidAmount?: number;
  paidAt?: string | null;
}

export declare class Checkout {
  constructor(options: { merchantId: string; secretKey: string; environment?: "LIVE" | "SANDBOX"; baseUrl?: string });
  createOrder(input: {
    orderId: string;
    amount: number;
    description?: string;
    returnUrl?: string;
    cancelUrl?: string;
    webhookUrl?: string;
    nodeId?: string;
  }): Promise<CheckoutOrder>;
  getOrder(orderId: string): Promise<CheckoutOrder>;
}

export declare function verifyWebhook(
  rawBody: string,
  headers: Record<string, string | string[] | undefined>,
  secret: string,
  toleranceSec?: number,
): boolean;
