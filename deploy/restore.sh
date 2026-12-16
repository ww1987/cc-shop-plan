#!/usr/bin/env bash
# 数据库恢复：校验备份 → 生成恢复前快照 → 覆盖当前库 → 重启 api（OPS-09）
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

# 1) 校验备份完整性：gzip 可解压 + 至少包含一条建表语句（防止恢复损坏/错误文件）
gzip -t "$file"
tables="$(zcat "$file" | grep -c 'CREATE TABLE' || true)"
if [ "${tables:-0}" -eq 0 ]; then
  echo "[restore] 备份文件不含 CREATE TABLE，疑似不完整或非 mysqldump 产物：$file"
  exit 1
fi
echo "[restore] 备份校验通过（CREATE TABLE ×${tables}）：$file"

# 2) 恢复前快照：失败即中止，保证当前数据可回退
bash deploy/backup.sh pre-restore
snapshot="$(ls -t backups/pre-restore-*.sql.gz | head -1)"
if [ ! -s "$snapshot" ]; then
  echo "[restore] 恢复前快照生成失败，已中止"
  exit 1
fi
echo "[restore] 恢复前快照：$snapshot"

# 3) 覆盖当前库并重启 api 重建连接池
echo "[restore] 使用 $file 覆盖数据库"
gunzip -c "$file" | docker compose exec -T mysql sh -c \
  'exec mysql -uroot -p"$MYSQL_ROOT_PASSWORD" "$MYSQL_DATABASE"'

echo "[restore] 重启 api 以重建连接池"
docker compose restart api
echo "[restore] 完成，请执行 deploy/smoke.sh 复核；如需回退可用 $snapshot"
