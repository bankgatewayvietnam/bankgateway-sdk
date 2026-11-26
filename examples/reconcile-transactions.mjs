// Gạch nợ tự động: đọc giao dịch tiền vào, khớp mã đơn trong nội dung chuyển khoản.
// Chạy: BGW_ACCOUNT_TOKEN=bgw_live_... node examples/reconcile-transactions.mjs 0783825888
import { getTransactions } from "../js/src/index.js";

const accountNumber = process.argv[2];
const processed = new Set(); // thực tế: lưu transactionID trong DB để chống trùng

const txs = await getTransactions({ accountNumber, token: process.env.BGW_ACCOUNT_TOKEN, limit: 100 });
for (const tx of txs) {
  if (tx.type !== "IN" || processed.has(tx.transactionID)) continue;
  const orderCode = tx.description.match(/\bDH\d+\b/i)?.[0]; // ví dụ mã đơn dạng DH10293
  if (!orderCode) continue;
  console.log(`Đơn ${orderCode.toUpperCase()} đã nhận ${tx.amount.toLocaleString("vi-VN")} đ (${tx.transactionID})`);
  processed.add(tx.transactionID);
}
