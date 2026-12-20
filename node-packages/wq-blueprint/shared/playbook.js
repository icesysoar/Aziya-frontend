/**
 * playbook.ts — 方法卡的唯一读取口（2026-10-06）
 * ============================================================================
 * 存在理由：`data/skills/wq-strategy-matrix/SKILL.md`（591 行可执行矩阵）与
 * `.aziya/knowledge/alpha-mining-experience.md`（17 节实测叙事）**一直在盘上，
 * 而工作流运行时读不到** —— 面板上没有任何知识面入口，执行器也不 import 它们。
 * 于是「换信号锚」「换地区」「maxTrade=ON 破 CONCENTRATED」这些**已经验证过的方法**，
 * 只有翻文档的人知道，跑图的人不知道。
 *
 * 这一层只做三件事，且**明确不做**第四件：
 *   ① 把那两份文档的结论读成结构（playbook.json 是它们的机器可读投影）；
 *   ② 交到 strategy 节点的出口（每轮开局都看得到）；
 *   ③ 面板上让它可点（见 WqBoard「本轮可选方法」区）。
 * **不做**：不替操作员裁路线。换信号/换地区是他的决定，strategy 只报「哪些路走过、撞在哪堵墙」。
 *
 * 读不到时**返回空骨架并说明**，绝不静默装作「没有方法」——
 * 「方法库读不出来」与「方法库是空的」在下游是两件完全不同的事。
 */
import fs from "../lib/adapters/node-fs.js";
import path from "../lib/adapters/node-path.js";
/** 读不到时的空骨架 —— 每一处都写着「读不到」，不装作「没有方法」 */
export const EMPTY_PLAYBOOK = {
    version: 0,
    updated_at: '读不到（方法库文件缺失或解析失败）',
    sources: { narrative: '', matrix: '' },
    region_playbooks: [],
    excluded_routes: [],
    wall_keys: [],
};
let cache = null;
/**
 * 读方法卡。**缓存按 mtime 失效** ——
 * 操作员改一份策略卡不该要求重启后端（那是「改了没生效」的第二种形态）。
 * 读不到 / 解析失败一律返回空骨架 + 把原因写进 updated_at（让它在面板上可见）。
 */
export function readPlaybook(repoRoot) {
    // ★ 这里原来写的是 `repoRoot: string = process.cwd()` —— **默认参数在调用时求值**，
    //   而本文件被浏览器侧的 strategyExec import（executors.ts:31），
    //   浏览器里没有 `process` 全局 ⇒ 一调用就 ReferenceError: process is not defined
    //   （症状：整条工作流在第一个节点就挂，看起来像"图坏了"，其实只是一行默认值）。
    //   修法：**默认参数里不碰 process**；真要路径时显式传，浏览器侧走下面的兜底。
    //
    // ★★ 第二次踩同一个坑（2026-10-07 实测，前端画布运行报
    //   `Module "node:path" has been externalized for browser compatibility.
    //    Cannot access "node:path.join" in client code`）：
    //   上次只给 `defaultRepoRoot()` 加了 typeof 守卫，却把 **`path.join` 留在了 try 之外** ——
    //   而 vite 在浏览器侧把 `node:path` 代理成 `__vite-browser-external`，
    //   **模块求值不抛、一访问属性就抛** ⇒ 那一行直接穿透下面的 try/catch。
    //   于是「方法库读不到」这件事又变回「整条工作流在第一个节点崩」。
    //   ⇒ 纪律：**整个函数体（含一切对 node 内置模块的访问）必须在 try 里面**，
    //     只把 `EMPTY_PLAYBOOK` 的构造留在外面。
    try {
        const root = repoRoot || defaultRepoRoot();
        const p = path.join(root, 'data', 'skills', 'wq-strategy-matrix', 'playbook.json');
        if (!fs.existsSync(p))
            return { ...EMPTY_PLAYBOOK, updated_at: '读不到（data/skills/wq-strategy-matrix/playbook.json 不存在）' };
        const st = fs.statSync(p);
        if (cache && cache.mtimeMs === st.mtimeMs)
            return cache.value;
        const parsed = JSON.parse(fs.readFileSync(p, 'utf-8').replace(/^\uFEFF/, ''));
        // 结构自检：三个必备数组缺一个就当读不到（半张卡比没有卡更危险 ——
        // 它会让「已排除路线」这一格空着，读起来像「没排除过任何路线」）。
        for (const k of ['region_playbooks', 'excluded_routes', 'wall_keys']) {
            if (!Array.isArray(parsed[k])) {
                return { ...EMPTY_PLAYBOOK, updated_at: `读到了但结构缺 ${k}（方法卡半张比空卡危险：已排除路线会显示成「没排除过」）` };
            }
        }
        cache = { mtimeMs: st.mtimeMs, value: parsed };
        return parsed;
    }
    catch (e) {
        return { ...EMPTY_PLAYBOOK, updated_at: `读失败：${e instanceof Error ? e.message : String(e)}` };
    }
}
/** 测试用：清缓存（改了文件立刻重读，不必换 mtime） */
export function resetPlaybookCache() {
    cache = null;
}
/**
 * 仓库根的兜底求值：**浏览器与 Node 两侧都能活**。
 *
 * 浏览器侧（strategyExec 在前端跑）拿不到 cwd，此时返回空串，
 *  走到 `fs.existsSync` 会抛（fs 也不在浏览器里），
 * 由上层的 try/catch 接住并返回 EMPTY_PLAYBOOK —— **「方法库读不出来」如实上报**，
 * 而不是整个节点崩掉。
 */
export function defaultRepoRoot() {
    // 浏览器里 process 不存在 ⇒ 必须用 typeof 判，不能直接 `typeof process === "undefined"` 之外的写法
    if (typeof process === 'undefined')
        return '';
    try {
        return process.cwd();
    }
    catch {
        return '';
    }
}
