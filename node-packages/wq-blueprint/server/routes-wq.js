/**
 * routes-wq.ts — WQ 因子研究域 mock 路由（自旧树 mock/server.ts 同款实现迁入）
 * 单一端点：POST /api/wq/digging —— 挖掘会话引擎（wq/digging 节点的真实执行后端）。
 *
 * 诚实 mock 语义（旧树原样保留，MS-8 验收门）：
 *   · 确定性结果（非随机、非假数据）：按 exprs 序号 + 阈值推导 sharpe/fitness/corr，
 *     同一输入必得同一输出 —— 可单测、可回归；
 *   · 每条结果显式标注 `engine: 'mock'`，响应附 note 说明 BRAIN 会话未配置、
 *     R2 拍板后替换为真实会话（届时接凭据于后端环境变量，不入仓库、不入节点配置）；
 *   · 空表达式 → ok:false + 明确文案（不返回空成功，防「假跑通」）。
 *
 * ⚠️ 本文件**不挂 @ts-nocheck**：R11 把全仓 nocheck 文件数锁成只减不增（预算 111），
 *    新增文件须自带类型（本文件仅一个纯函数 + 一个转发器，类型成本极低）。
 */
// ─── 真实 BRAIN 回测通道（本文件头注 R2 预案的落地：凭据只在后端侧，不入仓库/节点配置）───
// Node 副作用（子进程 + 临时文件 + 真凭据 + 真实额度）的家在这里，不在
// src/node-packages/*/executors.ts —— 后者被 wq-blueprint/index.ts 的编译期 glob 拖进
// 浏览器包，Rollup 见到 `import { fileURLToPath } from 'node:url'` 直接构建失败：
// "fileURLToPath" is not exported by "__vite-browser-external"。
import fs from 'node:fs';
import pathMod from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile, spawn, spawnSync } from 'node:child_process';
// 配额落点必须与 routes-wq-db.ts 同一个常量：自己拼 '../../data/...' 会绕过
// AZIYA_DATA_ROOT（T-28③ 的整个意义就是验证实例不许写生产盘），也是一域双定义（§0 硬规则 2）。
// 临时目录同理走数据根：os.tmpdir() 在 Low IL 后端进程树里恒 EPERM（T-131，常量注释有实测凭据）。
import { GLOBAL_SKILL_ROOT, WQ_BRAIN_CATALOG_INDEX_FILE, WQ_BRAIN_DS_STATS_FILE, WQ_BRAIN_PYRAMID_FILE, WQ_BRAIN_QUOTA_FILE, WQ_BRAIN_ROOT, WQ_BRAIN_TMP_DIR, WQ_BRAIN_VAULT_QUEUE_FILE, WQ_BRAIN_VAULT_AUTOPILOT_FILE, WQ_BRAIN_VAULT_LEDGER_FILE, WQ_LAUNCH_QUEUE_FILE, SIDECARS_FILE, WORKFLOWS_ROOT, ensureDir } from "./runtime-data.js";
// T-709：侧车监督（stdio 死管道守卫 + 登记账 + 重启孤儿回收；kill 复用 comfy-runtime.killTree）
import { superviseSidecar } from "./lib/sidecar-supervisor.js";
import { killTree } from "./comfy-runtime.js";
/** 登记账 deps（fs 真实现；kill 走 killTree 杀整棵树 —— 不建第二份执行序，宪法 §0 硬规则 2） */
function sidecarDeps() {
    const readLedger = () => {
        try {
            const v = JSON.parse(fs.readFileSync(SIDECARS_FILE, 'utf-8'));
            return Array.isArray(v) ? v : [];
        }
        catch {
            return [];
        }
    };
    const writeLedger = (list) => {
        try {
            ensureDir(pathMod.dirname(SIDECARS_FILE));
            fs.writeFileSync(SIDECARS_FILE, JSON.stringify(list, null, 2));
        }
        catch (e) {
            console.warn('[sidecar] 登记账写盘失败（重启后这条孤儿就没人认领了）:', e instanceof Error ? e.message : String(e));
        }
    };
    return { readLedger, writeLedger, kill: (pid) => killTree(pid) };
}
// 点亮证据的跨机合并底座（设备标识 + per-cell max 合并，口径见 PyramidCellMeta 注释）
// mergePyramidCells 的**实现住在 wq-sync.ts**（纯逻辑，与 alphas 合并同族），
// 这里只 import + re-export 保 backward compat（老测试从本模块 import 它）。
import { deviceId, mergePyramidCells } from "./wq-sync.js";
// ④ 自动判定复用浏览器侧那条判据（唯一真相源），实测 Node 侧可加载（详见 judgeBatch 头注）
import { gateExec } from "../nodes/gate/execute.js";
export { mergePyramidCells };
const BRAIN_CLIENT = pathMod.resolve(pathMod.dirname(fileURLToPath(import.meta.url)), '..', 'brain', 'brain_client.py');
/**
 * 真实通道开关：默认开（这是它存在的意义），但两种情况必须关 ——
 *  · 测试宿主：起 py 子进程 + 拿真凭据打 api.worldquantbrain.com，既不 hermetic 也会烧真实额度
 *    （CI 一跑就是真调用）；
 *  · 显式 WQ_BRAIN=0：离线演示 / 无凭据环境想强行走确定性 mock。
 */
export function brainChannelUsable(env = process.env) {
    return brainChannelBlocker(env) === null;
}
/**
 * 「为什么没走真实通道」必须能说出来。此前只有 boolean ⇒ 回退时 note 只有一句
 * 「不可用」，分不清是**测试宿主故意不开**、**WQ_BRAIN=0 手动关**、还是**子进程真的炸了** ——
 * 而这三件事的下一步动作完全相反（前者正常、中者去改环境变量、后者是缺陷要查）。
 * 返回 null = 没有拦路项。
 */
export function brainChannelBlocker(env = process.env) {
    if (env.VITEST)
        return '测试宿主（VITEST）：不起子进程、不打真平台，避免 CI 烧真实额度';
    if (env.NODE_ENV === 'test')
        return '测试宿主（NODE_ENV=test）：同上';
    if (env.WQ_BRAIN === '0')
        return '显式关闭（WQ_BRAIN=0）：离线演示/无凭据环境';
    return null;
}
/**
 * 真实通道最近一次「不可用」的具体原因（读一次即清，防止上一轮的失败被读成这一轮的）。
 * 立这条的原因：execFile 的 err 与输出不合契约此前都塌成同一个 null，界面上只写
 * 「不可用」⇒ 没人知道该修什么（T-78 记过同一族：取证代码没跑 与 平台没给证据 同形）。
 */
let lastBrainFailure = null;
export function takeBrainUnavailableReason() {
    const r = lastBrainFailure;
    lastBrainFailure = null;
    return r;
}
function noteBrainFailure(reason) {
    lastBrainFailure = reason;
}
/**
 * 解释器候选链（顺序 = 优先级）：① WQ_BRAIN_PY 显式指定（绝对路径最稳，测试可钉这一格）；
 * ② `py -3.11`（Windows 启动器口径）；③ `python`/`python3`（PATH 裸解释器）；
 * ④ WorkBuddy 隔离 venv —— **这一档不能少**（2026-10-02 实测补的第四档）：本机 PATH 裸解释器
 * 就是托管 3.13.12 而**没有 requests**（实测 ModuleNotFoundError），brain_client.py 一上来就
 * import ⇒ 前三档全部实探失败 ⇒ 解析器返回 null ⇒ 整批静默回退 mock —— 只写 ①~③ 的修复在
 * 真实机器上等于没修：依赖装在隔离 venv 里，候选链却看不到它。路径跟随 homedir，不是某台机器的硬编码。
 */
export function brainPythonCandidates(env = process.env, platform = process.platform) {
    const out = [];
    const envPy = String(env.WQ_BRAIN_PY || '').trim();
    if (envPy)
        out.push({ cmd: envPy, prefix: [] });
    if (platform === 'win32')
        out.push({ cmd: 'py', prefix: ['-3.11'] });
    out.push({ cmd: platform === 'win32' ? 'python' : 'python3', prefix: [] });
    out.push({ cmd: platform === 'win32' ? 'python3' : 'python', prefix: [] });
    const home = String(env.HOME || env.USERPROFILE || '').trim();
    if (home) {
        const venv = platform === 'win32'
            ? pathMod.join(home, '.workbuddy', 'binaries', 'python', 'envs', 'default', 'Scripts', 'python.exe')
            : pathMod.join(home, '.workbuddy', 'binaries', 'python', 'envs', 'default', 'bin', 'python');
        out.push({ cmd: venv, prefix: [] });
    }
    return out;
}
/**
 * 挑一个真能干活的解释器：逐个 `-c "import requests"` 实跑（与 comfy-python 的 probeTorch 同形 ——
 * 「命令存在」不等于「能挖」，brain_client.py 一上来就 import requests，缺了它照样是 ENOENT 之外
 * 的另一类静默失败）。
 *
 * 为什么必须有这条链（2026-10-02 接管星痕翼实测，不是推测）：写死 `py -3.11` 的机器一旦没装
 * Windows Python 启动器（本机就是如此），execFile 恒 ENOENT ⇒ 整批**静默回退确定性 mock**，
 * 而那条 mock 结果照常入库、照常被 wq/memory 记成一轮「零过线」连败 —— 假证据走完了整条链，
 * 界面上只多一句小字。回退本身是设计（离线演示要能跑），**静默**不是。
 */
let brainPyCache = null;
export function resolveBrainPython(env = process.env, platform = process.platform) {
    const cands = brainPythonCandidates(env, platform);
    const key = JSON.stringify(cands);
    if (brainPyCache && brainPyCache.key === key)
        return brainPyCache.resolved;
    let resolved = null;
    const failures = [];
    for (const c of cands) {
        const label = [c.cmd, ...c.prefix].join(' ');
        try {
            const r = spawnSync(c.cmd, [...c.prefix, '-c', 'import requests'], {
                timeout: 20_000,
                windowsHide: true,
                encoding: 'utf-8',
            });
            if (!r.error && r.status === 0) {
                resolved = c;
                break;
            }
            if (r.error) {
                const code = r.error.code || 'UNKNOWN';
                // EBUSY/EPERM 等系统错误 = 宿主阻断了子进程启动本身（与解释器无关）—— 诚实记录，
                // 别把它混进「缺 requests」（2026-12-05 实测：宿主环境全部候选 EBUSY，文案却谎报「缺 requests」，
                // 多花一轮诊断才定位到是 spawn 被挡）
                failures.push({ cmd: label, kind: code === 'ENOENT' ? 'not-found' : 'spawn-blocked', detail: code });
            }
            else if (/ModuleNotFoundError/.test(String(r.stderr || ''))) {
                failures.push({ cmd: label, kind: 'no-requests', detail: '缺 requests' });
            }
            else {
                failures.push({ cmd: label, kind: 'failed', detail: `exit=${r.status} ${String(r.stderr || '').slice(0, 60)}` });
            }
        }
        catch (e) {
            failures.push({ cmd: label, kind: 'spawn-blocked', detail: e instanceof Error ? e.message : String(e) });
        }
    }
    brainPyCache = { key, resolved, failures };
    return resolved;
}
/** 测试用清缓存：候选链随 env 变，缓存不清会把上一份 env 的结论读成这一份的 */
export function resetBrainPythonCache() {
    brainPyCache = null;
}
/** 解释器候选的可读形状（失败原因里要点名试过什么，否则「不可用」三个字无从下手） */
export function describeBrainPythonCandidates(env = process.env, platform = process.platform) {
    return brainPythonCandidates(env, platform)
        .map((c) => [c.cmd, ...c.prefix].join(' '))
        .join(' / ');
}
/**
 * 探测失败的人话诊断（ParityMind 评审定案：报错不许撒谎 —— spawn 被宿主阻断（EBUSY）与
 * 「解释器缺 requests」是两类病，文案必须分开。全 EBUSY 时点名拉取通道的恢复路径）。
 */
export function describeBrainPythonFailures(env = process.env, platform = process.platform) {
    const cache = brainPyCache;
    const failures = cache && cache.key === JSON.stringify(brainPythonCandidates(env, platform))
        ? cache.failures
        : [];
    if (failures.length === 0)
        return `候选链全试过（${describeBrainPythonCandidates(env, platform)}），失败原因未记录`;
    const blocked = failures.filter((f) => f.kind === 'spawn-blocked');
    if (blocked.length === failures.length) {
        return `子进程启动被宿主阻断（${blocked[0].detail}）—— 与解释器无关，python 通道在本环境不可用；投测已由 Node 直连兜住，拉取请改在非宿主环境启动应用后进行`;
    }
    const noReq = failures.filter((f) => f.kind === 'no-requests');
    if (noReq.length === failures.length) {
        return `候选解释器全部缺 requests（${failures.map((f) => f.cmd).join(' / ')}）—— 可设环境变量 WQ_BRAIN_PY 指向带 requests 的解释器`;
    }
    return failures.map((f) => `${f.cmd}: ${f.kind}(${f.detail})`).join('；');
}
/** 单次挖掘的最大表达式数上限（防超长批次拖死 mock） */
const WQ_MAX_EXPRS = 50;
/**
 * 读共享队列（`.aziya/wq-brain/state/launch-queue.json`）。
 * 坏档当空队列 + 如实报错：宁可「看起来是空的」，也不拿半份数据去发射。
 */
function readLaunchQueueFile() {
    try {
        if (!fs.existsSync(WQ_LAUNCH_QUEUE_FILE))
            return { queue: [], total: 0, queue_file: WQ_LAUNCH_QUEUE_FILE };
        const parsed = JSON.parse(fs.readFileSync(WQ_LAUNCH_QUEUE_FILE, 'utf8'));
        const q = Array.isArray(parsed?.queue) ? parsed.queue : [];
        return { queue: q, total: q.length, queue_file: WQ_LAUNCH_QUEUE_FILE, updated_at: String(parsed?.updated_at || '') };
    }
    catch (e) {
        return { queue: [], total: 0, queue_file: WQ_LAUNCH_QUEUE_FILE, error: `队列文件读不了，当作空队列：${e instanceof Error ? e.message : String(e)}` };
    }
}
/**
 * 写共享队列。
 * - `add`：追加并按 `expr` 去重（谁在什么时候入的队来自各自的客户端）
 * - `keep`：若给了，就是**发射后剩下的**（覆盖写）；不给就只追加
 * 两种模式都保留 `expr` 的先后顺序（先到的先发）。
 */
