#!/usr/bin/env bash
# 数据库备份：输出到 backups/mysql-<时间戳>.sql.gz（OPS-09）
set -euo pipefail

cd "$(dirname "$0")/.."
mkdir -p backups
stamp="$(date +%Y%m%d-%H%M%S)"
file="backups/mysql-${stamp}.sql.gz"

echo "[backup] 导出 MySQL 到 $file"
docker compose exec -T mysql sh -c \
  'exec mysqldump -uroot -p"$MYSQL_ROOT_PASSWORD" --single-transaction --quick --routines --events "$MYSQL_DATABASE"' \
  | gzip > "$file"

echo "[backup] 完成：$file ($(du -h "$file" | cut -f1))"
echo "[backup] 提示：请将备份复制到宿主机之外的存储，并按保留策略清理旧文件"
