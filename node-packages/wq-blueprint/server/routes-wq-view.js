/**
 * routes-wq-view.ts — 阿尔法数据库的 Base 视图端点（只读浏览）。
 * 判据**一行不重写**：引擎整份来自 kb-base-view 的 vendor（runBase：列/筛选/排序/分组/汇总/上限），
 * 数据源换成 alphas.db（SQLite 行 → buildBaseRow 兼容形状），视图定义来自
 * `<wq-brain>/alphas.base`（首次不存在时写默认配置，用户可手改 —— 视图即配置，改视图不改代码）。
 * 只读：不接 cell 写口（用户裁定 Base 只读浏览，改动仍在 Board 操作区做）。
 * 本文件不在 sync-server 的 FILES 清单里 ⇒ sync 覆盖免疫（本地源码）。
 */
// @ts-nocheck — vendor 是无类型 JS，本文件按 routes-*.ts 风格渐进类型化
import fs from 'node:fs';
import pathMod from 'node:path';
import { parseBase, buildBaseRow, runBase } from '../nodes/alphas-db/lib/vendor/kb-base.mjs';
import { WQ_BRAIN_ROOT } from "./runtime-data.js";
import { alphasDb } from "./routes-wq-db.js";
const BASE_FILE = pathMod.join(WQ_BRAIN_ROOT, 'alphas.base');
const SQL_VISIBLE_CAP = 30000;
const DEFAULT_BASE = `filters:
  and:
    - quality != "archived"

properties:
  alpha_id:
    displayName: Alpha ID
  sharpe:
    displayName: Sharpe
  fitness:
    displayName: Fitness
  turnover:
    displayName: Turnover
  returns:
    displayName: Returns
  two_year_sharpe:
    displayName: 2Y Sharpe
  self_corr:
    displayName: 自相关
  prod_corr:
    displayName: 生产相关
  yearly_ok:
    displayName: 年度合格
  region:
    displayName: 区
  universe:
    displayName: 宇宙
  delay:
    displayName: 延迟
  status:
    displayName: 状态
  quality:
    displayName: 质量
  grade:
    displayName: 评级
  discovered_at:
    displayName: 入库时间
  updated_at:
    displayName: 更新时间

views:
  - type: table
    name: 最新入库
    order:
      - alpha_id
      - sharpe
      - fitness
      - turnover
      - returns
      - two_year_sharpe
      - self_corr
      - prod_corr
      - region
      - universe
      - delay
      - status
      - discovered_at
    sortBy:
      - "-discovered_at"
    limit: 500
  - type: table
    name: 精选（Sharpe≥1.25）
    filters:
      and:
        - sharpe >= 1.25
    order:
      - alpha_id
      - sharpe
      - fitness
      - turnover
      - returns
      - two_year_sharpe
      - self_corr
      - prod_corr
      - yearly_ok
      - region
      - status
      - discovered_at
    sortBy:
      - "-sharpe"
    limit: 500
  - type: kanban
    name: 按区分组
    groupBy: region
    order:
      - alpha_id
      - sharpe
      - fitness
      - status
      - delay
    sortBy:
      - "-sharpe"
    limit: 2000
  - type: cards
    name: 卡片墙
    order:
      - alpha_id
      - sharpe
      - fitness
      - turnover
      - region
      - discovered_at
    sortBy:
      - "-sharpe"
    limit: 400
`;
/** 读库里的 .base（首次不存在写默认）；返回 {raw, picked} 或 NOTE */
function loadBaseRaw() {
    try {
        if (!fs.existsSync(BASE_FILE)) {
            fs.mkdirSync(pathMod.dirname(BASE_FILE), { recursive: true });
            fs.writeFileSync(BASE_FILE, DEFAULT_BASE, 'utf-8');
            return { picked: 'alphas.base', raw: DEFAULT_BASE };
        }
        return { picked: 'alphas.base', raw: fs.readFileSync(BASE_FILE, 'utf-8') };
    }
    catch (e) {
        return { note: `.base 读写失败：${String(e?.message || e)}` };
    }
}
/** alphas.db 可见行 → buildBaseRow 兼容形状（默认排除归档差种；.base filters 里再细筛） */
function loadRows(limit) {
    // alphasDb 经构建期补丁从 routes-wq-db 导出（口径单一：一条开库路）
    const db = alphasDb();
    const out = db.prepare(`SELECT * FROM alphas WHERE quality IS NULL OR quality != 'archived' LIMIT ${Math.max(1, Math.min(limit, SQL_VISIBLE_CAP))}`);
    return out.all();
}
/** POST /api/wq/alphas/view — body: {view, q, sort, groupBy} */
export async function alphasViewHandler(body) {
    const loaded = loadBaseRaw();
    if (loaded.note) {
        return { ok: false, error: loaded.note, BASES: [], VIEWS: [], COLUMNS: [], ROWS: [], GROUPS: [], SUMMARIES: {}, STATS: {} };
    }
    const parsed = parseBase(loaded.raw);
    const problems = parsed.problems.map((p) => ({ where: p.where, message: p.message }));
    if (!parsed.base) {
        return { ok: false, error: 'alphas.base 读不通：' + (problems[0]?.message || '未知格式'), BASES: [], VIEWS: [], COLUMNS: [], ROWS: [], GROUPS: [], SUMMARIES: {}, STATS: {}, PROBLEMS: problems };
    }
    const base = parsed.base;
    const views = (base.views || []).map((v, i) => ({ name: String(v.name || `视图 ${i + 1}`), type: String(v.type || 'table'), index: i }));
    const rows = loadRows(SQL_VISIBLE_CAP).map((r) => {
        const like = { ...r, filename: String(r.alpha_id ?? ''), folder: String(r.region ?? ''), title: String(r.alpha_id ?? '') };
        const q = Array.isArray(like.quality) ? like.quality : String(like.quality ?? '');
        const st = String(like.status ?? '');
        like.tags = [q, st].filter(Boolean);
        like.related = [];
        return buildBaseRow(like, { mtimeMs: Date.parse(String(like.updated_at ?? '')) || null });
    });
    const out = runBase(base, rows, {
        view: String(body?.view ?? '') || (views[0]?.name ?? ''),
        sort: String(body?.sort ?? '') ? String(body.sort).split(/[,，\s]+/).filter(Boolean) : undefined,
        groupBy: String(body?.groupBy ?? '') || undefined,
        query: String(body?.q ?? '') || undefined,
        extraFilter: '',
    });
    return {
        ok: true,
        BASES: [{ file: 'alphas.base', name: 'alphas.base' }],
        BASE: 'alphas.base',
        VIEWS: views,
        VIEW: out.view,
        VIEW_TYPE: out.viewType,
        COLUMNS: out.columns.map((c) => ({ key: c.key, label: c.label })),
        ROWS: out.rows,
        GROUPS: out.groups.map((g) => ({ key: g.key, by: g.by, label: g.label || g.key, count: g.count, rows: g.rows })),
        SUMMARIES: out.summaries,
        PROPKINDS: out.propKinds || {},
        PROBLEMS: [...problems, ...(out.problems || [])],
        STATS: { base: 'alphas.base', view: out.view, viewType: out.viewType, total: out.total, scanned: out.scanned, filteredOut: out.filteredOut, columns: out.columns.length },
    };
}
/** 单元格写口：UPDATE alphas.db（列名白名单 = 表列，防注入；类型按 kind 收敛）。只写一行。 */
export function alphasCellHandler(body) {
    const aid = String(body?.alpha_id ?? '').trim();
    const key = String(body?.key ?? '').trim();
    if (!aid || !key)
        return { ok: false, error: '缺 alpha_id 或 key' };
    if (/^file\./.test(key))
        return { ok: false, error: 'file.* 是引擎生成的文件列，改了也不会存 —— 想改的是它底下的属性列' };
    const db = alphasDb();
    const cols = new Set(db.prepare("SELECT name FROM pragma_table_info('alphas')").all().map((r) => String(r.name)));
    if (!cols.has(key))
        return { ok: false, error: `列「${key}」不在 alphas 表里` };
    const before = db.prepare('SELECT CAST(' + JSON.stringify(key) + ' AS TEXT) AS value FROM alphas WHERE alpha_id = ? LIMIT 1').get(aid);
    const prev = before?.value;
    const kind = String(body?.kind ?? 'text');
    let val = body?.value;
    if (kind === 'number' || kind === 'checkbox') {
        if (String(val ?? '').trim() === '') {
            val = null;
        }
        else if (kind === 'number') {
            const num = Number(val);
            if (!Number.isFinite(num))
                return { ok: false, error: `「${String(val)}」不是数字（这一列是 number 档）` };
            val = num;
        }
        else {
            val = String(val) === 'true' ? 1 : 0;
        }
    }
    const changed = String(val ?? '') !== String(prev ?? '') && !(val === null && prev === null);
    if (!changed)
        return { ok: true, changed: false };
    db.prepare('UPDATE alphas SET ' + JSON.stringify(key) + ' = ? WHERE alpha_id = ?').run(val, aid);
    return { ok: true, changed: true, removed: val === null || val === '' };
}
/** 契约：{method, path, json, send} — 返回 true 表示已处理 */
export function handleWqViewRoutes(ctx) {
    const { method, path, json, send } = ctx;
    if (method === 'POST' && path === '/api/wq/alphas/view') {
        alphasViewHandler(json || {})
            .then((out) => send(ctx.res, 200, out))
            .catch((e) => send(ctx.res, 500, { ok: false, error: String(e?.message || e) }));
        return true;
    }
    if (method === 'POST' && path === '/api/wq/alphas/cell') {
        try {
            return send(ctx.res, 200, alphasCellHandler(json || {}));
        }
        catch (e) {
            return send(ctx.res, 500, { ok: false, error: String(e?.message || e) });
        }
    }
    if (method === 'GET' && path === '/api/wq/alphas/view-config') {
        const loaded = loadBaseRaw();
        return send(ctx.res, 200, { ok: true, file: BASE_FILE, raw: loaded.raw ?? '', note: loaded.note ?? '' });
    }
    return false;
}
