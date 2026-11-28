/**
 * agent-op-status.ts — 「助手正在操作节点」画布高亮状态（2026-10-05 用户裁定 1a）
 * ============================================================================
 * 数据源 = WS `node_agent_op` 帧（后端 routes-run 在 /api/run/params 落盘成功后广播）。
 * 与 nodeStatus（执行状态）分离：这里是「远程谁在动这颗节点」的实时显示，不是执行结果。
 *
 * TTL 兜底（10s 自清）：WS 断线 / 'end' 帧丢失时高亮也不会永久残留 —— 安全显示不依赖
 * 对端自觉（「谁在替她说话」同一口径）。跨页：App.vue 只把**当前激活页**的 op 写进来，
 * 切页时 clearAllAgentOps。
 *
 * 2026-10-05 性能收口（与 execution-status 同款）：内层 reactive Map + 稳定快照外壳 ——
 * `.value.get/values` 读取形状不变，但 set/delete 只触发**那一颗**节点卡的渲染
 * （整表替换会让 N 张卡全部重 diff）。外壳 ref 永不替换（clear 用 inner.clear()）。
 * ============================================================================
 */
import { reactive, ref } from 'vue';

/** 高亮保留时长（毫秒）：期间无后续 op 帧 / 无 end 帧即自动熄灭 */
const AGENT_OP_TTL_MS = 10000
/** 页签圆点保留时长（毫秒）—— 比节点环略长，让用户看清「是哪张图被动了」再熄灭 */
const AGENT_PAGE_OP_TTL_MS = 12000

export interface AgentOpInfo {
  agentId?: string
  op?: string
  page?: string
  /** 接管色档（1..TAKEOVER_TONES）—— 与对话头横幅同一档，缺省 = 老琥珀环 */
  tone?: number | null
  at?: number
}

// nodeId → { agentId, op, page, tone, at }（at = 写入时刻，供 TTL 判定）
const opsInner = reactive(new Map());
const opsView = { get: (k: string) => opsInner.get(k), has: (k: string) => opsInner.has(k), values: () => opsInner.values() }
export const agentOps = ref(opsView);

/**
 * page → { agentId, op, nodeId, tone, at } —— 顶栏工作流胶囊上那枚圆点的唯一数据源。
 * 与 agentOps 分开：节点环只服务当前画布（切页即清），圆点要跨页成立（别的页被操作时
 * 也看得见）。两处 TTL 不同，混一张表会让「切页」顺手把别的页的圆点一并清掉。
 */
const pageOpsInner = reactive(new Map());
const pageOpsView = { get: (k: string) => pageOpsInner.get(k), has: (k: string) => pageOpsInner.has(k), values: () => pageOpsInner.values() }
export const agentPageOps = ref(pageOpsView);

const _timers = new Map<string, ReturnType<typeof setTimeout>>();
const _pageTimers = new Map<string, ReturnType<typeof setTimeout>>();

function _armTtl(id: string) {
  const prev = _timers.get(id);
  if (prev) clearTimeout(prev);
  _timers.set(id, setTimeout(() => clearAgentOp(id), AGENT_OP_TTL_MS));
}

/** 写入/刷新某节点的 agent 操作高亮（同一 agent 连续操作会不断续期） */
export function setAgentOp(id: string, info?: AgentOpInfo | null) {
  if (!id) return;
  opsInner.set(String(id), { ...(info || {}), at: Date.now() });
  _armTtl(String(id));
}

/** 写入/刷新某页签的 agent 活动圆点（跨页可见；TTL 到点自清） */
export function setAgentPageOp(page: string, info?: AgentOpInfo | null) {
  const p = String(page || '');
  if (!p) return;
  pageOpsInner.set(p, { ...(info || {}), at: Date.now() });
  const prev = _pageTimers.get(p);
  if (prev) clearTimeout(prev);
  _pageTimers.set(p, setTimeout(() => clearAgentPageOp(p), AGENT_PAGE_OP_TTL_MS));
}

