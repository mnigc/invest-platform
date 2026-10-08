-- ============================================================
-- 【一次性迁移 · 模块下线时已执行，此处仅存档备查，请勿重复运行】
-- 清理已下线模块：股票风险溢价与轮动 (equity-cycle) &
--               回撤与修复 (etf-drawdown) & ETF 策略回测 (etf-backtest)
-- 注意：删除 assets 会级联清理其 asset_prices（仅这三个模块在用）。
-- 共享资源不受影响：FRED 序列 BBB/HY OAS（信用压力共用）、DFII10（黄金共用）、
--                   ^GSPC 等指数（宏观体制回测共用）、analysis_results 表本身。
-- ============================================================

BEGIN;

-- 1) 预计算分析结果（analysis_results 为共享表，仅删这两个 endpoint 的行）
DELETE FROM analysis_results
WHERE endpoint IN ('analysis/etf-drawdown', 'analysis/etf-backtest');

-- 2) 行业 ETF（周期/防御）与宽基 ETF 资产（asset_prices 级联删除）
DELETE FROM asset_prices
WHERE asset_id IN (
  SELECT id FROM assets
  WHERE symbol IN ('XLI','XLY','XLE','XLB','XLU','XLP','SPY','VOO','QQQ')
);
DELETE FROM assets
WHERE symbol IN ('XLI','XLY','XLE','XLB','XLU','XLP','SPY','VOO','QQQ');

-- 3) 同步日志中已下线模块的记录（indices 日志保留，指数同步仍在运行）
DELETE FROM data_sync_logs
WHERE sync_type IN ('analysis_etf_drawdown', 'analysis_etf_backtest');

COMMIT;
