#!/usr/bin/env bash
set -euo pipefail
BASE="${BASE:-https://pay.example.com}"

# 1. Health
curl -fsS "$BASE/healthz" | jq

# 2. Simulated SellDone start request (compute HMAC server-side in your CI)
echo "Run manual cart->payment->return flow with test PAN 4242 4242 4242 4242."
echo "Other matrix cards:"
echo "  4000 0000 0000 0002 -> generic decline"
echo "  4000 0000 0000 9995 -> insufficient funds"
echo "  4000 0027 6000 3184 -> 3-DS challenge"