/** 手动清除某页签的活动圆点 */
export function clearAgentPageOp(page: string) {
  const p = String(page || '');
  const t = _pageTimers.get(p);
  if (t) { clearTimeout(t); _pageTimers.delete(p); }
  pageOpsInner.delete(p);
}

/** op='end' 或手动清除某节点高亮 */
export function clearAgentOp(id: string) {
  const k = String(id || '');
  const t = _timers.get(k);
  if (t) { clearTimeout(t); _timers.delete(k); }
  opsInner.delete(k);
}

/** 切工作流 / 断线重连整备时全清（不留跨页幽灵高亮） */
export function clearAllAgentOps() {
  for (const t of _timers.values()) clearTimeout(t);
  _timers.clear();
  opsInner.clear();
}

/** 页签圆点整备（应用卸载 / 断线时用；正常切页**不**调它 —— 别的页的活动要留着） */
export function clearAllAgentPageOps() {
  for (const t of _pageTimers.values()) clearTimeout(t);
  _pageTimers.clear();
  pageOpsInner.clear();
}

// ─── 桥接动作的本地活动（2026-10-22）────────────────────────────────────────
// 为什么本地也要记一条：外部控制者经 app_bridge 调工具时，**执行**发生在渲染层；
// 后端旧版本还没接活动轮询时，屏上就只剩「接管中（等待操作）」而看不到刚做了什么。
// 这里在执行窗本地先亮 15s，后端活动到达后由更权威的那一份接管显示（不冲突）。
export interface LocalAgentActivity { tool: string; page: string | null; tone: number | null; actor: string | null; at: number }
const _localActivity = ref<LocalAgentActivity | null>(null);
export const agentLocalActivity = _localActivity;
const LOCAL_ACTIVITY_TTL_MS = 15000;
let _localTimer: ReturnType<typeof setTimeout> | null = null;

/** 记一条「本窗刚执行了一个桥接动作」；连续动作不断续期，停手 15s 自动消失 */
export function setAgentLocalActivity(tool: string, page?: string | null, tone?: number | null, actor?: string | null) {
  const t = Number(tone);
  _localActivity.value = {
    tool: String(tool || '操作'),
    page: page ? String(page) : null,
    tone: Number.isFinite(t) && t > 0 ? t : null,
    actor: String(actor || '') || null,
    at: Date.now(),
  };
  if (_localTimer) clearTimeout(_localTimer);
  _localTimer = setTimeout(() => { _localActivity.value = null; _localTimer = null; }, LOCAL_ACTIVITY_TTL_MS);
}

/**
 * 名册里**那一位**助手当前的接管色档（与对话头横幅同一档）。
 * 多人同时在接管（用户 2026-10-22）⇒ 必须按 agentId 查，不许「取第一个在接管的」：
 * 那样两个人同时动手时，后一位的环会亮成前一位的颜色。
 * agentId 为空（旧后端/匿名调用）就返回 null —— 宁可不染色，也不染色染到别人身上。
 * 动态引入 store：本模块被节点注册表吃进，静态引入会把 store 拖进不需要它的包。
 */
export async function takeoverToneOf(agentId?: string | null): Promise<number | null> {
  const key = String(agentId || '');
  if (!key) return null;
  const { useAgentStore } = await import('./agent.ts');
  const one = (useAgentStore().agents || []).find((a) => String((a as { id?: unknown }).id || '') === key) as
    { takeover?: { active?: boolean; tone?: number } } | undefined;
  if (one?.takeover?.active !== true) return null;
  const t = Number(one.takeover?.tone);
  return Number.isFinite(t) && t > 0 ? t : null;
}

/** 整备清除（应用卸载时用） */
export function clearAgentLocalActivity() {
  if (_localTimer) { clearTimeout(_localTimer); _localTimer = null; }
  _localActivity.value = null;
}
