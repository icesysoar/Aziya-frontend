// @ts-nocheck
// platform-09: JS→TS 迁移期标注（原 .js，类型化随后续卡渐进补齐）
/**
 * 自动化动作执行器（nodes-04-1：AI 影刀 / ai-shadowbot 能力移植）
 *
 * 设计要点：
 * 1. 零侵入注册：通过 execution-engine 导出的 setNodeExecutor() 注入，
 *    不改动 execution-engine.ts 既有代码；
 * 2. dry_run 优先：默认只生成执行计划（绝不真实发请求 / 写文件），
 *    对齐 ai-shadowbot「dry_run 铁律」；
 * 3. 真实执行走后端：真实模式 POST /api/automation/execute（绝对地址，宪法 §7.1），
 *    由 Node 后端（mock-server.mjs）执行需要本机能力的动作；
 * 4. 失败不中断：执行异常只在节点上标记 error，不抛出中断整图（与既有 HTTP 节点同策略）。
 */

import { setNodeExecutor } from '../../../src/node-executors.ts';
// nodes-53: 动作表已迁 nodes/automation-actions.ts (单表驱动: 契约 + 执行器同源)
import { AUTOMATION_ACTIONS } from './automation-actions.ts';
import { logger } from '../../../src/core-logger.ts';
// 软失败要留一个运行面认得的记号（一处定义：soft-fail.ts）
import { SOFT_FAIL_KEY } from '../../../src/core-soft-fail.ts';

import { getHttpBase, authHeaders } from '../../../src/core-connection-config.ts';
// 后端基址**每次调用现读**，不在模块加载期定值：server.ts 是在自己的模块体里注入
// 自身基址的（`__ICESY_CONFIG__.httpBase`），而 import 比那段更早执行 —— 在这里写
// `const X = getHttpBase()` 会把值冻成默认 8787，于是一台 8899 的验证实例跑图时，
// 所有自动化动作都悄悄打去用户那台活实例（实测：注入 8899 后节点仍返回 8787 的审计行）。
const EXEC_TIMEOUT_MS = 30000;

/** 参数摘要（供 dry_run 计划展示，避免把长文本全量打进日志） */
function summarize(params) {
  return Object.entries(params)
    .map(([k, v]) => `${k}=${String(v).length > 40 ? String(v).slice(0, 40) + '…' : v}`)
    .join(', ');
}

/**
 * 存量图里的旧 widget 名 ⇒ 新 widget 名（只列这一处）。
 * 2026-10-21 定时触发的排程从 `cron` 改成三档共用的 `schedule`：用户拖过的图上存的还是 cron 那份值，
 * 不回读就会静默换成默认排程（节点看着还在、跑的却不是他排的那一次）。
 */
const LEGACY_WIDGET_NAMES = { 'auto.schedule': { schedule: ['cron'] } };

/** 给「按 ignore 放行」那两条出口补上记号：出口里的 error: 串是画布那一格要看的东西，
 * 而运行面得知道这颗其实没成 —— 两边共用一个键，谁也不用猜。 */
function withSoftFail(out, msg) {
  if (out && typeof out === 'object') out[SOFT_FAIL_KEY] = String(msg || '未执行');
  return out;
}

/**
 * 「可接线参数」的唯一取读口：**连线值优先、面板值兜底**。
 *
 * 这一格是 2026-11-07 审计的根修：`dry_run` / `on_error`（约 60 个 auto.* 共用）以及
 * auto-retry / auto-if 的若干字段，node.json 的 `zones` 明明标成 top 输入端口，
 * 执行器却只从 `wv`（面板值）取 —— 线画得出来、界面也说「已接线」，跑起来那颗开关
 * 一格都不是线上给的。空串 / undefined 仍算「这一格没接」而回退面板：
 * 这一层分不出「没接」与「上游给了个空值」，两者硬当同一种就会把面板默认整片盖掉。
 *
 * 多路进同一端口时引擎给的是数组（collectInputs 的扇入形状），这里统一取首项，
 * 与 auto-retry / auto-if 既有 `strOf` 对数组的处理同一口径。
 */
