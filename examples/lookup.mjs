// Chạy: BANKGATEWAY_API_KEY=bg_live_... node examples/lookup.mjs MB 0783825888
import { BankGateway, BankGatewayError } from "../js/src/index.js";

const [bankCode = "MB", accountNumber = "0783825888"] = process.argv.slice(2);
const bg = new BankGateway({ apiKey: process.env.BANKGATEWAY_API_KEY });

try {
  const r = await bg.lookup({ bankCode, accountNumber });
  console.log(`${r.bankCode} ${r.accountNumber}: ${r.accountName} (phí ${r.feeChargedVnd} đ)`);
} catch (e) {
  if (!(e instanceof BankGatewayError)) throw e;
  console.error(`Lỗi ${e.status} ${e.code ?? ""}: ${e.message}${e.retryable ? " — có thể thử lại" : ""}`);
  process.exitCode = 1;
}
