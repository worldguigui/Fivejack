#!/usr/bin/env bash
# SQLite 每日备份：优先 sqlite3 在线备份（WAL 安全），无 sqlite3 时退化拷贝三件套。
# crontab：0 4 * * * /home/ubuntu/fj/bin/backup.sh >> /home/ubuntu/fj/backup/backup.log 2>&1
set -euo pipefail

DB="/home/ubuntu/fj/data/five-dragon.db"
DEST="/home/ubuntu/fj/backup"
KEEP=14   # 保留最近 14 份

mkdir -p "$DEST"
STAMP="$(date +%Y%m%d-%H%M%S)"

if command -v sqlite3 >/dev/null 2>&1; then
    sqlite3 "$DB" ".backup '$DEST/five-dragon-$STAMP.db'"
else
    # WAL 模式下直接 cp 需同时带上 -wal/-shm 才一致
    cp "$DB" "$DEST/five-dragon-$STAMP.db"
    [ -f "$DB-wal" ] && cp "$DB-wal" "$DEST/five-dragon-$STAMP.db-wal"
    [ -f "$DB-shm" ] && cp "$DB-shm" "$DEST/five-dragon-$STAMP.db-shm"
fi

# 清理过期备份
ls -1t "$DEST"/five-dragon-*.db 2>/dev/null | tail -n +$((KEEP + 1)) | while read -r f; do
    rm -f "$f" "$f-wal" "$f-shm"
done

echo "$(date '+%F %T') backup ok: five-dragon-$STAMP.db"