function unwrapRaw(raw) {
  return Array.isArray(raw) ? raw[0] : raw;
}
function isUnset(v) {
  return v === undefined || v === null || v === '';
}
function readWiredRaw(inputs, wv, name) {
  const i = inputs || {};
  // 引擎按端口名注入（大写别名是历史接法）——与 collectParams 既有的两条键口径一致
  for (const key of [name.toUpperCase(), name]) {
    if (!isUnset(i[key])) return unwrapRaw(i[key]);
  }
  const raw = wv ? wv[name] : undefined;
  return isUnset(raw) ? undefined : unwrapRaw(raw);
}
export function readWiredString(inputs, wv, name, fallback = '') {
  const v = readWiredRaw(inputs, wv, name);
  return v === undefined ? fallback : String(v);
}
/** 布尔归一：字符串 'false' / '0' / 'no' 不能被「非空即真」吞掉；不认识的字面量回落缺省 */
const FALSE_WORDS = ['false', '0', 'no', 'off', 'n', 'f'];
const TRUE_WORDS = ['true', '1', 'yes', 'on', 'y', 't'];
export function readWiredBool(inputs, wv, name, fallback) {
  const raw = readWiredRaw(inputs, wv, name);
  if (raw === undefined) return fallback;
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') return raw !== 0;
  const s = String(raw).trim().toLowerCase();
  if (FALSE_WORDS.includes(s)) return false;
  if (TRUE_WORDS.includes(s)) return true;
  return fallback;
}
/** 整数归一：空/非法回落缺省，越界夹到边界（与 retry 既有 intOf 同一语义） */
export function readWiredInt(inputs, wv, name, fallback, min, max) {
  const raw = readWiredRaw(inputs, wv, name);
  let n = fallback;
  if (raw !== undefined) {
    const parsed = Number.parseInt(String(raw).trim(), 10);
    if (Number.isFinite(parsed)) n = parsed;
  }
  return Math.min(max, Math.max(min, n));
}

/** 组装动作参数：连线值优先，缺失时回落到同名面板值；旧 widget 名再兜一层 */
function collectParams(action, inputs, wv) {
  const params = {};
  const legacy = LEGACY_WIDGET_NAMES[action.action] || {};
  for (const p of action.params) {
    // 边产物 > 面板默认 —— 与 run-surface:102 那条同一条口径（真上游 > 面板默认）。
    // 旧写法反过来：面板里有非空默认值就把上游短路掉，而每一颗自动化节点的 widget 都带默认值，
    // 于是「接了线而没生效」在图上完全看不出来（2026-11-02 复刻④那一格实跑才量到：
    // 上游把表单值送进了 json_parse 的 text，节点拿的仍是面板那份 {}）。
    let v = readWiredRaw(inputs, wv, p.name);
    if (v === undefined) {
      for (const old of legacy[p.name] || []) {
        if (wv && wv[old] !== undefined && wv[old] !== '') { v = wv[old]; break }
        if (inputs && inputs[old] !== undefined) { v = inputs[old]; break }
      }
    }
    if (v !== undefined) params[p.name] = v;
  }
  return params;
}

/** 把后端返回值映射到节点输出端口 */
function mapOutputs(outputNames, data, fallbackMain, fallbackOther) {
  const out = {};
  outputNames.forEach((n, i) => {
    const raw = data && data.outputs ? data.outputs[n] : undefined;
    if (raw !== undefined) {
      out[n] = typeof raw === 'string' ? raw : JSON.stringify(raw);
    } else {
      out[n] = i === 0 ? fallbackMain : fallbackOther;
    }
  });
  return out;
}

/**
 * 按动作造执行器 (dry_run 演练 / 真实模式 POST /api/automation/execute)。
 * 导出给已入包的自动化节点用: 包在自己的 capability.executor 里点名要它
 * (见 node-packages/auto-fs-read)，这样「节点怎么执行」记在包上，本文件的
 * registerAutomationExecutors 只兜底那些还没入包的动作。
 */