function writeLaunchQueueFile(add, keep) {
    const cur = readLaunchQueueFile();
    const base = keep !== null ? keep : (Array.isArray(cur.queue) ? cur.queue : []);
    const seen = new Set(base.map((x) => String(x?.expr || '').trim()).filter(Boolean));
    const merged = [...base];
    for (const it of add) {
        const expr = String(it?.expr || '').trim();
        if (!expr || seen.has(expr))
            continue;
        seen.add(expr);
        merged.push({ ...it, expr, queued_at: it?.queued_at || new Date().toISOString() });
    }
    ensureDir(pathMod.dirname(WQ_LAUNCH_QUEUE_FILE));
    fs.writeFileSync(WQ_LAUNCH_QUEUE_FILE, JSON.stringify({
        queue: merged, updated_at: new Date().toISOString(),
    }, null, 2), 'utf-8');
    return { total: merged.length, updated_at: new Date().toISOString(), added: add.length, queue_file: WQ_LAUNCH_QUEUE_FILE };
}
const WQ_DIG_JOB_CAP = 30;
const digJobList = [];
const DIG_JOBS_FILE = pathMod.join(WQ_BRAIN_ROOT, 'state', 'dig_jobs.jsonl');
function digJobsAppend(j) {
    try {
        fs.mkdirSync(pathMod.dirname(DIG_JOBS_FILE), { recursive: true });
        fs.appendFileSync(DIG_JOBS_FILE, JSON.stringify({ id: j.id, started_at: j.started_at, finished_at: j.finished_at, state: j.state, n_exprs: j.n_exprs, simulated: j.simulated ?? null, error: j.error || '', verdict_headline: j.verdict?.headline || '' }) + '\n', 'utf-8');
    }
    catch { /* 存档失败不阻断任务本身 */ }
}
function digJobsReconcile() {
    try {
        if (!fs.existsSync(DIG_JOBS_FILE))
            return;
        const lines2 = fs.readFileSync(DIG_JOBS_FILE, 'utf-8').split('\n').filter(Boolean).slice(-80);
        for (const line of lines2) {
            try {
                const rec = JSON.parse(line);
                if (rec.state !== 'running' || !rec.id)
                    continue;
                digJobList.unshift({
                    id: rec.id, started_at: rec.started_at || '', finished_at: new Date().toISOString(),
                    state: 'interrupted', n_exprs: rec.n_exprs || 0,
                    note: '后端重启时仍在跑 —— 已存档不续跑；重新点运行即可重发',
                    result: null, error: '', verdict: null,
                });
            }
            catch { /* 坏行跳过 */ }
        }
        if (digJobList.length)
            console.log('[wq] dig jobs reconcile：恢复 ' + digJobList.length + ' 条中断记录（state=interrupted）');
    }
    catch { /* 读档失败不阻断启动 */ }
}
digJobsReconcile();
/**
 * ④ 自动判定 + ⑤ 提醒的判据（2026-10-07）。
 *
 * 操作员要的分工（原文）：「轮询完成后，后续的判定能否过关，也是程序化去操作的。
 * 判定完成后，会提醒操作员能否提交。」⇒ 这里在投测收尾时**替人判一次**，
 * 判完把「有 N 条待你决定」摆出来 —— 人不需要守着看结果。
 *
 * ★ 为什么直接 import 浏览器侧的 `gateExec`（而不是在 routes-wq 里重写一遍判据）：
 *   阈值与分桶规则（sharpe≥1.58 / fitness≥1.0 / SC≤0.4 / PC≤0.7 / TO∈[0.01,0.70]…）
 *   已经住在 `wq/gate` 里。抄一份到后端 = **第二处真相**，阈值一改就两边不一致
 *   ⇒ 面板显示"过线 N 条"、后端判"0 条"，没人知道该信谁。
 *   已实测：`executors.ts` 的依赖链（config / state / playbook(node:fs) / valid-ops）
 *   **在 Node 侧能正常加载并调用**（用它判 sh2.2=过 / sh0.9=拒，结论正确）。
 *
 * ⚠️ 阈值**照抄进读数**（`verdict.thresholds`）：不照抄的话，操作员看到「过线 3 条」
 *   却不知道按哪套阈值判的；换阈值之后旧读数也会变得无法解释。
 */
function judgeBatch(digOut, nAccepted) {
    const batch = (digOut?.data?.batch) || [];
    const rows = Array.isArray(batch) ? batch : [];
    if (!rows.length) {
        // 空批次不报「0 条可提交」—— 那是把事故读成结论。如实说没东西可判。
        return {
            at: new Date().toISOString(),
            submittable: 0, promising: 0, reject: 0, action_ids: [],
            headline: `投测收尾但**没拿到任何回测结果**（受理 ${nAccepted} 条）⇒ 无法判定`,
            thresholds: {},
        };
    }
    const logs = [];
    const g = gateExec({ batch: rows }, {}, { log: (m) => logs.push(m) });
    if (!g.ok) {
        return {
            at: new Date().toISOString(),
            submittable: 0, promising: 0, reject: 0, action_ids: [],
            headline: `判定未完成（质量门报错：${String(g.error || '未给出原因')}）`,
            thresholds: {},
        };
    }
    const d = (g.data || {});
    const submittable = Array.isArray(d.submittable) ? d.submittable : [];
    const promising = Array.isArray(d.promising) ? d.promising : [];
    const reject = Array.isArray(d.reject) ? d.reject : [];
    const actionIds = submittable
        .map((a) => String(a.alpha_id || a.alpha || '').trim())
        .filter(Boolean);
    return {
        at: new Date().toISOString(),
        submittable: submittable.length,
        promising: promising.length,
        reject: reject.length,
        action_ids: actionIds,
        // ⑤ 提醒：这一句就是操作员看到的东西。三种处境各给下一步动作，不让他猜。
        headline: actionIds.length > 0
            ? `${actionIds.length} 条已过质量门，待你决定是否提交（另有 ${promising.length} 条潜力 / ${reject.length} 条被拒）`
            : promising.length > 0
                ? `无过线、${promising.length} 条潜力（可跑修复变体），${reject.length} 条被拒`
                : `${reject.length} 条全部被拒（这一发没产出，可换区域/字段族再试）`,
        thresholds: { sharpe: 1.58, fitness: 1.0, self_corr: 0.4, prod_corr: 0.7, turnover_min: 0.01, turnover_max: 0.70 },
    };
}
/** 对外读数：**永远不把 result 整个吐出来**（它可能有几百 KB 的批次结果，
 *  轮询端点每 10 秒调一次，吐全量等于自己制造带宽问题）。running 时更是 null。 */
/** ⑤ 提醒：所有**已判定过**的 job 里，一共有多少条在等人决定（去重、按出现序）。
 *  为什么跨 job 汇总而不只看最新一个：一次运行可能发好几发，操作员关心的是
 *  「我现在一共要决定多少条」，不是「最后一发有几条」。 */
function actionRequiredIds() {
    const seen = new Set();
    const out = [];
    for (const j of digJobList) {
        for (const id of j.verdict?.action_ids || []) {
            if (seen.has(id))
                continue;
            seen.add(id);
            out.push(id);
        }
    }
    return out;
}
function actionRequiredCount() {
    return actionRequiredIds().length;
}
function digJobsView() {
    return digJobList.map((j) => ({
        id: j.id, started_at: j.started_at, finished_at: j.finished_at,
        state: j.state, n_exprs: j.n_exprs, note: j.note, error: j.error,
        // verdict 也要带上：轮询方（面板/脚本）要在**列表**里直接看到「这一发判出几条可提交」，
        // 否则它得逐个 job_id 再查一遍 —— 而轮询是每 10 秒一次的事。
        verdict: j.verdict,
    }));
}
/** 区域 → 默认数据集（数据集必须与区域同框，不能再静默落一个与区域无关的占位）。
 * 项目自身配置：KR/KOR 用 `korea`、EUR 用 `euro_equity_imbalance`（见 data/workflows/wq.json
 * 的 wq/scope、wq/strategy 节点 widgetValues）。其余区域用区名派生，至少保证「跟区域走」，
 * 不退化成恒 'korea'。客户端显式带 dataset_id 时永远优先（见 diggingExec 的透传）。 */
const REGION_DEFAULT_DATASET = {
    KR: 'korea', KOR: 'korea', EUR: 'euro_equity_imbalance',
};
function defaultDatasetForRegion(region) {
    const r = String(region || '').toUpperCase();
    if (REGION_DEFAULT_DATASET[r])
        return REGION_DEFAULT_DATASET[r];
    return r ? r.toLowerCase() : 'korea';
}
/**
 * 离线数据源目录（catalog 模式）：直读 .aziya/wq-brain/catalog/catalog_index.json，
 * 零配额、不打平台、不起子进程。
 * 分工（避免「一域双定义」）：**索引文件是单点真相**，本函数只做取数（region/delay/universe
 * 全等匹配 + in_account），阈值层（alphaCount/coverage「有则过滤、无则让路」、分类优先、
 * 失败族剔除）在 wq/data-source 节点侧 —— 两处不各写一套剪枝判据。
 */
