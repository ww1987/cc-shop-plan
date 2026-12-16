#!/usr/bin/env bash
# 本地/CI 冒烟：healthz、API、深链、静态资源、gzip 五项断言（OPS-06 / AC-DEP-03~06）
set -uo pipefail

BASE_URL="${BASE_URL:-http://localhost:8080}"
failures=0

pass() { echo "PASS  $1"; }
fail() { echo "FAIL  $1"; failures=$((failures + 1)); }

# 1. Nginx 健康检查
health="$(curl -fsS "$BASE_URL/healthz" 2>/dev/null || true)"
if printf '%s' "$health" | grep -q '^ok'; then pass "healthz 返回 ok"; else fail "healthz 不可用（$BASE_URL/healthz）"; fi

# 2. API 反代：返回统一结构且金额为分
api="$(curl -fsS "$BASE_URL/api/products" 2>/dev/null || true)"
if printf '%s' "$api" | grep -q '"code":0' && printf '%s' "$api" | grep -q '"price_cents"'; then
  pass "GET /api/products 返回 {code:0} 且含 price_cents"
else
  fail "GET /api/products 异常：$(printf '%s' "$api" | head -c 160)"
fi

# 3. SPA 深链：直接访问 /orders 刷新应返回 HTML 而非 404
page="$(curl -fsS "$BASE_URL/orders" 2>/dev/null || true)"
if printf '%s' "$page" | grep -q '<div id="app">'; then
  pass "深链 /orders 返回 HTML"
else
  fail "深链 /orders 未返回 index.html"
fi

# 4. 静态资源：从 index 提取带 hash 的主 JS 并校验 200 + 长缓存
index_html="$(curl -fsS "$BASE_URL/" 2>/dev/null || true)"
asset="$(printf '%s' "$index_html" | grep -oE '/assets/[A-Za-z0-9._-]+\.js' | head -1)"
if [ -n "$asset" ]; then
  asset_headers="$(curl -fsS -D - -o /dev/null "$BASE_URL$asset" 2>/dev/null || true)"
  if printf '%s' "$asset_headers" | grep -q '200' && printf '%s' "$asset_headers" | grep -qi 'immutable'; then
    pass "静态资源 $asset 200 且 immutable"
  else
    fail "静态资源 $asset 状态或缓存头异常"
  fi
else
  fail "index.html 中未找到 /assets/*.js"
fi

# 5. gzip：主 JS 与 /api/products 在 Accept-Encoding: gzip 下均压缩
gz_ok=1
if [ -n "$asset" ]; then
  asset_h="$(curl -fsS -H 'Accept-Encoding: gzip' -D - -o /dev/null "$BASE_URL$asset" 2>/dev/null || true)"
  printf '%s' "$asset_h" | grep -qi 'content-encoding: gzip' || gz_ok=0
else
  gz_ok=0
fi
api_h="$(curl -fsS -H 'Accept-Encoding: gzip' -D - -o /dev/null "$BASE_URL/api/products" 2>/dev/null || true)"
printf '%s' "$api_h" | grep -qi 'content-encoding: gzip' || gz_ok=0
if [ "$gz_ok" = "1" ]; then pass "主 JS 与 /api/products 启用 gzip"; else fail "gzip 未对主 JS 或 API 生效"; fi

echo "----"
if [ "$failures" -gt 0 ]; then
  echo "冒烟失败：$failures 项"
  exit 1
fi
echo "冒烟通过：5 项"
