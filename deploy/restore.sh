#!/usr/bin/env bash
# 数据库恢复：覆盖当前库后重启 api（OPS-09）
# 用法： deploy/restore.sh backups/mysql-20261216-120000.sql.gz --yes
set -euo pipefail

cd "$(dirname "$0")/.."

file="${1:-}"
confirm="${2:-}"
if [ -z "$file" ] || [ ! -f "$file" ]; then
  echo "用法：deploy/restore.sh <备份文件.sql.gz> --yes"
  exit 1
fi
if [ "$confirm" != "--yes" ] && [ "${CONFIRM:-}" != "yes" ]; then
  echo "恢复会覆盖当前数据库。确认后加 --yes 或设置 CONFIRM=yes。"
  exit 1
fi

echo "[restore] 使用 $file 覆盖数据库"
gunzip -c "$file" | docker compose exec -T mysql sh -c \
  'exec mysql -uroot -p"$MYSQL_ROOT_PASSWORD" "$MYSQL_DATABASE"'

echo "[restore] 重启 api 以重建连接池"
docker compose restart api
echo "[restore] 完成，请执行 deploy/smoke.sh 复核"