function runWqCatalog(json) {
    const raw = (json || {});
    const q = (raw.catalog_query && typeof raw.catalog_query === 'object' && !Array.isArray(raw.catalog_query))
        ? raw.catalog_query
        : {};
    let text;
    try {
        text = fs.readFileSync(WQ_BRAIN_CATALOG_INDEX_FILE, 'utf-8');
    }
    catch (e) {
        const why = e instanceof Error ? e.message : String(e);
        return { ok: false, error: `离线目录不可读（${why}）——先跑 wq_catalog.py load 生成 catalog_index.json` };
    }
    let idx;
    try {
        idx = JSON.parse(text);
    }
    catch (e) {
        const why = e instanceof Error ? e.message : String(e);
        return { ok: false, error: `离线目录索引不是合法 JSON（${why}）：${WQ_BRAIN_CATALOG_INDEX_FILE}` };
    }
    const all = Array.isArray(idx.rows) ? idx.rows : [];
    const wantRegion = String(q.region || '').toUpperCase();
    const wantUniverse = String(q.universe || '').toUpperCase();
    const wantDelay = (q.delay === undefined || q.delay === null || q.delay === '') ? null : Number(q.delay);
    // Agent 机器口（2026-10-11 用户裁定：搜索不只给前端人用，后端 Agent 取数要同一条路）：
    //   q.search = dataset id / name 子串（大小写不敏感，与前端搜索框同一语义）；
    //   q.scanned_only = true → 只回有实扫字段数的行（ds_stats 命中且 fields>=0）；
    //   q.min_scanned_fields = N → 实扫字段数 ≥ N（未实扫一律出局——Agent 挖掘选集的主筛子）。
    const wantSearch = String(q.search || '').trim().toLowerCase();
    const scannedOnly = q.scanned_only === true;
    const hasMinScanned = q.min_scanned_fields !== undefined && q.min_scanned_fields !== null && Number.isFinite(Number(q.min_scanned_fields));
    const minScanned = hasMinScanned ? Number(q.min_scanned_fields) : 0;
    // 统计-数据源配置实扫面（2026-10-11）：ds_stats.json 是 wq_blind_sweep.py --stats 的
    // 按区实扫落盘（REGION_UNIVERSE 口径），fieldCount（全集口径）不可信的矫正源——
    // 命中集合并 scanned_fields/scanned_delays/scanned_at 三列，未实扫的行留 null（如实显示）。
    let scanMap = {};
    try {
        const dsRaw = JSON.parse(fs.readFileSync(WQ_BRAIN_DS_STATS_FILE, 'utf-8'));
        for (const [reg, dss] of Object.entries(dsRaw || {})) {
            for (const [dsId, e] of Object.entries(dss || {}))
                scanMap[`${String(reg).toUpperCase()}|${dsId}`] = e;
        }
    }
    catch { /* 无统计/坏件 = 未实扫状态，不算错 */ }
    let acctUnknown = 0;
    let scanHits = 0;
    const rows = all.flatMap((r) => {
        if (wantRegion && String(r.region || '').toUpperCase() !== wantRegion)
            return [];
        if (wantUniverse && String(r.universe || '').toUpperCase() !== wantUniverse)
            return [];
        if (wantDelay !== null && Number(r.delay) !== wantDelay)
            return [];
        // 只剔「已知不在账号」的行（in_account === false）。null = 本区没有账号口径
        //（离线知识面只带 USA 的账号矩阵），当 false 判死会让 EUR/CHN/... 整区静默清空。
        if (q.in_account_only === true && r.in_account === false)
            return [];
        const st = scanMap[`${String(r.region || '').toUpperCase()}|${String(r.dataset || '')}`];
        const sf = st && typeof st.fields === 'number' ? st.fields : null;
        if (scannedOnly && (sf === null || sf < 0))
            return [];
        if (hasMinScanned && (sf === null || sf < minScanned))
            return [];
        if (wantSearch && !(String(r.dataset || '').toLowerCase().includes(wantSearch)
            || String(r.name || '').toLowerCase().includes(wantSearch)))
            return [];
        if (r.in_account === null || r.in_account === undefined)
            acctUnknown++;
        if (sf !== null && sf >= 0)
            scanHits++;
        return [{ ...r, scanned_fields: sf, scanned_delays: st?.delays ?? null, scanned_at: st?.scanned_at ?? '' }];
    });
    return {
        ok: true,
        data: {
            batch: [],
            engine: 'brain', // 目录来自平台（本地快照），不是 mock 推导
            mode: 'catalog',
            rows,
            index_at: String(idx.generated_at || ''),
            source_count: Number(idx.row_count) || all.length,
            catalog_ok: true,
            note: `离线目录（快照 ${idx.generated_at || '时刻未知'}，全表 ${all.length} 行；本区命中 ${rows.length} 行`
                + (scanHits > 0 ? `，实扫字段 ${scanHits} 行` : '，无实扫数据（跑 wq_blind_sweep.py --stats 或点数据源节点「扫描字段」）')
                + (wantSearch ? `，search="${wantSearch}"` : '')
                + (q.in_account_only === true && acctUnknown > 0 ? `，其中 ${acctUnknown} 行账号可见性未知未剔除` : '')
                + '）',
        },
    };
}
/** 挖掘会话引擎核心（导出供单测：确定性 + 空输入显式失败两条判据） */
export function runWqDigging(json) {
    const body = json || {};
    const exprs = Array.isArray(body.exprs) ? body.exprs : [];
    const region = String(body.region || 'KR');
    const universe = String(body.universe || 'TOP300');
    const sharpeTh = Number(body.sharpe_th) || 1.25;
    const fitnessTh = Number(body.fitness_th) || 1.0;
    const maxRun = Number(body.max_run) || 10;
    if (exprs.length === 0) {
        return { ok: false, error: '无表达式输入：请先经 wq.verify 语法门后再投测' };
    }
    const n = Math.min(maxRun, WQ_MAX_EXPRS, exprs.length);
    const batch = exprs.slice(0, n).map((expr, i) => ({
        alpha_id: `mock-${String(region).toLowerCase()}-${String(i + 1).padStart(3, '0')}`,
        expression: String(expr),
        sharpe: Math.round((sharpeTh + 0.35 - (i % 5) * 0.13) * 100) / 100,
        fitness: Math.round((fitnessTh + 0.25 - (i % 4) * 0.09) * 100) / 100,
        // 证据三位一律 -1：mock 没有向平台取过任何东西，写 0.18/0.24/1 就是**拿编造数值冒充实测证据**。
        // 原先这里写着 `yearly_ok: 1` 并注释「mock 视为年度数据期完整」，而那本身就被注明需要
        // vault_yearly.py 出证 —— gate 的红线 8/9 只认数值证据，于是确定性假数据能一路判成
        // SUBMITTABLE（实测形状：self 0.18 < 0.4、prod 0.24 < 0.7、yearly 1 ⇒ 直接放行）。
        // sharpe/fitness 留着：那是本域声明过的「确定性可回归推导」，不是对外宣称的核验结论。
        self_corr: -1,
        prod_corr: -1,
        // 六维画像（S5 gate 依赖）：确定性推导，均衡在 [0.01, 0.70] 与长/短接近区间内
        returns: Math.round((4.2 + (i % 5) * 0.7) * 100) / 100,
        turnover: Math.round((0.18 + (i % 4) * 0.05) * 100) / 100,
        longCount: 600 + (i % 3) * 40,
        shortCount: 580 + (i % 3) * 30,
        yearly_ok: -1, // 未向平台取过年度数据期证据 ⇒ 只能标未验证；原写 1 是替 BRAIN 宣称数据期完整
        region,
        universe,
        dataset_id: String(body.dataset_id || defaultDatasetForRegion(region)),
        status: 'UNSUBMITTED',
        engine: 'mock',
    }));
    return {
        ok: true,
        data: {
            batch,
            engine: 'mock',
            note: 'BRAIN 会话未配置，结果由 mock 引擎确定性生成（R2 拍板后替换）；证据三位未验证（-1），不得据此判可提交',
        },
    };
}
// 三阶段挖掘（对齐 exec_digging SKILL v1.2.0）
//   1step = 基础算子(30) + recommended_fields，max_run=100，sharpe_th=1.25(D1)
//   2step = 叠加 group_ops(5) + groups，max_run=50，sharpe_th=0.75
//   3step = 叠加 open_events(35) + exit_events(3)，max_run=25
// 并发模型：n_jobs(1..8) × multi_sim_slot_size(2..10)，默认 1×10=10
const STAGE_PRESETS = {
    '1step': { label: '基础一阶', default_max_run: 100, default_sharpe_th: 1.25, default_fitness_th: 0.8 },
    '2step': { label: '分组二阶', default_max_run: 50, default_sharpe_th: 0.75, default_fitness_th: 0.8 },
    '3step': { label: '择时三阶', default_max_run: 25, default_sharpe_th: 1.25, default_fitness_th: 0.8 },
};
/** 经济窗口白名单（防脆弱窗口过拟合红旗 1） */
const WINDOW_WHITELIST = new Set([5, 22, 66, 120, 252, 504]);
/** 三阶段挖掘：确定性 mock 引擎（按 stage+fields 序号推导，同输入同输出） */
export function runWqStageDigging(json) {
    const body = json || {};
    const stage = String(body.stage || '1step');
    const preset = STAGE_PRESETS[stage];
    if (!preset)
        return { ok: false, error: `未知 stage: ${stage}（可选: 1step/2step/3step）` };
    const region = String(body.region || 'KR');
    const universe = String(body.universe || 'TOP300');
    const datasetId = String(body.dataset_id || defaultDatasetForRegion(region));
    const fields = Array.isArray(body.fields) ? body.fields.map(String).filter(Boolean) : ['close', 'volume', 'returns', 'high'];
    const groups = Array.isArray(body.groups) ? body.groups.map(String).filter(Boolean) : ['industry'];
    const maxRun = Number(body.max_run) || preset.default_max_run;
    const sharpeTh = Number(body.sharpe_th) || preset.default_sharpe_th;
    const fitnessTh = Number(body.fitness_th) || preset.default_fitness_th;
    const nJobs = panelNJobs();
    const slotSize = Math.min(10, Math.max(2, Number(body.multi_sim_slot_size) || 10));
    const concurrency = nJobs * slotSize;
    const candidates = [];
    if (stage === '1step') {
        for (const f of fields.slice(0, 6))
            for (const w of [5, 22, 66])
                candidates.push({ expr: `rank(ts_delta(${f}, ${w}))`, family: 'exploitation' });
    }
    else if (stage === '2step') {
        for (const f of fields.slice(0, 4))
            for (const g of groups.slice(0, 2))
                candidates.push({ expr: `group_rank(ts_mean(${f}, 22), ${g})`, family: 'grouping' });
    }
    else {
        for (const ev of ['gap_up', 'volume_spike', 'earnings', 'momentum_break', 'rsi_oversold', 'macd_cross', 'bollinger_break', 'vix_spike'])
            candidates.push({ expr: `ts_rank(returns, 22) * event_${ev}`, family: 'timing' });
    }
    const n = Math.min(maxRun, candidates.length, 80);
    const batch = candidates.slice(0, n).map((c, i) => ({
        alpha_id: `mock-${stage}-${region.toLowerCase()}-${String(i + 1).padStart(3, '0')}`,
        expression: c.expr, family: c.family, stage,
        sharpe: Math.round((sharpeTh + 0.3 - (i % 5) * 0.11) * 100) / 100,
        fitness: Math.round((fitnessTh + 0.2 - (i % 4) * 0.08) * 100) / 100,
        self_corr: -1,
        prod_corr: -1,
        turnover: Math.round((0.15 + (i % 4) * 0.06) * 100) / 100,
        longCount: 500 + (i % 3) * 50, shortCount: 480 + (i % 3) * 40,
        // 同 runWqDigging：三阶段 mock 也没向平台取过证据，一律标未验证（原先写 1 = 替 BRAIN 背书）
        yearly_ok: -1, region, universe, dataset_id: datasetId,
        status: 'UNSUBMITTED', engine: 'mock-stage',
    }));
    const passed = batch.filter((a) => a.sharpe >= sharpeTh && a.fitness >= fitnessTh);
    return {
        ok: true,
        data: {
            stage, label: preset.label,
            concurrency: { n_jobs: nJobs, slot_size: slotSize, total: concurrency },
            params: { region, universe, dataset_id: datasetId, delay: Number(body.delay) || 1, neutralization: String(body.neutralization || 'SUBINDUSTRY') },
            thresholds: { sharpe_th: sharpeTh, fitness_th: fitnessTh },
            total_candidates: candidates.length, tested: batch.length, passed: passed.length,
            batch, engine: 'mock-stage',
            note: `三阶段 ${preset.label}（${nJobs}×${slotSize}=${concurrency} 并发槽）；D1 门 sharpe≥${sharpeTh} 收集候选，提交前再用严门 1.58 判`,
        },
    };
}
/** 过拟合红旗 5 项检查（对齐 exec_digging §1 S5 附加检查） */
function runWqOverfitCheck(json) {
    const body = json || {};
    const expr = String(body.expr || '');
    if (!expr)
        return { ok: false, error: '缺少 expr' };
    const flags = [];
    const nonWhitelist = [...expr.matchAll(/(\d+)/g)].map((m) => Number(m[1])).filter((n) => n >= 3 && n <= 1000 && !WINDOW_WHITELIST.has(n));
    flags.push({ id: 'fragile_window', name: '脆弱窗口', hit: nonWhitelist.length > 0, detail: nonWhitelist.length ? `窗口 ${nonWhitelist.join(',')} 不在白名单 [5,22,66,120,252,504]` : '窗口均在白名单' });
    const rankDepth = (expr.match(/rank\s*\(/g) || []).length;
    flags.push({ id: 'nested_rank', name: '嵌套 rank≥3', hit: rankDepth >= 3, detail: `rank( 出现 ${rankDepth} 次${rankDepth >= 3 ? '（≥3 过拟合风险）' : ''}` });
    const uniNum = Number(String(body.universe || 'TOP300').replace(/\D/g, '')) || 0;
    flags.push({ id: 'narrow_universe', name: '窄 universe', hit: uniNum > 0 && uniNum <= 200, detail: `${body.universe || 'TOP300'}${uniNum <= 200 ? '（≤200 股池过窄）' : ''}` });
    const subSharpe = body.sub_universe_sharpe;
    flags.push({ id: 'region_instability', name: '区域不稳', hit: subSharpe === undefined || subSharpe === null, detail: subSharpe === undefined || subSharpe === null ? '缺 sub_universe_sharpe 证据' : `sub_universe_sharpe=${subSharpe}` });
    let maxDepth = 0, cur = 0;
    for (const ch of expr) {
        if (ch === '(') {
            cur++;
            maxDepth = Math.max(maxDepth, cur);
        }
        else if (ch === ')')
            cur--;
    }
    flags.push({ id: 'transform_stacking', name: '变换堆叠', hit: maxDepth > 4, detail: `括号嵌套深度 ${maxDepth}${maxDepth > 4 ? '（>4 过拟合风险）' : ''}` });
    const hitFlags = flags.filter((f) => f.hit);
    return { ok: true, data: { expr, flags, red_flag_count: hitFlags.length, verdict: hitFlags.length === 0 ? 'PASS' : 'REVIEW', detail: hitFlags.length ? `${hitFlags.length} 项红旗命中：${hitFlags.map((f) => f.name).join('、')}` : '无过拟合红旗' } };
}
/** Step 0 路径裁定：库内有过线族 → PATH_A 种子反推；否则 PATH_B 从零 */
function runWqPathDecide(json) {
    const body = json || {};
    const datasetId = String(body.dataset_id || 'korea');
    const region = String(body.region || 'KR');
    const familyPass = (body.family_pass && typeof body.family_pass === 'object') ? body.family_pass : {};
    const existing = Number(familyPass[`${datasetId}:${region}`] || 0);
    if (existing > 0) {
        return { ok: true, data: { path: 'A', reason: `库内已有过线族 ${datasetId}:${region}=${existing} → 种子反推`, recommendation: 'wqb-seed-reverse-mining：同字段跨区移植，recommended_fields 填种子字段', empirical: '盲挖 R5-R7 22 变体 0 过线 vs 种子移植 R8 8 变体 4 过线' } };
    }
    return { ok: true, data: { path: 'B', reason: `库内无过线族 ${datasetId}:${region} → 从零探索`, recommendation: 'S2 字段扫描：选 5~8 个 coverage 高、经济方向明确的字段', avoid: '禁止编造字段；优先 direction/surprise 对立对' } };
}
/**
 * brain_client.py 的出参 → 本域 batch 契约（纯函数，可回归）。
 *
 * 客户端会为**过线候选**去平台取三项证据（correlations/self|prod 的 max、
 * recordsets/yearly-stats 的 margin），这里据实回填；它没给（低 sharpe 不取证、
 * 或平台返回 200 空 body ⇒ 客户端给 null）时一律 -1 = 未验证。
 * 这里绝不能写 yearly_ok: 1：gate 的红线 8 只认 `yearly_ok===1` 放行 SUBMITTABLE，
 * 标 1 等于替 BRAIN 宣称「年度数据期完整」，把「拿不到证据」洗成「已通过核验」。
 * 同理 null 不能当 0 —— `Number(null)===0`，而「相关性 0」是最好_possible 的值。
 * margin 客户端已带回，但本域契约没有落点 ⇒ 不映射（挂账见 CLAUDE.md §2.11）。
 */
export function normalizeBrainBatch(out, fallback) {
    if (!out.ok || !Array.isArray(out.results))
        return null;
    const all = out.results;
    const raw = all.filter((r) => r.ok === true && r.sharpe !== undefined);
    // 证据位：只认有限数值（客户端给的 null/缺失/字符串都算未验证）
    const ev = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : -1);
    const batch = raw.map((r) => ({
        alpha_id: String(r.alpha_id || `brain-${Math.random().toString(36).slice(2, 8)}`),
        expression: String(r.expr ?? ''),
        sharpe: Number(r.sharpe ?? 0),
        fitness: Number(r.fitness ?? 0),
        self_corr: ev(r.self_corr),
        prod_corr: ev(r.prod_corr),
        returns: Number(r.returns ?? 0),
        turnover: Number(r.turnover ?? 0),
        longCount: Number(r.longCount ?? 0),
        shortCount: Number(r.shortCount ?? 0),
        yearly_ok: ev(r.yearly_ok),
        checks_count: typeof r.checks_count === 'number' ? r.checks_count : 0,
        check_failed: Array.isArray(r.check_failed) ? r.check_failed.map(String) : [],
        check_warning: Array.isArray(r.check_warning) ? r.check_warning.map(String) : [],
        // 平台检查表还没生成（新仿真后 1~2 分钟）：客户端已经等过一轮，仍未出。
        // 这个位必须带上来，否则 gate 只能看见 checks_count=0，分不清「没等到」与「没去取」。
        checks_pending: r.checks_pending === true,
        checks_waited_s: typeof r.checks_waited_s === 'number' ? r.checks_waited_s : 0,
        // 哪些证据位是**被限流**才没取到的（客户端逐条标）。与「平台真没有」必须分开：
        // 前者的下一步是慢一点重取，后者的下一步是换候选 —— 两者在 -1 这一个值上原本同形。
        ...(Array.isArray(r.evidence_limited) ? { evidence_limited: r.evidence_limited.map(String) } : {}),
        // 哪些证据位是**取证预算用完而根本没问**（客户端逐条标）。这与「被限流」再差一层：
        // 限流至少问过，这条是连问都没问。三种情形在 -1 这一个值上原本同形，
        // 而下一步动作各不相同（重取 / 换候选 / 抬预算），所以必须各自有位。
        ...(Array.isArray(r.evidence_skipped) ? { evidence_skipped: r.evidence_skipped.map(String) } : {}),
        // 两年 Sharpe / 子域存活 / 边际：客户端从同一张 /check 表与 IS 里按名字取的数值。
        // 此前 margin 带回来了却没有落点（注释写着「本域契约没有落点」），于是 gate 面板上
        // 那两条「两年 Sharpe 下限 / 边际下限(bp)」旋钮全仓零消费者 —— 标了却不生效的旋钮
        // 就是界面假话；LOW_2Y_SHARPE 又恰好是实测把 levPMQOe 挡在门外的真原因。
        two_year_sharpe: ev(r.two_year_sharpe),
        // 时间稳定性的**来源字段**必须点名：语料第 20 条实证 `LOW_2Y_SHARPE` 是旧字段、
        // `IS_LADDER_SHARPE`（value/limit/year 三值）才是现在会数的。第十八轮实测的形状是
        // 检查表里只有 IS_LADDER 行 ⇒ 只按 2Y 取数会得到 -1（＝未验证），而平台写着 0.89
        // （＝验证过且不过）。这两个读数下一步动作相反，不许混。
        ...(typeof r.two_year_source === 'string' ? { two_year_source: r.two_year_source } : {}),
        ladder_limit: ev(r.ladder_limit),
        ladder_year: ev(r.ladder_year),
        sub_universe_sharpe: ev(r.sub_universe_sharpe),
        // 边际的**唯一合法来源是平台 LOW_MARGIN 检查项的 value（bp 口径）**。
        // 不取 IS 里那个 margin：实测形状是 0.000062 这种比率，而旋钮 `margin_min_bp` 说的是
        // bp ⇒ 直接比会把每条候选判死（本轮实测 8/8 LOW_MARGIN，含 sharpe=1.51 的 A1NX6YWW）。
        // 单位换算就是造第二真相，所以不做；拿不到就 -1 = 未验证。
        margin_bp: ev(r.margin_bp),
        // 数据集归属：语料红线 14 说「只用一个数据集」的表达式免 IS Ladder，而此前库里
        // 60 条 alpha 一条都不带 dataset_id（0/60）⇒ 整条链说不出「这条是不是 ATOM」，
        // 也就没法朝 ATOM 去构造。客户端查平台目录带回，这里原样透传；查不到就整个不留
        // （缺这一位是「未知」，把它填成 true 等于替平台开一条免检路）。
        ...(r.field_datasets && typeof r.field_datasets === 'object' && !Array.isArray(r.field_datasets)
            ? { field_datasets: r.field_datasets } : {}),
        ...(Array.isArray(r.dataset_ids) ? { dataset_ids: r.dataset_ids.map(String) } : {}),
        ...(typeof r.is_atom === 'boolean' ? { is_atom: r.is_atom } : {}),
        // 按条覆盖生效时把实际设置带回来（客户端只在真覆盖时写这个位）。不带上来，
        // 一条 SECTOR 中和过的候选与一条 SUBINDUSTRY 基线在库里长得一模一样，
        // 配方归因就只剩表达式。
        ...(r.settings_used && typeof r.settings_used === 'object'
            ? { settings_used: r.settings_used } : {}),
        region: String(out.region ?? fallback.region),
        universe: String(out.universe ?? fallback.universe),
        dataset_id: 'brain',
        status: 'UNSUBMITTED',
        engine: 'brain',
    }));
    return { batch, total: all.length, failed: all.length - raw.length };
}
/**
 * 客户端输出分三类，分错一类的代价不对称：
 *  · batch      —— 有可用候选，正常返回；
 *  · failed     —— 平台**真跑了**这一批但每条都失败（child ERROR / 无 children / 无 IS）：
 *                  必须把平台原话带出去。把它归进下一类 ⇒ 调用方兜一份确定性 mock，
 *                  界面上看到的是「挖了 N 条没过线」的假候选，真失败原因整袋丢掉
 *                  （实测 2026-09-28 08:41 那一轮就是这个形状：真 BRAIN 回 4 条、映射层一条没收）；
 *  · unavailable—— 客户端没跑成（文件不在 / 子进程炸 / 输出不合契约）：才允许回退 mock，
 *                  且必须带着原因回退。
 */
