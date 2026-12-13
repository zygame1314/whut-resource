-- 防换号接力风控迁移脚本（在 Cloudflare D1 生产库执行）
-- 示例命令：npx wrangler d1 execute whut-resource-db --remote --file=scripts/migrations/2026-anti-relay.sql

ALTER TABLE downloads ADD COLUMN device_id TEXT;
ALTER TABLE downloads ADD COLUMN parent_path TEXT;

-- 覆盖索引：热路径 checkDeviceCrossAccountLimit 及无Cookie统计均 100% COVERING INDEX 不回表
CREATE INDEX IF NOT EXISTS idx_downloads_device_time ON downloads(device_id, downloaded_at DESC, user_id);
