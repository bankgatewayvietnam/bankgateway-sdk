// Server nhận webhook/IPN tối giản, không cần Express.
// Chạy: BGW_WEBHOOK_SECRET=... node examples/webhook-server.mjs   (lắng nghe cổng 3000)
import http from "node:http";
import { verifyWebhook } from "../js/src/index.js";

const seen = new Set();
http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    if (!verifyWebhook(raw, req.headers, process.env.BGW_WEBHOOK_SECRET)) {
      res.writeHead(401).end();
      return;
    }
    const id = req.headers["x-bankgateway-event-id"];
    if (id && seen.has(id)) return res.writeHead(200).end(); // đã xử lý
    if (id) seen.add(id);
    const event = JSON.parse(raw);
    console.log("Sự kiện:", req.headers["x-bankgateway-event"], event);
    res.writeHead(200).end(); // trả 2xx trong 10 giây, việc nặng đưa vào hàng đợi
  });
}).listen(3000, () => console.log("Webhook server: http://localhost:3000"));