export function classifyBrainOutput(out, norm) {
    if (norm && norm.batch.length > 0)
        return { kind: 'batch' };
    const rows = (Array.isArray(out.results) ? out.results : []);
    const failedRows = rows.filter((r) => r.ok !== true);
    if (out.ok === true && rows.length > 0 && failedRows.length === rows.length) {
        const why = failedRows.slice(0, 3).map((r) => `${String(r.expr ?? '?').slice(0, 48)} → ${String(r.error ?? '未知失败')}`);
        return {
            kind: 'failed',
            error: `BRAIN 真实回测 ${rows.length} 条全部失败（engine=brain，非通道不可用）：${why.join(' ｜ ')}`
                + (rows.length > 3 ? ` ｜（另有 ${rows.length - 3} 条同类）` : ''),
        };
    }
    return {
        kind: 'unavailable',
        reason: `客户端输出里没有可用批次（out.ok=${String(out.ok)}，results=${rows.length}${out.error ? `，error=${out.error}` : ''}）`,
    };
}
/**
 * 调节点包私有 brain_client.py 做真实回测。返回 null = 不可用（客户端不在 / 无凭据 /
 * 子进程失败 / 输出不合契约），调用方如实回退确定性 mock 并在 note 写明原因 ——
 * 「不可用」绝不伪装成「跑通了」，这是本域诚实 mock 语义的底线。
 */
/**
 * 修复变体的按条设置覆盖（`wq/repair` 的 `settings_hint` → `wq/digging` 的 `expr_settings`）。
 * 只收「本批真有的表达式 → 键值都是标量」这一种形状，其余丢掉：让一半生效、另一半静默丢，
 * 比整块不接更坏（调用方会以为所有人都拿到了覆盖）。
 */
export function sanitizeSettingsOverrides(raw, exprs) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        return {};
    const keep = new Set(exprs);
    const out = {};
    for (const [expr, val] of Object.entries(raw)) {
        const e = String(expr).trim();
        if (!keep.has(e))
            continue;
        if (!val || typeof val !== 'object' || Array.isArray(val))
            continue;
        const flat = {};
        for (const [k, v] of Object.entries(val)) {
            // 空串不当「设置」发出去：客户端那侧会把 "" 视为不覆盖，两侧口径必须一致，
            // 否则这一格看起来在请求里、实际什么都没改（§0 硬规则 2 的另一种形状）。
            if ((typeof v === 'string' && v.trim() !== '') || (typeof v === 'number' && Number.isFinite(v)))
                flat[k] = v;
        }
        if (Object.keys(flat).length > 0)
            out[e] = flat;
    }
    return out;
}
/** 当前 UTC 季标签（与 brain_client.py quarter_label 同口径：每 3 个月一季、UTC 边界）。
 *  用作平台漏带 quarter 时的回落，保证跨季清零判据不因一次缺字段而失效。 */
function currentUtcQuarterLabel(now = new Date()) {
    const y = now.getUTCFullYear();
    const q = Math.floor(now.getUTCMonth() / 3) + 1;
    return `${y}-Q${q}`;
}
/** 客户端没给就不造（旧 python 输出/旧缓存没有这个键）；给得不对也整块丢弃 ——
 *  半真半假的季度读数比没有更坏。 */
export function sanitizePyramidQuarter(raw) {
    if (!raw || typeof raw !== 'object')
        return undefined;
    const q = raw;
    const label = typeof q.label === 'string' ? q.label : '';
    const start = typeof q.start === 'string' ? q.start : '';
    if (!label || !start)
        return undefined;
    const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
    return { label, start, scanned: num(q.scanned), in_scope: num(q.in_scope), dropped: num(q.dropped) };
}
/** 格子键（region×category×delay 唯一标识） */
function cellKey(c) {
    // 与 wq-sync.mergePyramidCells 同口径：大写区|大写类|裸 delay（见那里的注释）
    return `${String(c?.region ?? '').toUpperCase()}|${String(c?.category ?? '').toUpperCase()}|${String(c?.delay ?? '').replace(/^d/i, '')}`;
}
/**
 * 逐格变更元数据归一（2026-12-02）。
 *
 * 盘上有两代形状：早期手工生成的快照是 `{updated_at, device}`、键是 `REGION|CAT|D1`
 * （delay 带 D 前缀）；wq-sync.mergePyramidCells 写的是 `{last_updated, device_id}`、
 * 键是 `REGION|CAT|1`。同一件事两种字段名 —— 只认一种的话，另一代格子的「点亮时间」
 * 会全部读成空，界面看起来像「从来没有点亮过」。
 * 这里统一成 merge 的那一代，并把键归一为 `大写区|大写类|裸 delay`。
 */
function normalizeCellMeta(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        return out;
    for (const [k, v] of Object.entries(raw)) {
        if (!v || typeof v !== 'object')
            continue;
        const o = v;
        const at = String(o.last_updated || o.updated_at || '');
        if (!at)
            continue;
        const dev = String(o.device_id || o.device || '');
        const parts = String(k).split('|');
        if (parts.length < 3)
            continue;
        const delay = String(parts[2]).replace(/^d/i, '');
        out[`${parts[0].toUpperCase()}|${parts[1].toUpperCase()}|${delay}`] = { last_updated: at, device_id: dev };
    }
    return out;
}
function pyramidCacheRead() {
    try {
        const raw = JSON.parse(fs.readFileSync(WQ_BRAIN_PYRAMID_FILE, 'utf-8'));
        if (!Array.isArray(raw.cells))
            return null;
        return {
            cells: raw.cells,
            categories: Array.isArray(raw.categories) ? raw.categories : [],
            fetched_at: String(raw.fetched_at || ''),
            source_count: Number(raw.source_count) || 0,
            market_grid: Array.isArray(raw.market_grid) ? raw.market_grid : [],
            quarter: sanitizePyramidQuarter(raw.quarter),
            cell_meta: normalizeCellMeta(raw.cell_meta),
        };
    }
    catch {
        return null;
    }
}
/**
 * 跨季归档（2026-10-03）：平台 Pyramid 每季重置，跨季时旧快照整份**作废**，
 * 但作废 ≠ 删除 —— 先原样落到 data/wq-brain/archive/pyramid_matrix-<季标签>.json，
 * 出问题可回看核对（用户 2026-10-03 要求「每 3 个月清理旧数据，不要让旧数据影响现在」）。
 * 归档失败不阻塞本轮写入：主路是「本季快照写对」，归档只是留证。
 */
function archivePyramidSnapshot(prev, label) {
    try {
        const dir = pathMod.join(pathMod.dirname(WQ_BRAIN_PYRAMID_FILE), 'archive');
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(pathMod.join(dir, `pyramid_matrix-${label}.json`), JSON.stringify(prev, null, 2), 'utf-8');
    }
    catch { /* 归档失败不影响本轮写入 */ }
}
/**
 * 写缓存 = **合并后**再落盘（2026-10-02 跨机同步）。
 *
 * 关键：这里不是「把本轮读到的 cells 整份写下去」，而是先与盘上旧快照做 per-cell max 合并。
 * 理由见 PyramidCellMeta 的注释 —— 整份覆盖会让旧读数盖掉新读数（alphaCount 单调不减，
 * 盖旧的只可能让界面显示更暗，正是用户报的「点亮证据没更新到最新」）。
 */
function pyramidCacheWrite(cells, categories, fetched_at, source_count, market_grid, quarter, cell_cap) {
    try {
        fs.mkdirSync(pathMod.dirname(WQ_BRAIN_PYRAMID_FILE), { recursive: true });
        const prev = pyramidCacheRead();
        // ── 季度边界（2026-10-03，用户报「旧数据叠加到新数据上」的根因）──────────────
        // 平台 Pyramid 按季结算、每 3 个月重置（T-141），而本文件的 alphaCount 是**单调累积**的
        // （per-cell max + 「旧有新没有的格保留」）—— 不认季界，上季点亮的格会永远留在快照里，
        // 界面读到的就是「旧季 + 新季」两季相加，正是用户看到的现象。
        // 口径：两边都有季度标签且不同 = 真跨季 ⇒ 旧 cells/meta 整份作废（先归档可回看）。
        // 缺标签一律**不**触发清空 —— 没有依据时不擅自把用户数据清零（fail-soft）。
        const prevQ = prev?.quarter?.label || '';
        // nextQ 缺省回落**当前 UTC 季**：平台某次刷新漏带 quarter 字段时（sanitizePyramidQuarter
        // 会因缺 label/start 返回 undefined ⇒ quarter 为空），若直接用空串则 rolled 恒 false，
        // 旧季 cells 会静默并进新季 —— 正是用户报的「1 号点了刷新点塔没重置」。时间口径是
        // 平台季度结算的同一份真相（每季 3 个月、UTC），拿它兜底不引入第二份判据。
        const nextQ = quarter?.label || currentUtcQuarterLabel();
        const rolled = Boolean(prevQ && nextQ && prevQ !== nextQ);
        if (rolled && prev)
            archivePyramidSnapshot(prev, prevQ);
        // 老快照里本轮没回来的格要保留 —— 平台某次返回不全不该把已知进度清零
        // （该保留仅在同一季度内成立；跨季已在上面作废旧格）
        const { cells: merged, meta } = mergePyramidCells(rolled ? [] : (prev?.cells ?? []), cells, rolled ? {} : (prev?.cell_meta ?? {}), fetched_at, deviceId());
        fs.writeFileSync(WQ_BRAIN_PYRAMID_FILE, JSON.stringify({
            cells: merged, categories, fetched_at, source_count, market_grid,
            cell_meta: meta,
            ...(cell_cap ? { cell_cap } : {}),
            ...(quarter ? { quarter } : {}),
        }, null, 2), 'utf-8');
    }
    catch { /* 缓存写失败不影响本轮返回 */ }
}
/**
 * Node 原生通道 → 与 python 那条**同一份返回契约**（2026-10-05 P1-1）。
 *
 * 为什么不让调用方直接吃 brain-node 的原始返回：下游（normalizeBrainBatch / 配额写回 /
 * 前端板块）认的是 python 客户端 `--output` 的形状，两条实现必须收敛到那一个形状 ——
 * 两份形状就意味着两套消费方，迟早分叉。
 *
 * 返回 null = 这条路自己没走通（凭据/网络/平台报错），调用方据此再试 python；
 * **不吞错**：失败原因经 noteBrainFailure 记进台账，落到底时账上写明两条各自为什么不行。
 */