export function makeAutomationExecutor(action) {
  return async (inputs, wv, ctx) => {
    const params = collectParams(action, inputs, wv);
    const outputs = action.outputs && action.outputs.length ? action.outputs : ['OK'];
    // dry_run 铁律：未显式置 'false' 一律演练（默认安全）。
    // 2026-11-07：它与 on_error 都是 top 输入端口，连线值必须真的进来 ——
    // 只吃 wv 时「上游说 true、面板是 false」会按面板值真跑，这是安全语义，不是普通参数。
    const dryRun = readWiredBool(inputs, wv, 'dry_run', true);
    /**
     * 出错怎么落这一颗（#15 收假成功洞，2026-10-10）：缺省**算这颗节点失败**；
     * 界面上把「出错继续」那一格选成 ignore，才只留日志、整图继续。
     * 原来三条失败分支都只 ctx.warn + 返回次出口 ⇒ 后端明明说 ok:false，节点却算成功、
     * 整图绿、CSV 空 —— 跟「0 行被整图当成成功」（docs §20/§47）是同一个洞，换了个位置。
     * 同日补上连线口：这一格同样是 top 端口，只读面板等于「接了线而没生效」。
     */
    const policy = readWiredString(inputs, wv, 'on_error', 'fail').trim().toLowerCase();
    // ignore / continue 都是「不掐链」；区别只在留痕文案：continue 明写它是主动放行的，
    // 运行面 softFailures 与「⚠ 另有 N 颗」那行会原样带出来（不是静默吞）。
    const softFail = policy === 'ignore' || policy === 'continue';
    const failAs = (msg) => {
      ctx?.warn?.(`[${action.label}] ${msg}`);
      if (!softFail) {
        // 打上记号再抛：下面那个 catch 本来是把「后端不可达」变成软失败的，
        // 不区分就会把我刚抛的这一条吞回去（同一次执行里套两层失败语义）。
        const err = new Error(`${action.label}：${msg}`);
        (err as { aziyaNodeFail?: boolean }).aziyaNodeFail = true;
        throw err;
      }
      const recorded = policy === 'continue' ? `按 on_error=continue 继续：${msg}` : msg;
      return withSoftFail(mapOutputs(outputs, null, '', `error: ${msg}`), recorded);
    };

    if (dryRun) {
      const plan = `[dry_run] 将执行 ${action.label}：${summarize(params)}`;
      ctx?.log?.(plan);
      return mapOutputs(outputs, null, plan, 'dry_run');
    }

    const backendUrl = (ctx && ctx.backendUrl) || getHttpBase();
    // 宪法 §7.1：REST 一律绝对地址
    const url = `${backendUrl}/api/automation/execute`;
    const ctrl = new AbortController();
    // per-action 超时覆盖（）：LLM 重的动作（任务拆解要等 27B 模型长思考）
    // 30s 全局档不够 —— 动作表里声明 timeout_ms 的用它，没声明的照旧全局 30s。
    const execTimeout = typeof (action as { timeout_ms?: unknown }).timeout_ms === 'number'
      ? (action as { timeout_ms: number }).timeout_ms
      : EXEC_TIMEOUT_MS;
    const timer = setTimeout(() => ctrl.abort(), execTimeout);
    try {
      const resp = await fetch(url, {
        method: 'POST',
        // -16 口径: 浏览器宿主由 main.ts 包 window.fetch 统一注入 Bearer; 但引擎也会跑在
        // Node 宿主 (群聊 ticker / 机器面 / 后端进程内 executeGraph), 那里没有 window.fetch 可补,
        // 不带此头即 HTTP 401 —— 表现为「dry_run 显式置 false 后所有动作返回 error: HTTP 401」。
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ action: action.action, params }),
        signal: ctrl.signal,
      });
      if (!resp.ok) return failAs(`自动化执行失败：HTTP ${resp.status}`);
      const data = await resp.json();
      if (!data || data.ok === false) return failAs(String((data && data.error) || '后端返回失败'));
      ctx?.log?.(`[${action.label}] 执行成功`);
      // 后端 echo（当前只有「打印日志」回）：落进本次运行的日志，跑完的响应里才看得到这一行。
      // 进程内执行时后端那份 console 只进服务端 stdout，调 API 的人读不到。
      if (data && typeof data.echo === 'string' && data.echo) {
        if (String(data.echoLevel || 'info') === 'warn') ctx?.warn?.(data.echo);
        else if (String(data.echoLevel || 'info') === 'error') ctx?.warn?.(data.echo);
        else ctx?.log?.(data.echo);
      }
      const out = mapOutputs(outputs, data, '', 'ok');
      if (data && data.audit) out.RUN_LOG = `${data.audit.ts} | ${action.action} | ok=${data.audit.ok}`;
      return out;
    } catch (e) {
      if ((e as { aziyaNodeFail?: boolean })?.aziyaNodeFail) throw e; // 上面 failAs 抛的那一条，原样往上交，别再被这里软化成日志
      const msg = e instanceof Error ? e.message : String(e);
      ctx?.warn?.(`[${action.label}] 后端不可达（${msg}），该节点未真实执行`);
      // 与 failAs 同一口径：continue 档的记号要写明「这是主动放行的」，否则这条在运行记录里
      // 与 ignore 逐字相同 —— 用户就分不出「记录并继续」与「静默吞掉」了。
      const recorded = policy === 'continue' ? `按 on_error=continue 继续：${msg}` : msg;
      return withSoftFail(mapOutputs(outputs, null, '', `error: ${msg}`), recorded);
    } finally {
      clearTimeout(timer);
    }
  };
}

/**
 * 注册全部自动化动作执行器（与 loadAndRegisterAll 并列在 NodeEditorShell 启动链上调用）。
 * 幂等：重复调用只覆盖同名执行器。
 * ⚠️ 已入包的动作 (现在只有 auto.fs_read) 由包自己的 capability.executor 注册 —— 包装载
 * 发生在其后 (注册表首次消费时惰性装载)，故包是这些节点执行语义的最终写入方，
 * 包卸载也会把它的执行器一并摘掉；本函数只是尚未入包的 23 个动作的兜底宿主。
 */
export function registerAutomationExecutors() {
  for (const action of AUTOMATION_ACTIONS) {
    setNodeExecutor(action.action, makeAutomationExecutor(action));
  }
  logger.info('Automation', `已注册 ${AUTOMATION_ACTIONS.length} 个自动化动作执行器（默认 dry_run）`);
}
