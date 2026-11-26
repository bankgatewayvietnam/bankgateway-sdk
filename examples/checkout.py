# Tạo đơn VietQR thử nghiệm (SANDBOX).
# Chạy: BGW_MERCHANT_ID=BGW_... BGW_SECRET_KEY=sk_test_... python3 examples/checkout.py
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "python"))
from bankgateway import Checkout

co = Checkout(os.environ["BGW_MERCHANT_ID"], os.environ["BGW_SECRET_KEY"], environment="SANDBOX")
order = co.create_order("DH-TEST-001", 10000, description="Đơn thử nghiệm")
print("Mở trang thanh toán:", order["checkoutUrl"])