async function runWqBrainViaNode(opts) {
    const region = String(opts.region || 'KR');
    const universe = String(opts.universe || 'TOP300');
    const exprs = (Array.isArray(opts.expressions) ? opts.expressions : []).map(String).filter(Boolean);
    // discover 模式自己从 opts 判（不依赖调用方的局部变量：那是 runWqBrainDigging 里的
    // isDiscover，本包装函数在它之前，拿不到）
    const isDiscoverNode = opts.discover_dataset !== undefined && opts.discover_dataset !== null;
    let raw;
    try {
        const { runBrainBatch, discoverBrainFields, findBrainCredentials } = await import("./brain-node.js");
        const creds = findBrainCredentials();
        if (!creds.email || !creds.password) {
            noteBrainFailure('Node 原生通道：没有凭据（.aziya/wq-brain/credentials.json 或 WQ_USERNAME/WQ_PASSWORD）');
            return null;
        }
        // 字段目录模式：只读目录、一条仿真都不提交（与 python 分支的 isDiscover 同一形状）
        if (isDiscoverNode) {
            raw = await discoverBrainFields({
                dataset_id: String(opts.discover_dataset || ''),
                region, universe,
                delay: Number(opts.delay) || 1,
                limit: Number(opts.discover_limit) || 50,
                offset: Number(opts.discover_offset) || 0,
            }, { creds });
        }
        else {
            raw = await runBrainBatch({
                expressions: exprs,
                region, universe,
                delay: Number(opts.delay) || 1,
                decay: Number(opts.decay) || 5,
                neutralization: String(opts.neutralization || 'SUBINDUSTRY'),
                evidence_min_sharpe: Number(opts.evidence_min_sharpe) || 1.25,
                // 取证预算透传（2026-10-06）：此前这一处也没传 ⇒ 恒 240s 默认。
                // 两处都补才生效：请求侧算（按条数）→ 执行侧收。
                evidence_budget_s: Number(opts.evidence_budget_s) > 0 ? Number(opts.evidence_budget_s) : undefined,
                settings_overrides: (opts.settings_overrides || undefined),
            }, { creds });
        }
    }
    catch (e) {
        noteBrainFailure(`Node 原生通道异常：${e instanceof Error ? e.message : String(e)}`);
        return null;
    }
    if (raw.ok !== true) {
        noteBrainFailure(`Node 原生通道失败：${String(raw.error || '未报出原因')}`);
        return null;
    }
    // ── 字段目录模式的返回形状（与 python 分支 out.mode==='discover' 逐字段同构）──
    if (raw.mode === 'discover') {
        const fields = (Array.isArray(raw.fields) ? raw.fields : []);
        return {
            ok: true,
            data: {
                batch: [], engine: 'brain', mode: 'discover',
                // catalog_ok=false 时调用方必须能说「没查到」，而不是「这个数据集没有字段」
                catalog_ok: raw.catalog_ok !== false, fields,
                note: String(raw.note || `字段发现（${String(opts.discover_dataset || '全部数据集')}）：${fields.length} 条（Node 原生通道）`),
            },
        };
    }
    // 配额写回盘（与 python 分支同一份 quota.json，STATE 的 total_quota_remaining 靠它）
    const quota = raw.quota_remaining;
    if (quota !== undefined && quota !== null) {
        const rem = Number(quota);
        if (!Number.isNaN(rem) && rem >= 0) {
            try {
                const old = JSON.parse(fs.readFileSync(WQ_BRAIN_QUOTA_FILE, 'utf-8'));
                fs.writeFileSync(WQ_BRAIN_QUOTA_FILE, JSON.stringify({
                    limit: old.limit || 5000, remaining: rem,
                    reset_seconds: old.reset_seconds || 0, updated_at: new Date().toISOString(),
                }, null, 2), 'utf-8');
            }
            catch { /* 配额文件写不了不阻塞回测 */ }
        }
    }
    const norm = normalizeBrainBatch(raw, { region, universe });
    if (!norm) {
        noteBrainFailure('Node 原生通道：有响应但归一化层没产出（不该发生）');
        return null;
    }
    const { batch, total, failed } = norm;
    const unver = batch.filter((b) => b.self_corr < 0 || b.prod_corr < 0 || b.yearly_ok < 0).length;
    const evLog = Array.isArray(raw.evidence_log) ? raw.evidence_log.slice(-3).map(String).join('；') : '';
    const evNote = unver === 0 ? '证据齐' : `证据缺 ${unver} 条（未验证＝不判可提交）${evLog ? `：${evLog}` : ''}`;
    return {
        ok: true,
        data: {
            batch,
            engine: 'brain',
            ...(quota !== undefined && quota !== null ? { quota_remaining: quota } : {}),
            note: `真实 BRAIN 回测（Node 原生通道）成功 ${batch.length}/${total} 条（${region}/${universe}），失败 ${failed} 条｜${evNote}`,
        },
    };
}
/**
 * 点亮矩阵「平台不可达」的兜底：回缓存快照并如实标 stale（没有缓存就 matrix_ok:false + 原因）。
 * 绝不 resolve(null) —— null 会被上层兜成 mock 候选，而金字塔快照根本没有 mock 可言。
 * 抽出来的原因：解释器缺失与子进程失败是两条不同的路，但兜底口径必须一模一样。
 */
/** 禁投格直出的判据（2026-12-06）：alphaCount≥cap 即禁投，全量格、不按 region 过滤 ——
 *  region 语义归消费方（执行器/外部 agent 各自再筛）。 */
function pyramidBlockedOf(cells, cap) {
    return (Array.isArray(cells) ? cells : [])
        .filter((c) => Number(c?.alphaCount) >= cap)
        .map((c) => ({ region: c.region, category: c.category, delay: c.delay, alphaCount: Number(c.alphaCount), reason: `alphaCount=${Number(c.alphaCount)}≥${cap} 禁投` }));
}
function pyramidUnreachableFallback(why) {
    const cached = pyramidCacheRead();
    return {
        ok: true,
        data: {
            batch: [], engine: 'brain', mode: 'pyramid',
            matrix_ok: !!cached, stale: !!cached,
            cells: cached?.cells ?? [], categories: cached?.categories ?? [],
            market_grid: cached?.market_grid ?? [],
            fetched_at: cached?.fetched_at ?? '', source_count: cached?.source_count ?? 0,
            cell_cap: 3,
            blocked: pyramidBlockedOf(cached?.cells ?? [], 3),
            ...(cached?.quarter ? { quarter: cached.quarter } : {}),
            note: cached
                ? `平台不可达（${why}），回缓存快照（${cached.fetched_at}）——非实时`
                : `平台不可达（${why}），且无缓存快照`,
        },
    };
}
/** 并发数唯一入口（2026-12-10 A 组）：只读画布 wq/digging 面板的 n_jobs，忽略请求传值（Agent 传不动）。
 *  ⚠️ 不做进程内缓存 —— 面板改完必须立刻生效（对照 routes-wq-db 的 selectedSharpeMin 一次性缓存）。 */
