// wq/alphas-db 节点注册（§7 迁移自 family-defs.ts；spec/outputMap 与原集中版逐字节一致）
export const spec = {
    type: 'wq/alphas-db',
    title: 'Alpha 数据库',
    icon: 'table',
    description: '本地Alpha 库的**写入 + 读取 + 补数据**三合一（2026-10-06 合并，原独立的 wq/ingest 已并入）：\n\n'
        + '· **写入**：接质量门的 submittable / promising 批量落库（按 alpha_id 去重，合成占位 `mock-*` 跳过不污染库）\n'
        + '· **读取**：查看所有挖到的 Alpha，按 sharpe/fitness/turnover/returns 排序，配额与累计回测统计\n'
        + '· **补数据**：库里的行缺官方读数（returns / 2Y / PC / yearly 等）时，可调平台 API 重新取回后回填 —— '
        + '「精选」视图只按 sharpe 挑，会挑出一批过不了提交门的行，补数据正是把它们救回来或确认救不回来的手段',
    widgets: {
        // 写入侧（从 wq/ingest 搬来）：promising 是「有希望但未过线」，默认入库是因为
        // 它们常在下一轮 repair 后翻身；关掉则只留真正过线的（库会小很多，但修不回来的就彻底没痕迹了）。
        also_store_promising: [['true', 'false'], { widget_type: 'combo', default: 'true' }],
        // ⚠ 2026-10-07 摘掉两颗**假旋钮**（`backfill_batch` / `backfill_only_missing`）：
        //   `wq-widget-wiring` 那把锁在测 A「面板给了而执行器从不读 = 用户调它什么都不会发生」里
        //   点名了它们 —— `executors.ts` 全文零命中，`alphasDbExec` 一个字都没读。
        //   补数据这件事当前住在**储存器面板自己那颗按钮**上（`boards/WqBoard.vue` 打
        //   `/api/wq/backfill`，body 里 `limit: 20` 正是那个「每批条数」的写死值）。
        //   接回来的前提 = 执行器/那条 POST 真读这两个键（T-211/T-212，涉及平台调用量，由 WQ 会话做）；
        //   旧图里残留的这两个参数不动（没人读 = 无害，删它反而洗掉别人图上的原始值）。
    },
    // `ingested` 入口 = **sink**：本节点从不读它，保留只为兼容旧图那条「入库 → 数据库」的接线（不破已有工作流）。
    inputs: { ingested: 'JSON', submittable: 'wq.alphas', promising: 'wq.alphas' },
    outputs: { rows: 'JSON', ingested: 'JSON', skipped: 'JSON' },
    defaults: { also_store_promising: 'true' },
    zone: 'right',
};
export const outputMap = { rows: 'rows', ingested: 'ingested', skipped: 'skipped' };
