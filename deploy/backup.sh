#!/usr/bin/env bash
# 数据库备份：输出到 backups/<前缀>-<时间戳>.sql.gz（OPS-09）
# 用法：deploy/backup.sh [前缀]   # 默认 mysql，restore.sh 用 pre-restore
set -euo pipefail

cd "$(dirname "$0")/.."
mkdir -p backups
prefix="${1:-mysql}"
stamp="$(date +%Y%m%d-%H%M%S)"
file="backups/${prefix}-${stamp}.sql.gz"

echo "[backup] 导出 MySQL 到 $file"
docker compose exec -T mysql sh -c \
  'exec mysqldump -uroot -p"$MYSQL_ROOT_PASSWORD" --single-transaction --quick --routines --events "$MYSQL_DATABASE"' \
  | gzip > "$file"

# 校验产物可解压，避免留下损坏的备份文件
gzip -t "$file"

echo "[backup] 完成并校验通过：$file ($(du -h "$file" | cut -f1))"
echo "[backup] 提示：请将备份复制到宿主机之外的存储，并按保留策略清理旧文件"