function panelNJobs() {
    try {
        const doc = JSON.parse(fs.readFileSync(pathMod.join(WORKFLOWS_ROOT, 'wq.json'), 'utf-8'));
        for (const n of doc?.nodes ?? []) {
            if (n?.type !== 'wq/digging')
                continue;
            const v = Math.round(Number(n?.data?.widgetValues?.n_jobs));
            if (Number.isFinite(v) && v > 0)
                return Math.min(8, Math.max(1, v));
        }
    }
    catch { /* 读不到按 1：宁可慢，不可顶爆平台 */ }
    return 1;
}
export function runWqBrainDigging(req) {
    // 缓存直读模式:只回盘上快照(pyramidCacheRead),不起子进程、不打平台 ——
    // Board 挂载时没执行结果就用它做「上次运行」的持久化展示,点「刷新」才真拉。
    // 数据本来每次成功运行都落盘,此前却只活在内存里 ⇒ 重启就空,用户以为没存。
    if (req.pyramid_cache === true) {
        const cached = pyramidCacheRead();
        return Promise.resolve({
            ok: true,
            data: {
                batch: [], engine: 'brain', mode: 'pyramid',
                matrix_ok: !!cached, stale: true,
                cells: cached?.cells ?? [], categories: cached?.categories ?? [],
                market_grid: cached?.market_grid ?? [],
                fetched_at: cached?.fetched_at ?? '', source_count: cached?.source_count ?? 0,
                ...(cached?.quarter ? { quarter: cached.quarter } : {}),
                ...(cached?.cell_meta && Object.keys(cached.cell_meta).length ? { cell_meta: cached.cell_meta } : {}),
                cell_cap: Number(req.cell_cap) || Number(cached?.cell_cap) || 3,
                blocked: pyramidBlockedOf(cached?.cells ?? [], Number(req.cell_cap) || Number(cached?.cell_cap) || 3),
                note: cached
                    ? `缓存快照（${cached.fetched_at}）—— 上次运行所得，面板「联网刷新矩阵」才会拉平台最新`
                    : '还没有缓存快照（从未运行过）—— 点面板「联网刷新矩阵」首次拉取平台',
            },
        });
    }
    // ★ 2026-10-14 Python Alpha 前端直通：language=PYTHON 时 python_code 作为单条
    //   PYTHON 表达式入 vault 队列（复用已打通的 xA18gYaq 回测/提交链），不走 FAST 批。
    if (String(req.language || '').toUpperCase() === 'PYTHON') {
        const code = String(req.python_code || '').trim();
        if (!code || !code.includes('@alpha(')) {
            return Promise.resolve({
                ok: false,
                data: { batch: [], engine: 'vault', mode: 'python', note: 'PYTHON 语言需要 python_code（完整 @alpha 源码，含 data 声明与双参函数）' },
            });
        }
        const reg = String(req.region || 'USA').toUpperCase();
        const uni = String(req.universe || 'TOP3000');
        const dly = Number(req.delay ?? 1);
        const lb = Number(req.lookback ?? 5);
        const neut = String(req.neutralization || 'SUBINDUSTRY').toUpperCase();
        try {
            const qpath = WQ_BRAIN_VAULT_QUEUE_FILE;
            const q = JSON.parse(fs.readFileSync(qpath, 'utf-8'));
            q.seq = (q.seq || 0) + 1;
            const itemFull = {
                id: `e${q.seq}`,
                expr: code,
                region: reg,
                universe: uni,
                delay: dly,
                decay: Number(req.decay ?? 5),
                truncation: null,
                neutralization: neut,
                overrides: {},
                language: 'PYTHON',
                lookback: lb,
                tag: 'py-front',
                state: 'pending',
                added_at: new Date().toISOString().slice(0, 19),
            };
            q.pending = q.pending || [];
            // 同源码去重
            if (!(q.pending || []).some((x) => x.expr === code)) {
                q.pending.push(itemFull);
                fs.writeFileSync(qpath, JSON.stringify(q, null, 2), 'utf-8');
                return Promise.resolve({
                    ok: true,
                    data: { batch: [], engine: 'vault-queued', mode: 'python',
                        note: `Python Alpha 已入储存器（${reg}/${uni} d${dly} ${neut} lookback=${lb}）——launcher 发射或 autopilot 自动发，回测完 verify 后 submit` },
                });
            }
            return Promise.resolve({
                ok: true,
                data: { batch: [], engine: 'vault-queued', mode: 'python', note: '同源码已在队列，跳过重复入库' },
            });
        }
        catch (e) {
            return Promise.resolve({
                ok: false,
                data: { batch: [], engine: 'vault', mode: 'python', note: `入队失败：${String(e?.message || e).slice(0, 200)}` },
            });
        }
    }
    const exprs = (Array.isArray(req.exprs) ? req.exprs : []).map(String).filter(Boolean);
    // 发现模式**没有表达式是正当的**（它就是去读目录），不能掉进下面那条「批次为空」的失败；
    // 点亮矩阵模式同理（它拉的是已提交 alpha 的金字塔归属）。反过来，非两者的空批次仍按
    // 原样如实失败 —— 那条分支是 T-78 防 mock 兜底的支柱。
    const isDiscover = req.discover_dataset !== undefined && req.discover_dataset !== null;
    const isPyramid = req.pyramid_matrix === true;
    if (exprs.length === 0 && !isDiscover && !isPyramid) {
        noteBrainFailure('批次里没有可用表达式（上游 verified 为空或注入丢失）');
        return Promise.resolve(null);
    }
    if (!fs.existsSync(BRAIN_CLIENT)) {
        noteBrainFailure(`取证客户端文件不在盘上：${BRAIN_CLIENT}`);
        return Promise.resolve(null);
    }
    const region = String(req.region || 'KR');
    const universe = String(req.universe || 'TOP300');
    const opts = {
        expressions: exprs,
        region,
        universe,
        delay: Number(req.delay) || 1,
        decay: Number(req.decay) || 5,
        neutralization: String(req.neutralization || 'SUBINDUSTRY'),
        // 证据下限跟着调用方的 D1 门走：低于这条线的候选 gate 本来就不放行，客户端取证据是白烧 GET
        evidence_min_sharpe: Number(req.sharpe_th) > 0 ? Number(req.sharpe_th) : 1.25,
        // 并发数只认面板（2026-12-10 A 组）：重写为读画布 wq/digging 的 n_jobs，req.n_jobs 一律忽略。
        n_jobs: panelNJobs(),
        // 取证预算（2026-10-06 补，源自「可提交的 alpha 好几天没提交」那根钉）：
        // 此前**任何一侧都没传这个数** ⇒ brain-node 恒吃默认 240s ⇒ 提交模拟 + 轮询子模拟
        // 耗掉大半之后预算就干了 ⇒ 后面所有够线的候选都落 else 分支 ⇒
        // self_corr/prod_corr/yearly_ok 全 UNVERIFIED ⇒ gate 判「证据缺」⇒ **一条都不判可提交**。
        // 实测：库里 141404 条 alpha、近 6 天 tier 全是 PROMISING、证据三列全 null。
        // 读法上按**每条候选的秒数**算更贴近实际：`batch_size × 每条取证上界`。
        evidence_budget_s: Number(req.evidence_budget_s) > 0
            ? Number(req.evidence_budget_s)
            : Math.max(240, Math.ceil(exprs.length * 45)),
        // 投前字段验证开关：面板上早有这一个（family-defs 的 preflight_fields），此前没有任何一侧读它
        // ⇒ 标着「投前验证」的开关是空的，KR 专属字段能在 DEU 被原样提交、烧配额再静默失败
        preflight_fields: req.preflight_fields === undefined ? 'true' : String(req.preflight_fields),
        // 按条设置覆盖：客户端逐条合进 /simulations 的每一项（平台语义是每个条目自带 settings）
        settings_overrides: sanitizeSettingsOverrides(req.expr_settings, exprs),
        ...(isDiscover ? {
            discover_dataset: String(req.discover_dataset || ''),
            discover_limit: Number(req.discover_limit) || 50,
            discover_offset: Number(req.discover_offset) || 0,
        } : {}),
        ...(isPyramid ? { pyramid_matrix: true } : {}),
    };
    // 临时文件落数据根（T-131）：不能用 os.tmpdir() —— Low IL 后端进程树写 %TEMP% 恒 EPERM
    // （常量注释有完整实测凭据）；即用即删，写前 ensure 目录存在（幂等）。
    fs.mkdirSync(WQ_BRAIN_TMP_DIR, { recursive: true });
    const tmpIn = pathMod.join(WQ_BRAIN_TMP_DIR, `wq-brain-in-${Date.now()}.json`);
    const tmpOut = pathMod.join(WQ_BRAIN_TMP_DIR, `wq-brain-out-${Date.now()}.json`);
    fs.writeFileSync(tmpIn, JSON.stringify(opts), 'utf-8');
    // ── Node 原生通道优先（2026-10-05 P1-1）────────────────────────────────────
    // 为什么放在 python 之前：python 那条路必须起子进程，而 WorkBuddy 宿主对**任何**
    // spawn 都返 EBUSY（实测对照组 node 自身 / cmd / git 同样）⇒ 真实通道 100% 不可达
    // ⇒ 一切静默降级为 mock。Node 内置 fetch 不起子进程，在同一个宿主里照样打得通平台
    // （实测：登录 ✓ 提交 ✓ 配额回读 ✓，回测 alpha npd5AeE8 sh2.77 与策略卡 S6 实拍逐位一致）。
    // python 那条**保留不动**（非沙箱宿主里它更完整：字段预检、discover/pyramid 模式），
    // 两条实现对同一份返回契约负责。env `WQ_BRAIN_NODE=0` 可强制只走 python（排障用）。
    // 两条通道串成一条链：**先 Node 原生、走不通再 python**。写成两个 const 再 return，
    // 而不是「return 之后声明函数」—— 后者在严格模式下不可达（tsc 会报），且读起来像
    // 「python 是备用的定义」而其实它在链尾。
    // python 子进程那条老路：起子进程，非沙箱宿主里它更完整（字段预检 / discover / pyramid）。
    const startPythonChannel = () => new Promise((resolve) => {
        const py = resolveBrainPython();
        if (!py) {
            try {
                fs.unlinkSync(tmpIn);
            }
            catch { /* */ }
            const why = `python 通道不可用：${describeBrainPythonFailures()}（候选链：${describeBrainPythonCandidates()}）`;
            noteBrainFailure(why);
            const cachedFallback = pyramidUnreachableFallback(why);
            resolve(isPyramid ? cachedFallback : null);
            return;
        }
        const pyCmd = py.cmd;
        const pyArgs = [...py.prefix, BRAIN_CLIENT, '--input', tmpIn, '--output', tmpOut];
        // 真实回测是长任务：一次批次可达数十条表达式，11 分钟上限沿用客户端口径
        // windowsHide（2026-10-01 加固）：py 是控制台程序，Electron 壳拉起的后端没有控制台可继承，
        // 不加这一位它可能给自己新开一个窗口挂在桌面上；回测的输入输出全走 --input/--output 文件，不需要窗。
        // env 的 TMP/TEMP（T-137b，学徒复测实测）：后端树是 Low IL ⇒ %TEMP% 不可写 ⇒ python 的
        // tempfile.gettempdir() 会**静默回落到 cwd（仓根）**——任何用 tempfile 的子系统都在把
        // 临时文件悄悄写进仓库目录。显式把 TMP/TEMP 指到数据根 tmp（上面 mkdirSync 已建好），
        // 子进程树内所有 tempfile 系统一并落数据根 —— 比逐个改 tempfile 调用点收口得多。
        execFile(pyCmd, pyArgs, {
            timeout: 660_000,
            maxBuffer: 10 * 1024 * 1024,
            windowsHide: true,
            env: { ...process.env, TMP: WQ_BRAIN_TMP_DIR, TEMP: WQ_BRAIN_TMP_DIR },
        }, (err, _stdout, stderr) => {
            try {
                fs.unlinkSync(tmpIn);
            }
            catch { /* 已清或无权限，不影响回退 */ }
            if (err) {
                try {
                    fs.unlinkSync(tmpOut);
                }
                catch { /* */ }
                // 子进程这一支以前只认 err 然后丢掉整段输出 ⇒ 「解释器不存在」与「平台 429」
                // 与「客户端抛了个 Traceback」在调用方长得一模一样。退出码 + stderr 尾巴带上。
                const code = err.code;
                const killed = err.killed === true;
                const tail = String(stderr || '').trim().split('\n').slice(-4).join(' / ').slice(0, 400);
                const why = `python 子进程失败（${killed ? '超时被杀 660s' : `退出/错误 ${code ?? err.message}`}${tail ? `：${tail}` : ''}）`;
                noteBrainFailure(why);
                // 点亮矩阵失败 = 回缓存快照并如实标 stale（没有缓存就 matrix_ok:false + 原因），
                // 绝不 resolve(null) —— 那会被兜成 mock 候选，而金字塔快照根本没有 mock 可言
                resolve(isPyramid ? pyramidUnreachableFallback(why) : null);
                return;
            }
            // 本轮平台报回的剩余配额（下面写盘的同时要带进返回体，供 STATE 记账）
            let quotaRemaining;
            try {
                const out = JSON.parse(fs.readFileSync(tmpOut, 'utf-8'));
                try {
                    fs.unlinkSync(tmpOut);
                }
                catch { /* */ }
                // 真实配额写回（BRAIN x-ratelimit-remaining）
                // 这一轮平台报回来的剩余配额同时要在**返回体**里带出去：STATE 的
                // `total_quota_remaining` 此前没有任何生产者（adapt.ts 注释原话「配额扣减尚无实现」），
                // 于是 state.ts:9 文档里那条 STOP 条件「用户配额到达」是一个没有输入的死判据 ——
                // 配额见底时工作流照样开新一轮，而平台只会整批失败。带出来才有下一步（停 + 说明）。
                if (out.quota_remaining !== undefined && out.quota_remaining !== null) {
                    const rem = Number(out.quota_remaining);
                    if (!isNaN(rem) && rem >= 0) {
                        quotaRemaining = rem;
                        try {
                            const quotaPath = WQ_BRAIN_QUOTA_FILE;
                            const oldQ = JSON.parse(fs.readFileSync(quotaPath, 'utf-8'));
                            fs.writeFileSync(quotaPath, JSON.stringify({
                                limit: oldQ.limit || 5000,
                                remaining: rem,
                                reset_seconds: oldQ.reset_seconds || 0,
                                updated_at: new Date().toISOString(),
                            }, null, 2), 'utf-8');
                        }
                        catch { /* 配额文件更新失败不阻塞回测 */ }
                    }
                }
                const norm = normalizeBrainBatch(out, { region, universe });
                // 客户端**明确说了失败/拒绝**时，绝不返回 null —— null 在调用方是「真实通道不可用」，
                // 会被兜成一份确定性 mock 候选（实测形状：预检拦下全部表达式后，界面上看到的仍是
                // 「挖了 N 条没过线」，而一条仿真都没提交）。如实回 ok:false + 原因 + 被拦清单。
                if (out.ok === false) {
                    if (isPyramid) {
                        // 客户端明说失败（无凭据等）：同 err 分支，回缓存或如实 matrix_ok:false
                        const cached = pyramidCacheRead();
                        resolve({
                            ok: true,
                            data: {
                                batch: [], engine: 'brain', mode: 'pyramid',
                                matrix_ok: !!cached, stale: !!cached,
                                cells: cached?.cells ?? [], categories: cached?.categories ?? [],
                                market_grid: cached?.market_grid ?? [],
                                fetched_at: cached?.fetched_at ?? '', source_count: cached?.source_count ?? 0,
                                ...(cached?.quarter ? { quarter: cached.quarter } : {}),
                                ...(cached?.cell_meta && Object.keys(cached.cell_meta).length ? { cell_meta: cached.cell_meta } : {}),
                                cell_cap: Number(req.cell_cap) || Number(cached?.cell_cap) || 3,
                                blocked: pyramidBlockedOf(cached?.cells ?? [], Number(req.cell_cap) || Number(cached?.cell_cap) || 3),
                                note: cached ? `平台返回失败（${String(out.error || '未知')}），回缓存快照（${cached.fetched_at}）——非实时` : `平台返回失败（${String(out.error || '未知')}），且无缓存快照`,
                            },
                        });
                        return;
                    }
                    resolve({
                        ok: false,
                        error: String(out.error || 'BRAIN 通道返回失败'),
                        ...(Array.isArray(out.preflight_skipped) && out.preflight_skipped.length
                            ? { preflight_skipped: out.preflight_skipped } : {}),
                    });
                    return;
                }
                if (out.mode === 'pyramid') {
                    // 成功：落缓存（下次平台不可达时有得回），原样带回
                    const cells = Array.isArray(out.cells) ? out.cells : [];
                    const categories = Array.isArray(out.categories) ? out.categories : [];
                    const marketGrid = Array.isArray(out.market_grid) ? out.market_grid : [];
                    const fetchedAt = String(out.fetched_at || new Date().toISOString());
                    const quarter = sanitizePyramidQuarter(out.quarter);
                    const capNow = Number(req.cell_cap) || 3;
                    pyramidCacheWrite(cells, categories, fetchedAt, Number(out.source_count) || 0, marketGrid, quarter, capNow);
                    // 写完再读回：cacheWrite 做了 per-cell max 合并，meta 里可能有比本轮更晚的
                    // last_updated（跨机/上轮），直接回传入值会漏掉那部分。
                    const written = pyramidCacheRead();
                    resolve({
                        ok: true,
                        data: {
                            batch: [], engine: 'brain', mode: 'pyramid',
                            matrix_ok: true, stale: false,
                            cells: written?.cells ?? cells, categories: written?.categories ?? categories,
                            market_grid: written?.market_grid ?? marketGrid, fetched_at: fetchedAt,
                            source_count: Number(out.source_count) || 0,
                            cell_cap: capNow,
                            blocked: pyramidBlockedOf(written?.cells ?? cells, capNow),
                            ...(quarter ? { quarter } : {}),
                            ...(written?.cell_meta && Object.keys(written.cell_meta).length ? { cell_meta: written.cell_meta } : {}),
                            note: String(out.note || `Pyramid 快照：${cells.length} 格`),
                        },
                    });
                    return;
                }
                if (out.mode === 'discover') {
                    // 目录取不到时 catalog_ok=false：调用方必须能说「没查到」而不是「这个数据集没有字段」
                    const fields = Array.isArray(out.fields) ? out.fields : [];
                    resolve({
                        ok: true,
                        data: {
                            batch: [], engine: 'brain', mode: 'discover',
                            catalog_ok: out.catalog_ok !== false, fields,
                            note: String(out.note || `字段发现（${String(out.dataset || '全部数据集')}）：${fields.length} 条`),
                        },
                    });
                    return;
                }
                const kind = classifyBrainOutput(out, norm);
                if (kind.kind === 'failed') {
                    resolve({ ok: false, error: kind.error });
                    return;
                }
                if (kind.kind === 'unavailable') {
                    noteBrainFailure(kind.reason);
                    resolve(null);
                    return;
                }
                if (!norm) {
                    noteBrainFailure('分类判定为「有批次」但映射层没有产出（不该发生）');
                    resolve(null);
                    return;
                }
                const { batch, total, failed } = norm;
                // 取证台账上提到返回体：子进程 stderr 在这条路上是被丢掉的，不这样就分不清
                // 「平台没给证据」与「取证代码根本没跑」——而这两种情况的下一步动作完全相反。
                const unver = batch.filter((b) => b.self_corr < 0 || b.prod_corr < 0 || b.yearly_ok < 0).length;
                const evLog = Array.isArray(out.evidence_log) ? out.evidence_log.slice(-3).join('；') : '';
                const skipN = Array.isArray(out.preflight_skipped) ? out.preflight_skipped.length : 0;
                const evNote = unver === 0
                    ? '证据齐'
                    : `证据缺 ${unver} 条（未验证＝不判可提交）${evLog ? `：${evLog}` : ''}`;
                const skipNote = skipN > 0 ? `｜预检拦下 ${skipN} 条（字段不在该区清单内，未提交仿真）` : '';
                resolve({
                    ok: true,
                    data: {
                        batch,
                        engine: 'brain',
                        // 配额原样带出：这是 STATE 的 total_quota_remaining 唯一的真凭据来源。
                        // 没有这一位，STOP「配额到达」就只是 state.ts 注释里的一行字。
                        ...(quotaRemaining !== undefined ? { quota_remaining: quotaRemaining } : {}),
                        note: failed > 0
                            ? `真实 BRAIN 回测成功 ${batch.length}/${total} 条（${batch[0].region}/${batch[0].universe}），失败 ${failed} 条｜${evNote}${skipNote}`
                            : `真实 BRAIN 回测 ${batch.length} 条（${batch[0].region}/${batch[0].universe}）｜${evNote}${skipNote}`,
                    },
                });
            }
            catch (e) {
                noteBrainFailure(`读取/解析客户端输出失败：${e instanceof Error ? e.message : String(e)}`);
                resolve(null);
            }
        });
    });
    // discover（字段目录）现在也走 Node 通道：排除它的那一行是 2026-10-05 首版的疏漏 ——
    // 首版只做了回测路径，于是 scope 的字段清单恒空（实测 fields:[] ⇒ hypothesis 回落
    // close/volume/returns/high ⇒ 那些字段在目标区不存在 ⇒ 投测 0 条）。
    // **能力缺口的症状与「通道不通」完全同形**（都是 fields:[]），不点破就会一直查错方向。
    // pyramid 仍留给 python：它要拉已提交 alpha 的金字塔聚合，Node 侧未实现。
    const wantNode = String(process.env.WQ_BRAIN_NODE || '1') !== '0' && !isPyramid;
    return (wantNode ? runWqBrainViaNode(opts) : Promise.resolve(null)).then((nodeOut) => {
        if (nodeOut) {
            try {
                fs.unlinkSync(tmpIn);
            }
            catch { /* 已清或无权限，不影响回退 */ }
            try {
                fs.unlinkSync(tmpOut);
            }
            catch { /* 没写过，清不到也无所谓 */ }
            return nodeOut;
        }
        // Node 通道自己失败（网络/凭据/平台报错）⇒ 如实记了一笔（runWqBrainViaNode 内），
        // 再让 python 那条路试一次。两条都不通才回落 mock —— 落到底时账上写明各自为什么不行。
        return startPythonChannel();
    });
}
/** WQ 域路由；命中并已发送响应返回 true */
/** 统计-数据源配置扫描的单飞状态（内存进程态；扫描结果在盘上 ds_stats.json，这里只管进度） */
let dsScanState = { running: false, started_at: '', finished_at: '', exit_code: null, pid: null, regions: '', delays: '', lines: [] };
export function handleWqRoutes(ctx) {
    const { method, path, json, res, send, q } = ctx;
    const rsend = (res, code, obj, raw) => { send(res, code, obj, raw); return true; };
    if (method === 'POST' && path === '/api/wq/digging') {
        // 发现 / 点亮矩阵模式没有表达式是正当的（去读目录/金字塔，不是挖掘），
        // 不该落进 mock fallback —— 实测 2026-09-29：此前的 discover 请求被下面那条
        // 「无表达式输入」提前拦下，T-95 接的目录面在 HTTP 层从来没通过（当时的读数
        // 是探针直跑 python 拿的，执行器的 HTTP 路一直是断的）。两者直接走真实通道。
        const body = (json || {});
        const isCatalog = body.catalog_query !== undefined && body.catalog_query !== null;
        const isPreChannel = body.discover_dataset !== undefined || body.pyramid_matrix === true || body.pyramid_cache === true || isCatalog;
        const fallback = isPreChannel ? null : runWqDigging(json);
        const fallbackData = fallback?.data;
        // 空输入等显式失败先落地：不给真实通道「把报错兜成成功」的机会
        const blocker = brainChannelBlocker();
        if (fallback) {
            if (!fallback.ok || !fallbackData)
                return rsend(res, 200, fallback);
            // 通道被环境挡开时也要说实话：以前这里静默回 mock，界面上只写「确定性 mock」，
            // 看不出是「故意不开」还是「想开但炸了」（这两种的下一步动作相反）。
            if (blocker) {
                return rsend(res, 200, {
                    ...fallback,
                    data: { ...fallbackData, note: `${fallbackData.note}｜真实 BRAIN 通道未启用（${blocker}）` },
                });
            }
        }
        // 离线目录是本地读盘（毫秒级），与真实回测相反：同步回，不必进异步通道
        if (isCatalog)
            return rsend(res, 200, runWqCatalog(json));
        // 真实回测是长任务（子进程 + 网络，上限 11 分钟），不能阻塞这个同步分发器 ⇒ 异步回写
        void runWqBrainDigging(json)
            .then((real) => {
            if (real)
                return rsend(res, 200, real);
            if (fallback && fallbackData) {
                return rsend(res, 200, {
                    ...fallback,
                    data: {
                        ...fallbackData,
                        note: `${fallbackData.note}｜BRAIN 真实通道不可用，已回退确定性 mock：${takeBrainUnavailableReason() || '未报出原因（请查子进程 stderr）'}`,
                    },
                });
            }
            // 前置模式没有 mock 可兜：null 如实回失败 + 原因（pyramid 的缓存回落
            // 已在 runWqBrainDigging 内部做过，走到这里的 null 是连缓存都没有的硬失败）
            return rsend(res, 200, {
                ok: false,
                error: `BRAIN 通道不可用：${takeBrainUnavailableReason() || '未报出原因（请查子进程 stderr）'}`,
            });
        })
            .catch((e) => rsend(res, 500, {
            ok: false,
            error: `BRAIN 回测异常：${e instanceof Error ? e.message : String(e)}`,
        }));
        return true;
    }
    if (method === 'POST' && path === '/api/wq/digging-stage') {
        return rsend(res, 200, runWqStageDigging(json));
    }
    // ══ 统计-数据源配置 · 字段实扫（2026-10-11 复刻旧项目左侧菜单）══
    // 「预先扫描数据集到底有多少个字段」：触发 wq_blind_sweep.py --stats 异步跑
    // （209 集级 = 分钟级长任务 ⇒ spawn 异步、绝不 spawnSync——受管环境 spawnSync 恒 EBUSY）。
    // 结果落盘 ds_stats.json（按区整体替换），catalog 模式读时合并 scanned_* 三列；
    // 本端点只管「触发 + 进度」，不做第二份存储（盘上文件是唯一真相）。
    // 单飞锁：扫描期间拒绝重复触发（重复扫同一份平台数据没有意义，还烧限流）。
    if (method === 'POST' && path === '/api/wq/ds-scan') {
        // ★ 僵尸扫描解锁（2026-10-12）：成员实测扫描卡「running」4 小时（pid=null、零输出、
        //   ds_stats 早停写）——多半是服务重启/控制台关闭把 child 一并带走了，close 事件永远
        //   不来 ⇒ 单飞锁变死锁，新扫描被 409 永久挡死。判定：pid 为空（spawn 从未成功上报）
        //   或启动超 30 分钟 ⇒ 视为僵尸，自动重置放行（盘上 ds_stats 是唯一真相，重扫幂等）。
        if (dsScanState.running) {
            const startedMs = dsScanState.started_at ? Date.parse(dsScanState.started_at) : NaN;
            const stale = !Number.isFinite(startedMs) || Date.now() - startedMs > 30 * 60 * 1000;
            if (dsScanState.pid === null || dsScanState.pid === undefined || stale) {
                dsScanState.lines.push(`[僵尸解锁] ${dsScanState.started_at} 起的扫描（pid=${dsScanState.pid}）无产出判定为僵尸，重置放行（${new Date().toISOString()}）`);
                dsScanState.running = false;
                dsScanState.finished_at = dsScanState.finished_at || new Date().toISOString();
                dsScanState.exit_code = dsScanState.exit_code ?? -1;
            }
            else {
                return rsend(res, 409, { ok: false, error: `扫描已在进行（${dsScanState.started_at} 起），进度看 GET /api/wq/ds-scan` });
            }
        }
        const body = (json || {});
        const regions = String(body.regions || '').trim();
        const delays = String(body.delays || '').trim();
        const script = pathMod.join(WQ_BRAIN_ROOT, 'scripts', 'wq_blind_sweep.py');
        if (!fs.existsSync(script))
            return rsend(res, 500, { ok: false, error: `扫盲器不存在：${script}` });
        const py = resolveBrainPython();
        if (!py)
            return rsend(res, 500, { ok: false, error: `无可用的 Python 解释器（候选：${describeBrainPythonCandidates()}）；统计扫描要 requests，请先配好 venv` });
        const args = [...py.prefix, script, '--stats'];
        if (regions)
            args.push('--regions', regions);
        if (delays)
            args.push('--delays', delays);
        dsScanState = { running: true, started_at: new Date().toISOString(), finished_at: '', exit_code: null, pid: null, regions, delays, lines: [] };
        const child = spawn(py.cmd, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 660_000, killSignal: 'SIGKILL' });
        dsScanState.pid = child.pid ?? null;
        dsScanState.lines.push(`$ ${[py.cmd, ...args].join(' ')}`);
        // T-709：侧车监督 —— stdio 死管道守卫（子退后 EPIPE 不烧核）+ 登记账（exit 自动清；
        // 父重启后残账由 server 启动时的 recoverSidecars 兑现成孤儿回收）。kill 走 killTree 杀整棵树
        superviseSidecar(child, {
            tag: 'wq-ds-scan',
            cmd: `${py.cmd} ${args.join(' ')}`,
            deps: sidecarDeps(),
        });
        const pushLines = (buf) => {
            for (const ln of String(buf).split(/\r?\n/)) {
                if (!ln.trim())
                    continue;
                dsScanState.lines.push(ln);
                if (dsScanState.lines.length > 300)
                    dsScanState.lines.splice(0, dsScanState.lines.length - 300);
            }
        };
        child.stdout.on('data', pushLines);
        child.stderr.on('data', pushLines);
        child.on('error', (e) => {
            dsScanState.lines.push(`[spawn 错误] ${e.message}`);
            dsScanState.running = false;
            dsScanState.finished_at = new Date().toISOString();
            dsScanState.exit_code = -1;
        });
        child.on('close', (code) => {
            dsScanState.running = false;
            dsScanState.finished_at = new Date().toISOString();
            dsScanState.exit_code = code;
            dsScanState.lines.push(`[结束] 退出码 ${code}（${dsScanState.finished_at}）`);
        });
        return rsend(res, 200, { ok: true, running: true, pid: dsScanState.pid, note: '扫描已启动（分钟级，HKG≈10 分钟/209 集）；进度 GET /api/wq/ds-scan' });
    }
    if (method === 'GET' && path === '/api/wq/ds-scan') {
        return rsend(res, 200, {
            ok: true,
            running: dsScanState.running,
            started_at: dsScanState.started_at,
            finished_at: dsScanState.finished_at,
            exit_code: dsScanState.exit_code,
            regions: dsScanState.regions,
            delays: dsScanState.delays,
            tail: dsScanState.lines.slice(-40),
            stats_file: WQ_BRAIN_DS_STATS_FILE,
        });
    }
    // ══ 表达式储存器 ·共享队列（2026-10-07）══
    // 操作员要求：「那个队列应该是一个文件，每个人都会读取到那一个文件。」
    // 在此之前队列在**每个浏览器自己的 localStorage** ⇒ 每人一个私池，A 填的 B 看不见也发射不了。
    //
    // 形状是刻意做成 **GET 读 / POST 写**（不是 PUT 覆盖整个队列）：
    //   多人同时点「入队」时，整表覆盖会**互相抹掉**（后写的带着自己那份旧的把别人的抹了）。
    //   入队语义是「追加 + 按 expr 去重」，让后端合并才不会丢。
    //
    // ⚠️ 并发边界（诚实说明）：Node 单线程 ⇒ 同一个后端进程里的读-改-写天然串行；
    //   但**跨进程**（你另起一个实例指同一份盘）没有文件锁，会丢并发写。
    //   同一台机器日常就一个后端，这个边界够用；真要跨进程并发得上文件锁或 sqlite。
    // ══ wq_vault.py CLI 储存器只读实况（2026-10-08）══
    // 为什么必须有：操作员现在经 `wq_vault.py add`（CLI/autopilot）填的是
    // `.aziya/wq-brain/vault/vault_queue.json`，而面板装配台轮询的 launch-queue.json
    // 是**另一套队列**（面板入队那条）⇒ 操作员填了 CLI、面板永远「不更新」。
    // 本端点把 CLI 那份只读吐给面板（读不打锁；写永远归 CLI 的 _QLock 所有）。
    // ══ WQ 操作端点 + 仪表盘读数（2026-10-14，用户裁定「工作流正向循环」）══
    // POST /api/run/wq/op —— verify/submit 透传 wq_submit.py（CLI 是已验证的唯一权威实现，
    // execFile 异步避开 spawnSync EBUSY；输出为固定格式文本行，解析成结构化 JSON）。
    if (path === '/api/run/wq/op' && method === 'POST') {
        const body = (json || {});
        const action = String(body.action || '');
        const aid = String(body.alpha_id || '').trim();
        if (!['verify', 'submit'].includes(action))
            return rsend(res, 400, { ok: false, error: 'action 仅 verify|submit' });
        if (!aid)
            return rsend(res, 400, { ok: false, error: 'alpha_id 必填' });
        // 技能根已整根迁进用户工作区（T-581）；写死仓库盘符会在换机器/换用户名后静默找不到脚本
        const script = pathMod.join(GLOBAL_SKILL_ROOT, 'wq-strategy-matrix', 'scripts', 'wq_submit.py');
        if (!fs.existsSync(script))
            return rsend(res, 500, { ok: false, error: `wq_submit.py 不在盘上：${script}` });
        const py = resolveBrainPython();
        if (!py)
            return rsend(res, 500, { ok: false, error: 'Python 启动器不可用（resolveBrainPython 为 null）' });
        const args = [...py.prefix, script, action, aid];
        if (action === 'submit' && body.force === true)
            args.push('--force');
        execFile(py.cmd, args, {
            timeout: 300_000, maxBuffer: 10 * 1024 * 1024, windowsHide: true,
            env: { ...process.env, TMP: WQ_BRAIN_TMP_DIR, TEMP: WQ_BRAIN_TMP_DIR },
        }, (err, stdout, stderr) => {
            const text = String(stdout || '');
            // 解析固定格式行：「aid | CLEAN/FAIL | fail=[...] | pend=... | warn=... | PC=x SC=y」
            // 提交行：「aid | POST 201」「aid | 回查 status=ACTIVE ... -> ACTIVE ✔」
            const lines = text.split(/\r?\n/).filter((l) => l.includes('|') || l.includes('->'));
            let status = '';
            let failItems = [];
            let pendItems = [];
            let pc = '';
            let sc = '';
            let submitted = null;
            for (const l of lines) {
                const pcM = l.match(/PC=([\d.]+)/);
                if (pcM)
                    pc = pcM[1];
                const scM = l.match(/SC=([\d.]+)/);
                if (scM)
                    sc = scM[1];
                const failM = l.match(/fail=\[([^\]]*)\]/);
                if (failM && failM[1])
                    failItems = failM[1].split(', ').filter(Boolean);
                const pendM = l.match(/pend=([^|\n]*)/);
                if (pendM)
                    pendItems = pendM[1].split(',').map((x) => x.trim()).filter(Boolean);
                const actM = l.match(/回查 status=(\w+).*->\s*(\w+)/);
                if (actM)
                    submitted = { active: actM[2] === 'ACTIVE', date: actM[1] };
                if (l.includes('POST 201'))
                    submitted = submitted || { active: false };
                const stM = l.match(new RegExp(`${aid} \\| (CLEAN|FAIL|ERROR)`));
                if (stM)
                    status = stM[1];
            }
            const gateRej = text.match(/拒绝提交[：:].*/);
            rsend(res, 200, {
                ok: !err && !gateRej,
                data: {
                    action, alpha_id: aid, status,
                    fail: failItems, pending: pendItems, pc, sc,
                    submitted, gate_rejected: gateRej ? String(gateRej[0]) : null,
                    raw: text.slice(0, 4000), stderr: String(stderr || '').slice(0, 1000),
                    ...(err ? { err: String(err.message || err).slice(0, 300) } : {}),
                },
            });
        });
        return true; // 响应已在 execFile 回调里发出（异步），这里只标记路由已处理
    }
    // GET /api/run/wq/dashboard —— 挖掘漏斗 + 回测配额 + 队列读数（全本地盘，零配额）。
    if (path === '/api/run/wq/dashboard' && method === 'GET') {
        const today = new Date().toISOString().slice(0, 10);
        let funnel = { launched: 0, ok: 0, bad: 0, passed: 0, clean: 0, submitted: 0 };
        let backtests = { today: 0, total: 0 };
        try {
            const led = JSON.parse(fs.readFileSync(WQ_BRAIN_VAULT_LEDGER_FILE, 'utf8'));
            for (const b of Object.values(led.batches || {})) {
                const rs = Array.isArray(b.results) ? b.results : [];
                const n = rs.length;
                backtests.total += n;
                const bdate = String(b.date || '').slice(0, 10);
                const isToday = bdate === today;
                if (isToday)
                    backtests.today += n;
                for (const x of rs) {
                    // okFlag：error 为 null **或空串**都算成功 —— Python 侧（brain_client/vault）把「无错」
                    // 写成 error:""（空串），不是 null。此前只认 null ⇒ 上万条 ok:true、有 alpha_id/sharpe
                    // 的**成功**结果被误计成 bad，dashboard 恒显示 ok:0 / bad≈全部（2026-11-15 实测）。
                    // 改成「error 缺失或空白 = 成功」，与 ok:true / alpha_id 在不在对齐。
                    const errStr = x.error == null ? '' : String(x.error).trim();
                    const okFlag = errStr === '';
                    if (okFlag)
                        funnel.ok += 1;
                    else
                        funnel.bad += 1;
                }
            }
            // OK/BAD 的今日拆分与 passed/submitted 走 stats 权威口径（见下 queue.stats）
        }
        catch { /* 台账缺则如实 0 */ }
        try {
            const st = JSON.parse(fs.readFileSync(pathMod.join(WQ_BRAIN_ROOT, 'vault', 'vault_stats.json'), 'utf8'));
            funnel.launched = Number(st.launched_exprs || 0);
            funnel.passed = Number(st.passed || 0);
        }
        catch { /* 无 stats 文件则 0 */ }
        let queue = {};
        try {
            const q = JSON.parse(fs.readFileSync(WQ_BRAIN_VAULT_QUEUE_FILE, 'utf8'));
            const s2 = (q.stats || {});
            funnel.launched = Number(s2.launched_exprs || funnel.launched);
            queue = { pending: (q.pending || []).length, ok: s2.ok, bad: s2.bad, conc: s2.concurrency };
        }
        catch { /* */ }
        rsend(res, 200, {
            ok: true,
            data: {
                funnel, backtests: { ...backtests, quota: 5000 },
                queue,
                note: '漏斗口径：launched=累计发射表达式数；ok/bad 来自台账结果；passed/submitted 由 stats/提交记录归一。回测消耗按台账条数近似（平台口径以 x-ratelimit 为准）',
            },
        });
        return true; // dashboard 是同步 GET，响应已发
    }
    if (path === '/api/run/wq/vault-queue' && method === 'GET') {
        const readJson = (p) => {
            try {
                return JSON.parse(fs.readFileSync(p, 'utf8'));
            }
            catch {
                return null;
            }
        };
        const q = readJson(WQ_BRAIN_VAULT_QUEUE_FILE);
        const ap = readJson(WQ_BRAIN_VAULT_AUTOPILOT_FILE);
        const pending = Array.isArray(q?.pending) ? q.pending : [];
        const runs = Array.isArray(q?.runs) ? q.runs : [];
        const byBucket = {};
        for (const it of pending) {
            const k = `${String(it.region || '')}/${String(it.universe || '-')}/d${String(it.delay ?? 1)}`;
            byBucket[k] = (byBucket[k] || 0) + 1;
        }
        const active = runs.filter((r) => ['queued', 'running', 'inflight'].includes(String(r.state)));
        const settled = runs.filter((r) => !['queued', 'running', 'inflight'].includes(String(r.state)));
        const apRunning = !!(ap && ap.running);
        return rsend(res, 200, {
            ok: true,
            queue_file: WQ_BRAIN_VAULT_QUEUE_FILE,
            pending_total: pending.length,
            pending_items: pending.map((it) => ({
                id: it.id, expr: it.expr, region: it.region, universe: it.universe,
                delay: it.delay, decay: it.decay, added_at: it.added_at, tag: it.tag || '',
            })),
            by_bucket: byBucket,
            active: active.map((r) => ({ id: r.id, region: r.region, universe: r.universe, delay: r.delay, size: r.size, state: r.state, submitted_at: r.submitted_at })),
            active_count: active.length,
            settled_pending_collect: settled.length,
            // 活动日志尾 60 条（2026-10-08，学自 Alpha Node 的 log-panel：结构化条目，模块/级别/批号）
            recent_log: (() => {
                try {
                    const logPath = WQ_BRAIN_VAULT_QUEUE_FILE.replace(/vault_queue\.json$/, 'activity.jsonl');
                    if (!fs.existsSync(logPath))
                        return [];
                    const lines = fs.readFileSync(logPath, 'utf8').split('\n').filter(Boolean).slice(-60);
                    return lines.map((ln) => { try {
                        return JSON.parse(ln);
                    }
                    catch {
                        return null;
                    } }).filter(Boolean);
                }
                catch {
                    return [];
                }
            })(),
            autopilot: apRunning
                ? { pid: ap.pid, cycles: ap.cycles, launched_batches: ap.launched_batches, launched_exprs: ap.launched_exprs,
                    min_batch: ap.min_batch, last_beat: ap.last_beat, last_error: ap.last_error || '',
                    // 心跳停摆检测（2026-10-08：守护死后状态文件残留，面板曾把死的当活的）
                    heartbeat_stale: (() => { try {
                        return Date.now() - new Date(String(ap.last_beat)).getTime() > 15 * 60_000;
                    }
                    catch {
                        return true;
                    } })() }
                : null,
        });
    }
    // 面板对 vault 共享队列的**增/减**（2026-10-08，用户裁定「其他人操作时能添加或减少」）。
    // 锁互操作：CLI 的 _QLock = `<queue>.lock` 独占创建 + 180s 陈旧清理 —— 这里用同一协议
    // （writeFileSync wx），拿不到锁就 409 如实报（发射中锁可能被持有几分钟，操作员稍后重试）。
    // 单写者纪律：面板只增/删 pending，绝不碰 runs（发射/回收仍归 CLI 独占）。
    if (path === '/api/run/wq/vault-queue' && method === 'POST') {
        const lockPath = WQ_BRAIN_VAULT_QUEUE_FILE + '.lock';
        let locked = false;
        try {
            try {
                fs.writeFileSync(lockPath, String(process.pid), { flag: 'wx' });
                locked = true;
            }
            catch (e) {
                const code = e?.code;
                if (code === 'EEXIST') {
                    let stale = false;
                    try {
                        stale = Date.now() - fs.statSync(lockPath).mtimeMs > 180_000;
                    }
                    catch {
                        stale = false;
                    }
                    if (stale) {
                        try {
                            fs.rmSync(lockPath);
                        }
                        catch { /* 另一进程抢先清了 */ }
                        try {
                            fs.writeFileSync(lockPath, String(process.pid), { flag: 'wx' });
                            locked = true;
                        }
                        catch { /* 占着 */ }
                    }
                }
            }
            if (!locked)
                return rsend(res, 409, { ok: false, error: 'vault 队列锁被占（CLI 正在读改写，最长可能几分钟），稍后重试' });
            const body = (json || {});
            // 面板旋钮 → 守护阈值热更（2026-10-08「攒够 200 发才发射」）：写 meta，
            // 守护下一轮热读生效；只此一条，不动 runs/pending。
            const cfg = body.autopilot_cfg;
            if (cfg && cfg.min_batch != null) {
                let ap = {};
                try {
                    ap = JSON.parse(fs.readFileSync(WQ_BRAIN_VAULT_AUTOPILOT_FILE, 'utf8'));
                }
                catch { /* 无文件则新建 */ }
                ap.min_batch = Math.max(1, Math.floor(Number(cfg.min_batch) || 1));
                fs.writeFileSync(WQ_BRAIN_VAULT_AUTOPILOT_FILE, JSON.stringify(ap, null, 2), 'utf-8');
            }
            const q = JSON.parse(fs.readFileSync(WQ_BRAIN_VAULT_QUEUE_FILE, 'utf8'));
            const pending = Array.isArray(q.pending) ? q.pending : [];
            const activeExprs = new Set();
            for (const r of Array.isArray(q.runs) ? q.runs : []) {
                if (['queued', 'running', 'inflight'].includes(String(r.state))) {
                    for (const e of Array.isArray(r.exprs) ? r.exprs : [])
                        activeExprs.add(String(e));
                }
            }
            let added = 0, dup = 0, removed = 0;
            const add = Array.isArray(body.add) ? body.add : [];
            const seen = new Set(pending.map((it) => String(it.expr || '').trim()));
            for (const a of add) {
                const expr = String(a?.expr || '').trim();
                if (!expr)
                    continue;
                if (seen.has(expr) || activeExprs.has(expr)) {
                    dup += 1;
                    continue;
                }
                seen.add(expr);
                q.seq = Number(q.seq || 0) + 1;
                pending.push({
                    id: `e${q.seq}`, expr,
                    region: String(a.region || '').toUpperCase(),
                    universe: String(a.universe || ''), delay: Number(a.delay ?? 1),
                    decay: a.decay == null ? 5 : Number(a.decay),
                    truncation: a.truncation == null ? null : Number(a.truncation),
                    neutralization: String(a.neutralization || 'SUBINDUSTRY'),
                    overrides: {}, tag: String(a.tag || ''), state: 'pending',
                    added_at: new Date().toISOString(),
                });
                added += 1;
            }
            const removeIds = new Set(Array.isArray(body.remove_ids) ? body.remove_ids.map(String) : []);
            if (removeIds.size) {
                const before = pending.length;
                const kept = pending.filter((it) => !removeIds.has(String(it.id)));
                removed = before - kept.length;
                q.pending = kept;
            }
            else {
                ;
                q.pending = pending;
            }
            fs.writeFileSync(WQ_BRAIN_VAULT_QUEUE_FILE, JSON.stringify(q, null, 2), 'utf-8');
            return rsend(res, 200, { ok: true, added, dup, removed, pending_total: q.pending.length });
        }
        catch (e) {
            return rsend(res, 500, { ok: false, error: e instanceof Error ? e.message : String(e) });
        }
        finally {
            if (locked) {
                try {
                    fs.rmSync(lockPath);
                }
                catch { /* 已被陈旧清理 */ }
            }
        }
    }
    if (path === '/api/run/wq/queue' && method === 'GET') {
        return rsend(res, 200, { ok: true, ...readLaunchQueueFile() });
    }
    if (path === '/api/run/wq/queue' && method === 'POST') {
        try {
            // json 在本文件里是 WqDiggingRequest（投测那个形状），队列字段不在它上面 ⇒ 收窄成未知再读
            const body = (json || {});
            const add = Array.isArray(body.add) ? body.add : [];
            const keep = Array.isArray(body.keep) ? body.keep : null;
            return rsend(res, 200, { ok: true, ...writeLaunchQueueFile(add, keep) });
        }
        catch (e) {
            return rsend(res, 500, { ok: false, error: e instanceof Error ? e.message : String(e), ...readLaunchQueueFile() });
        }
    }
    // ══ 投测异步化（2026-10-07，操作员要「发射后由代码轮询」的载体）══
    // 为什么必须有：`POST /api/wq/digging` 是**同步**的 —— 它内部一路 pollParent 等到平台
    // 父模拟 COMPLETE 才返回（几十秒到几十分钟）。于是操作员点一次「运行本节点」就得干等，
    // 整条链的时间全花在等平台上 ⇒ 「几个人合起来一天不到 100~200 条」。
    //
    // 拆成两段之后，链路的形状变成：
    //   start（受理即返回 job_id）→ [后台跑 + 前端轮询 status] → 判定 → 通知操作员
    // 形状照 pull 通道（start/status 两段式），那边是既有范式，不新造。
    //
    // ⚠️ 诚实边界（必须写出来，别让它变成「看起来能用」）：
    //   · job 表在**进程内存**里 ⇒ 后端重启后未完成的 job 丢失（不会被续跑，也不会假装还在跑）
    //   · 真正的「自动判定 + 通知操作员」是**下一层**（本端点只解决「别干等」）
    if (path === '/api/run/wq/digging/start' && method === 'POST') {
        if (digJobList.length >= WQ_DIG_JOB_CAP) {
            // 队列满了就说满：不静默丢任务，也不替调用方挑一个旧的执行
            return rsend(res, 200, { ok: false, error: `在途投测任务已达上限 ${WQ_DIG_JOB_CAP}（先等在跑的收尾，或调 WQ_DIG_JOB_CAP）`, jobs: digJobsView() });
        }
        const job = {
            id: `J${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
            started_at: new Date().toISOString(),
            finished_at: '',
            state: 'running',
            n_exprs: 0,
            note: '',
            result: null,
            error: '',
            verdict: null,
        };
        const req = (json || {});
        // 条数如实数：调用方要能看见「我这一发到底有多少条」（空池就别受理）
        const n = Array.isArray(req.exprs) ? req.exprs.length
            : Array.isArray(req.batch) ? req.batch.length
                : Array.isArray(req.batch?.exprs) ? (req.batch.exprs).length
                    : 0;
        job.n_exprs = n;
        digJobList.unshift(job);
        if (digJobList.length > WQ_DIG_JOB_CAP)
            digJobList.length = WQ_DIG_JOB_CAP;
        digJobsAppend(job);
        // 后台跑：**不 await**（受理即返回是这个端点的全部意义）
        void (async () => {
            try {
                // 真通道优先（2026-12-07）：mock 只作显式降级（真通道不可达时），且 job.simulated 强制标注
                const brain = await runWqBrainDigging(req).catch(() => null);
                const out = brain ?? runWqDigging(req);
                job.simulated = !brain;
                job.result = out;
                job.state = out?.ok ? 'done' : 'failed';
                job.error = out?.ok ? '' : String(out?.error || '投测未成功（引擎未给出原因）');
                // ── ④ 自动判定（操作员要的那一步：判断过程由代码完成）──
                //   跑赢了才判：引擎失败时去 gate 一个空批次，只会得到「0 条可提交」这种
                //   看起来像结论、其实是事故的读数。
                if (job.state === 'done')
                    job.verdict = judgeBatch(out, job.n_exprs);
            }
            catch (e) {
                job.state = 'failed';
                job.error = e instanceof Error ? e.message : String(e);
            }
            finally {
                job.finished_at = new Date().toISOString();
                digJobsAppend(job);
            }
        })();
        return rsend(res, 200, {
            ok: true, job_id: job.id, state: job.state, n_exprs: n, started_at: job.started_at,
            note: '受理即返回；轮询 GET /api/run/wq/digging/status 读结果（别再同步等平台）',
        });
    }
    if (path === '/api/run/wq/digging/status' && method === 'GET') {
        const jobId = (q?.get('job_id') || q?.get('id') || '').trim();
        const job = jobId ? digJobList.find((j) => j.id === jobId) : digJobList[0];
        // ★ 形状**恒定**：永远带 `jobs` 列表，`job` 可为 null。
        //   第一版是「有 job 就只给 job、没 job 就只给 jobs」—— 两种形状 ⇒ 轮询代码必须写两套分支，
        //   而轮询是每 10 秒跑一次的东西，早晚会有人只写一套然后在另一种形状上炸。
        //   `result` 只在 job 命中且已收尾时给（running 的 result 是 null ⇒ 如实给 null，不给半成品）。
        return rsend(res, 200, {
            ok: true,
            job: job ? { ...job } : null,
            jobs: digJobsView(),
            // ⑤ 提醒的载体：**跨 job 汇总**「有多少条在等人决定」——
            //   只看最新一个 job 会漏掉前几发的结果，而操作员关心的是「我现在该干什么」。
            action_required: {
                n: actionRequiredCount(),
                ids: actionRequiredIds(),
                latest_headline: [...digJobList].reverse().find((j) => j.verdict)?.verdict?.headline || '',
            },
            // ⚠️ 「不是权威账」这句**常驻**，不只在「没 job」那个分支出现 ——
            //   它是对这张表的性质判断（进程内存、重启即失），而请求方常常只看 note 不看结构。
            //   第一版把它藏在空表分支里，结果表里有 job 时读数就把它吞了（写锁时被这条抓住）。
            note: `${!job
                ? '没有在途或历史投测任务；'
                : job.state === 'running'
                    ? '还在跑（平台侧排队 + 父模拟完成）；'
                    : job.state === 'failed'
                        ? `跑完了但失败：${job.error || '引擎没给原因'}；`
                        : `跑完了：受理 ${job.n_exprs} 条；`}`
                + '这张表在**进程内存**里、后端重启即清空，不是权威账（发射记录以 vault_ledger.json 为准、结果以 alpha 库为准）',
        });
    }
    if (method === 'POST' && path === '/api/wq/overfit-check') {
        return rsend(res, 200, runWqOverfitCheck(json));
    }
    if (method === 'POST' && path === '/api/wq/path-decide') {
        return rsend(res, 200, runWqPathDecide(json));
    }
    // ── Board 结果快照口已迁出：/api/board-snapshots 住 routes-settings.ts（UI 状态域）──
    // §2.7 域专属端点冻结只许减；落盘家不变（.aziya/wq-brain/board-snapshots/<nodeId>.json）。
    return false;
}
