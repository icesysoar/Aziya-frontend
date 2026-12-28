// @ts-nocheck
// platform-09: JS→TS 迁移期标注（原 .js，类型化随后续卡渐进补齐）
/**
 * port-types.ts — Houdini 风格强类型端口系统（vue-flow 版）。
 * 本文件的 PORT_TYPES 字面量就是唯一真相源；唯一例外是 ComfyUI 七类，
 * 它们由 engines/comfyui-port-types.ts 的 registerComfyPortTypes() 在启动时注入同一张表
 * ⇒ **任何静态扫本文件的审计都要把那份并进来**（门禁 R10 已这么做）。
 * 三层机制：① 颜色 —— 每类 color 写 var(--an-type-datatype-类型名小写)，取色统一经 getPortColor()，
 *    查不到降级 unknown 兜底色；② 兼容 —— checkCompatible(srcType, dstType)；
 * ③ 形状 getPortShape，域惯例成文如下，**新增类型先对号，别另起语义**：
 *    rect 文档与结构体 / circle ID 与数值（含 MODEL·CLIP·VAE 这类装载器）/ diamond 裁决·状态·打分。
 * 兼容性五条：exact_match 同型相连 · cast_allowed 源类型 cast_to 含目标 · string_sink 与 data_sink 收任何类型 ·
 * api_strict 只收同型（靠 cast_to 不含 STRING 实现）。
 */

// ─── 端口类型注册表 (本文件即唯一真相源; comfy 7 类由 engines/ 运行期注入) ───
// 颜色一律引用 CSS token (--an-type-datatype-<小写类型名>), 由主题层驱动,
// 取消硬编码 hex (ui-10)。getPortColor() 返回 token 引用, 消费方经
// CSS 变量解析随主题即时换肤。
export const PORT_TYPES = {
  Expression:   { family: 'V',  color: 'var(--an-type-datatype-expression)', shape: 'rect',    castTo: ['STRING', 'JSON'] },
  Settings:     { family: 'V',  color: 'var(--an-type-datatype-settings)',  shape: 'rect',    castTo: ['STRING', 'JSON'] },
  SimID:        { family: 'R',  color: 'var(--an-type-datatype-simid)',     shape: 'circle',  castTo: ['STRING'] },
  AlphaID:      { family: 'R',  color: 'var(--an-type-datatype-alphaid)',   shape: 'circle',  castTo: ['STRING'] },
  AlphaDetail:  { family: 'V',  color: 'var(--an-type-datatype-alphadetail)', shape: 'rect',  castTo: ['STRING', 'JSON'] },
  SimResult:    { family: 'V',  color: 'var(--an-type-datatype-simresult)', shape: 'rect',    castTo: ['STRING', 'JSON'] },
  Bool:         { family: 'S',  color: 'var(--an-type-datatype-bool)',      shape: 'diamond', castTo: ['STRING'] },
  JSON:         { family: 'K',  color: 'var(--an-type-datatype-json)',      shape: 'rect',    castTo: ['STRING'] },
  API_GET:      { family: 'V',  color: 'var(--an-type-datatype-api_get)',   shape: 'rect',    castTo: ['STRING', 'JSON'] },
  API_POST:     { family: 'V',  color: 'var(--an-type-datatype-api_post)',  shape: 'rect',    castTo: ['STRING', 'JSON'] },
  API_PATCH:    { family: 'V',  color: 'var(--an-type-datatype-api_patch)', shape: 'rect',    castTo: ['STRING', 'JSON'] },
  API_DELETE:   { family: 'V',  color: 'var(--an-type-datatype-api_delete)', shape: 'rect',   castTo: ['STRING', 'JSON'] },
  API_OPTIONS:  { family: 'V',  color: 'var(--an-type-datatype-api_options)', shape: 'rect',  castTo: ['STRING', 'JSON'] },
  DATA:         { family: 'K',  color: 'var(--an-type-datatype-data)',      shape: 'rect',    castTo: ['STRING', 'JSON'] },
  STRING:       { family: 'K',  color: 'var(--an-type-datatype-string)',    shape: 'rect',    castTo: ['JSON', 'DATA'] },
  // MS-11 nodes-68: 验证域端口类型 —— Verify* 家族互不隐式转（castTo 只含 STRING/JSON，
  // 防「断言证据当门禁结论连」「报告当证据连」；GateVerdict 菱形 = PASS/WARN/FAIL 三态裁决,
  // TrustScore 圆形 = 0-100 数值分。消费方: nodes/verify-run / verify-assert 及 MS-11 后续卡）
  VerifyEvidence: { family: 'V',  color: 'var(--an-type-datatype-verifyevidence)', shape: 'rect',    castTo: ['STRING', 'JSON'] },
  GateVerdict:    { family: 'S',  color: 'var(--an-type-datatype-gateverdict)',    shape: 'diamond', castTo: ['STRING'] },
  TrustScore:     { family: 'S',  color: 'var(--an-type-datatype-trustscore)',     shape: 'circle',  castTo: ['STRING'] },
  VerifyReport:   { family: 'V',  color: 'var(--an-type-datatype-verifyreport)',   shape: 'rect',    castTo: ['STRING', 'JSON'] },
  // MS-10 nodes-70: 知识域端口类型 —— Kb* 家族互不隐式转（castTo 只含 STRING/JSON，
  // 防「片段当卡片连」「评分结果当文档连」；消费方: kb.source/kb.extract 骨架与摄入链，
  // 卡②compile 与卡③search 续用 KbCard/KbQuery/KbHits）。数据语义:
  //   KbDoc=整篇文档(frontmatter+body) / KbFragment=拆段片段 / KbScored=带11维分片段
  //   KbCard=compile成品卡 / KbQuery=检索查询 / KbHits=命中集
  KbDoc:      { family: 'V',  color: 'var(--an-type-datatype-kbdoc)',      shape: 'rect',    castTo: ['STRING', 'JSON'] },
  KbFragment: { family: 'V',  color: 'var(--an-type-datatype-kbfragment)', shape: 'rect',    castTo: ['STRING', 'JSON'] },
  KbScored:   { family: 'S',  color: 'var(--an-type-datatype-kbscored)',   shape: 'diamond', castTo: ['STRING', 'JSON'] },
  KbCard:     { family: 'V',  color: 'var(--an-type-datatype-kbcard)',     shape: 'circle',  castTo: ['STRING', 'JSON'] },
  KbQuery:    { family: 'V',  color: 'var(--an-type-datatype-kbquery)',    shape: 'rect',    castTo: ['STRING', 'JSON'] },
  // （用户 2026-10-21）：知识库板块串联的线上形状 = **文档引用**（库相对路径
  // 'folder/name.md'），不是整篇 KbDoc —— 四块视图板（文件列表/阅读器/图谱/Base 视图）
  // 之间传的是"看哪一篇"的指针，传输与回放都轻。castTo STRING/JSON：引用本来就是字符串，
  // 也允许被通用文本口消费（白板落 `[[双链]]` 卡）。判据（解析/组装/沿边投递）= src/lib/kb-wire.ts 一份。
  KbDocRef:   { family: 'R',  color: 'var(--an-type-datatype-kbdocref)',   shape: 'circle',  castTo: ['STRING', 'JSON'] },
  KbHits:     { family: 'V',  color: 'var(--an-type-datatype-kbhits)',     shape: 'rect',    castTo: ['STRING', 'JSON'] },
  // MS-12 nodes-72: 小说域端口类型 —— Novel* 家族互不隐式转（castTo 只含 STRING/JSON，
  // 防「门检报告当正文连进 memory」「STATE 快照当章纲连」）。形状语义沿用旧树:
  //   NovelPlan=章纲 chapter_plan / NovelDraft=正文 draft / NovelReport=一致性分诊报告(菱形=三态裁决)
  //   NovelFinal=定稿 / NovelState=STATE 四不变量快照(circle=可变单例) / StyleRef=文风模板引用
  NovelPlan:   { family: 'V',  color: 'var(--an-type-datatype-novelplan)',   shape: 'rect',    castTo: ['STRING', 'JSON'] },
  NovelDraft:  { family: 'V',  color: 'var(--an-type-datatype-noveldraft)',  shape: 'rect',    castTo: ['STRING', 'JSON'] },
  NovelReport: { family: 'S',  color: 'var(--an-type-datatype-novelreport)', shape: 'diamond', castTo: ['STRING', 'JSON'] },
  NovelFinal:  { family: 'V',  color: 'var(--an-type-datatype-novelfinal)',  shape: 'rect',    castTo: ['STRING', 'JSON'] },
  NovelState:  { family: 'V',  color: 'var(--an-type-datatype-novelstate)',  shape: 'circle',  castTo: ['STRING', 'JSON'] },
  StyleRef:    { family: 'R',  color: 'var(--an-type-datatype-styleref)',    shape: 'circle',  castTo: ['STRING', 'JSON'] },
  // T5 具名业务类型：wq.alpha = WQ 因子记录（TypedCarrier, schemaRef='wq.alpha'）。
  // 形状沿用 rect（文档与结构体），族 V（载荷）；castTo 只放行 JSON（可序列化落盘），
  // 不隐式转 STRING 文本口 —— 具名业务类型须同型直连或显式转换。
  'wq.alpha':  { family: 'V',  color: 'var(--an-type-datatype-wq.alpha)', shape: 'rect',    castTo: ['JSON'] },
  // P2 具名业务类型（WQ 工作流端口语义）：同族同形（rect/V），castTo 只放 JSON（可序列化落盘/写文件），
  // 不隐式转 STRING/DATA —— 连线闸 portTypeCheck 严格判：同型直连或显式 cast 到 JSON。
  //   wq.cells       目标格/禁投格清单（pyramid target_cells/blocked → strategy/scope/data-source/submit）
  //   wq.datasets    候选数据集清单（data-source → scope）
  //   wq.hits        库内命中候选（vault → strategy/scope）
  //   wq.decision    路线裁定（strategy → scope/data-source/digging/memory）
  //   wq.fields      字段清单（scope → hypothesis）；wq.exclude 排除清单（scope → memory）
  //   wq.exprs       表达式清单（hypothesis → launcher）
  //   wq.launchBatch 待测批次（launcher → digging）
  //   wq.alphas      因子记录批次（digging → gate → harden/repair/alphas-db/memory）
  //   wq.submitResult 提交结果清单（submit → memory）
  'wq.cells':        { family: 'V', color: 'var(--an-type-datatype-wq.cells)',        shape: 'rect', castTo: ['JSON'] },
  'wq.datasets':     { family: 'V', color: 'var(--an-type-datatype-wq.datasets)',     shape: 'rect', castTo: ['JSON'] },
  'wq.hits':         { family: 'V', color: 'var(--an-type-datatype-wq.hits)',         shape: 'rect', castTo: ['JSON'] },
  'wq.decision':     { family: 'V', color: 'var(--an-type-datatype-wq.decision)',     shape: 'rect', castTo: ['JSON'] },
  'wq.fields':       { family: 'V', color: 'var(--an-type-datatype-wq.fields)',       shape: 'rect', castTo: ['JSON'] },
  'wq.exclude':      { family: 'V', color: 'var(--an-type-datatype-wq.exclude)',      shape: 'rect', castTo: ['JSON'] },
  'wq.exprs':        { family: 'V', color: 'var(--an-type-datatype-wq.exprs)',        shape: 'rect', castTo: ['JSON'] },
  'wq.launchBatch':  { family: 'V', color: 'var(--an-type-datatype-wq.launchBatch)',  shape: 'rect', castTo: ['JSON'] },
  'wq.alphas':       { family: 'V', color: 'var(--an-type-datatype-wq.alphas)',       shape: 'rect', castTo: ['JSON'] },
  'wq.submitResult': { family: 'V', color: 'var(--an-type-datatype-wq.submitResult)', shape: 'rect', castTo: ['JSON'] },
  // P2-B 未连线端口补全（语义经用户 2026-12-28 确认）：
  //   wq.state        节点/引擎状态快照（strategy/data-source/vault/pyramid 的 state_in、memory.state）
  //   wq.matrix       点亮矩阵与配额预算（pyramid 的 matrix 入/出、matrix_meta/cell_quotas/budget）
  //   wq.pool         库内候选池（vault 的 pool、candidates）
  //   wq.lessons      经验与反馈（hypothesis 的 feedback/prior_art/memory_lessons、memory 的 lessons/lessons_structured）
  //   wq.batchLedger  批次账本/统计/水位（launcher 的 packets/launch_stats/rejected/pending/ledger/watermark）
  //   wq.variants     修复变体批次（repair.variants）
  'wq.state':        { family: 'V', color: 'var(--an-type-datatype-wq.state)',        shape: 'rect', castTo: ['JSON'] },
  'wq.matrix':       { family: 'V', color: 'var(--an-type-datatype-wq.matrix)',       shape: 'rect', castTo: ['JSON'] },
  'wq.pool':         { family: 'V', color: 'var(--an-type-datatype-wq.pool)',         shape: 'rect', castTo: ['JSON'] },
  'wq.lessons':      { family: 'V', color: 'var(--an-type-datatype-wq.lessons)',      shape: 'rect', castTo: ['JSON'] },
  'wq.batchLedger':  { family: 'V', color: 'var(--an-type-datatype-wq.batchLedger)',  shape: 'rect', castTo: ['JSON'] },
  'wq.variants':     { family: 'V', color: 'var(--an-type-datatype-wq.variants)',     shape: 'rect', castTo: ['JSON'] },
  // T06 聊天域具名端口类型（chat.message / chat.session / chat.context）：与 wq.* 同纪律 ——
  // V 族 / rect / castTo 只放 JSON（可序列化落盘），不隐式转 STRING/DATA；连线闸 portTypeCheck
  // 严格判：同型直连或显式 cast 到 JSON。Schema 口径在 src/schema-chat.ts（chat.session=core-data-io
  // accepted 分支 / chat.message=chat-queue-store QueuedChatMessage+chat-stats StatMessage /
  // chat.context=chat-governance-policy 准入与入账事实）；聊天节点边界的载体包装在
  // node-packages/chat/core/chat-typed-boundary.ts。聚合接线（哪些节点端口真正改挂这些类型）
  // 是后续票（T09）的事，本票只立类型与判据。
  'chat.message': { family: 'V', color: 'var(--an-type-datatype-chat.message)', shape: 'rect', castTo: ['JSON'] },
  'chat.session': { family: 'V', color: 'var(--an-type-datatype-chat.session)', shape: 'rect', castTo: ['JSON'] },
  'chat.context': { family: 'V', color: 'var(--an-type-datatype-chat.context)', shape: 'rect', castTo: ['JSON'] },
};

// ─── 区域枚举与跨区连接规则 (Z3 区域化端口协议) ──────────────────────────
export const ZONES = ['main', 'top', 'left', 'right', 'bottom', 'overlay'];
const ZONE_SET = new Set(ZONES);

// 跨区连接规则表 (可配置)。键 "srcZone>dstZone", 值为是否允许。
// 规则 (初版):
//   - 同 zone                          → 允许
//   - overlay → main                   → 允许 (浮窗注入主区)
//   - main → top/left/right/bottom     → 允许 (主内容喂给栏位)
//   - top/left/right/bottom → overlay  → 拒绝
//   - 其余跨区默认拒绝
const ZONE_RULES = {
  'main>main': true,
  'top>top': true,
  'left>left': true,
  'right>right': true,
  'bottom>bottom': true,
  'overlay>overlay': true,
  'overlay>main': true,
  'main>top': true,
  'main>left': true,
  'main>right': true,
  'main>bottom': true,
  // nodes-11: 板块节点连线放行 —— 板块端口(zone=bottom/right/left/top)可连到 main 区逻辑节点
  // (输入栏/侧栏/对话栏等板块输出可连到 LLM/HTTP 等 main 区数据节点)
  'bottom>main': true,
  'left>main': true,
  'right>main': true,
  'top>main': true,
  // ui 十九轮 (测试员 ui-63 根因 #1): 规范「顶部=输入、底部=输出」下, 任意数据流连线都是
  // **源输出(bottom) → 目标输入(top)**。原 ZONE_RULES 缺此放行 → 首载因 portMeta 未就绪
  // (zone 回落 main) 侥幸通过, 一旦 nodes 引用被替换触发 Vue Flow 重校验, 8 条边被判非法
  // 丢到只剩 2 条 (用户「自动布局/拖节点后连线全断」真凶)。规范方向 = 一律放行。
  'bottom>top': true,
  'bottom>left': true,
  'bottom>right': true,
  'left>top': true,
  'right>top': true,
  'top>bottom': true,
};

// 被拒时的中文原因 (用于 toast 文案), 缺省走通用模板
const ZONE_REJECT_REASON = {
  'top>overlay': '顶栏(top) 不能连到浮窗(overlay)',
  'left>overlay': '左侧栏(left) 不能连到浮窗(overlay)',
  'right>overlay': '右侧栏(right) 不能连到浮窗(overlay)',
  'bottom>overlay': '底部(bottom) 不能连到浮窗(overlay)',
};

/**
 * 检查跨区连接是否允许
 * @param {string} srcZone 源端口 zone
 * @param {string} dstZone 目标端口 zone
 * @returns {{ ok: boolean, reason?: string }}
 */
function checkZoneCompatible(srcZone, dstZone) {
  const s = ZONE_SET.has(srcZone) ? srcZone : 'main';
  const d = ZONE_SET.has(dstZone) ? dstZone : 'main';
  if (s === d) return { ok: true };
  if (ZONE_RULES[s + '>' + d] === true) return { ok: true };
  const reason = ZONE_REJECT_REASON[s + '>' + d] || `不允许从 ${s} 区连接到 ${d} 区`;
  return { ok: false, reason };
}

// ─── 类型兼容性检查 ─────────────────────────────────────────────────────
import { logger } from './core-logger.ts';
// 接线标准（2026-11-21 goal）：老式 def 的类型判据复用 ui-types 同一张别名表（isWidgetableInputType）
import { uiTypeOf } from './ui-types.ts';
// 零依赖叶子：ComfyUI 那 15 型的族表（注入之前也要答得出，见该文件头注）
import { comfyFamilyOf } from './node-port-family-comfy.ts';
/**
 * 检查源端口类型是否可连接到目标端口类型
 * @param {string} srcType 源端口类型 (输出端口)
 * @param {string} dstType 目标端口类型 (输入端口)
 * @returns {boolean} 是否允许连接
 */
export function checkCompatible(srcType, dstType) {
  if (!srcType || !dstType) return true;           // 未知类型, 放行
  if (srcType === dstType) return true;             // exact match
  const srcDef = PORT_TYPES[srcType];
  // nodes-49 V1 收紧: 删除 string_sink/data_sink 无条件放行（审计证实为死分支——
  // 所有已注册类型的 castTo 已含 STRING/DATA, 行为零变化）; 未知源类型一律 false,
  // 其 STRING/DATA 连线由 checkSinkGeneric 泛型声明通道接管（显式声明制闭环）。
  if (!srcDef) return false;
  if (srcDef.castTo.indexOf(dstType) >= 0) return true;  // cast_allowed
  return false;                                     // mismatch
}

/**
 * T5 具名端口类型兼容检查（带拒绝原因的结构化判据）：
 * 同类型通；目标类型已注册且命中源类型 castTo 规则时通；其余拒绝并给出 reason。
 * 不改变既有 checkCompatible 行为（后者是拖拽/渲染侧的历史判据）。
 * @param {string} srcType 源端口类型 (输出端口)
 * @param {string} dstType 目标端口类型 (输入端口)
 * @returns {{ ok: boolean, reason?: string }}
 */
export function portTypeCheck(srcType, dstType) {
  const src = typeof srcType === 'string' ? srcType : '';
  const dst = typeof dstType === 'string' ? dstType : '';
  if (!src || !dst) {
    return { ok: false, reason: `端口类型缺失: ${src || '(空)'} → ${dst || '(空)'}` };
  }
  if (src === dst) return { ok: true };
  const srcDef = PORT_TYPES[src];
  if (!srcDef) return { ok: false, reason: `未知源端口类型: ${src} → ${dst}` };
  const dstDef = PORT_TYPES[dst];
  if (!dstDef) return { ok: false, reason: `未知目标端口类型: ${src} → ${dst}` };
  if (Array.isArray(srcDef.castTo) && srcDef.castTo.indexOf(dst) >= 0) return { ok: true };
  return { ok: false, reason: `端口类型不兼容: ${src} → ${dst}` };
}

/**
 * 具名业务类型判定：带域命名空间（`域.名`，如 wq.alpha）且已在 PORT_TYPES 登记。
 * 这类类型不走 STRING/DATA sink 泛型默认通道（那会把它悄悄当文本吃掉），
 * 只认 portTypeCheck：同型直连或源类型 castTo 显式列出。
 */
export function isNamedPortType(type) {
  return typeof type === 'string' && type.indexOf('.') > 0 && !!PORT_TYPES[type];
}

/** 具名业务类型的连线判据：portTypeCheck + 可读的「只可直连」清单 */
function namedPortTypeVerdict(srcType, dstType) {
  const r = portTypeCheck(srcType, dstType);
  if (r.ok) return { ok: true };
  const srcDef = PORT_TYPES[srcType];
  const allowed = srcDef && Array.isArray(srcDef.castTo) ? [srcType, ...srcDef.castTo] : [];
  const hint = allowed.length ? `（${srcType} 只可直连 ${allowed.join(' / ')}）` : '';
  return { ok: false, reason: `${r.reason || `端口类型不兼容: ${srcType} → ${dstType}`}${hint}` };
}

/**
 * ui 四轮 (2026-09-15 用户「连接错误应该报红色」): 既有边类型不匹配检测（纯函数）。
 * 从 handle id 解析类型（"type:端口名:类型" 第三段; "widget:*"/无类型句柄返回 null 放行）,
 * 用 checkCompatible 判 src→dst 是否合法。供 styledEdges 渲染红色虚线警示,
 * 与拖拽时 alphaIsValidConnection(checkConnectionRules) 同一类型规则, 双闸一致。
 * @returns {boolean} true = 类型不匹配（应红报）
 */
export function isEdgeTypeMismatch(sourceHandle, targetHandle) {
  const parse = (h) => {
    if (typeof h !== 'string' || h.indexOf('type:') !== 0) return null;
    const seg = h.split(':');
    return seg.length >= 3 ? seg[2] : null;
  };
  const srcType = parse(sourceHandle);
  const dstType = parse(targetHandle);
  if (!srcType || !dstType) return false;          // 无法解析 → 不判红 (归一层负责修复)
  return !checkCompatible(srcType, dstType);
}

// ─── 颜色查询 ───────────────────────────────────────────────────────────
/**
 * 获取端口类型对应的颜色
 * @param {string} typeId 端口类型 ID
 * @returns {string} CSS 颜色值
 */
export function getPortColor(typeId) {
  const def = PORT_TYPES[typeId];
  return def ? def.color : 'var(--an-type-datatype-unknown)';
}

/**
 * 把手 id → 该端口的数据类型色（Houdini 标准：线按流过的数据类型上色，与端口点同一套色表）。
 * 仅 `type:` 前缀的把手能解析出类型；`widget:` / 裸 id 解析不出 ⇒ 回 null（调用方回退到节点色）。
 * 与 getPortColor 同一真相源（PORT_TYPES），不另起第二份色表（硬规则 2）。
 * @param {string} handleId 把手 id（type:名:TYPE / type:TYPE / widget:… / 裸名）
 * @returns {string|null} CSS 颜色 token，解析不出返回 null
 */
export function portColorOfHandle(handleId) {
  if (!handleId || typeof handleId !== 'string') return null;
  if (handleId.indexOf('type:') !== 0) return null;
  const seg = handleId.split(':');
  const type = seg.length >= 3 ? seg[2] : seg[1];
  if (!type) return null;
  return PORT_TYPES[type] ? PORT_TYPES[type].color : null;
}

// ─── 形状查询 ───────────────────────────────────────────────────────────
/**
 * 获取端口类型对应的形状
 * @param {string} typeId 端口类型 ID
 * @returns {string} 'rect' | 'circle' | 'diamond'
 */
export function getPortShape(typeId) {
  const def = PORT_TYPES[typeId];
  return def ? def.shape : 'rect';
}

// ─── 四族（接口封顶的唯一依据） ──────────────────────────────────────────
/**
 * 壳上的接口**按族合并**：用到几种族摆几颗点，封顶 4（同族多路走二级扇形分派属性；
 * 单节点单族最多 20 口，分点摆不下 —— 读数 .tmp/port-family-review/fan-capacity.cjs）。
 * ⚠ 族**必填**：每个 PORT_TYPES / COMFY_PORT_META 条目都要写 `family`；familyOf() 的 'V'
 * 只是运行时兜底，漏写由门禁 R10 判红（shape 反推族已废：circle 实测同现 {R,S,V}，7 型会推错）。
 * ⚠ 族与形状是两条独立轴，不许互相"对齐"（2026-11-02 教训）：shape=什么种类，family=能不能连。
 * 8 个"族↔shape 错位"型是有意惯例不是错误（LATENT/CONDITIONING/NOISE/SAMPLER/SIGMAS=diamond、
 * NovelState/TrustScore/KbCard=circle，后两把被 verify-nodes/kb-nodes 的 getPortShape 断言钉着）；
 * 改齐会撞坏那两把锁并压扁两维信息；防的反向事（拿 shape 反推 family）已由 R10 + port-family-required.test.ts ④ 堵死。
 */
export const PORT_FAMILIES = {
  V: { label: '值',   meaning: '载荷：被消费、转换、传递' },
  R: { label: '引用', meaning: '句柄：带身份，须经 Resolve/Load 才成载荷' },
  S: { label: '信号', meaning: '标量裁决/评分：用于分支控制' },
  K: { label: '槽',   meaning: '通用汇聚口：任何族都能倒进来' },
}
export const PORT_FAMILY_KEYS = ['V', 'R', 'S', 'K'] as const
/** 四族的取值域（本文件是端口表的真相源，类型也住这里；comfy 那份借用同一个名字） */
export type PortFamily = (typeof PORT_FAMILY_KEYS)[number]

/**
 * 取某个端口类型属于哪一族。
 * @param {string} typeId 端口类型 ID
 * @returns {string} 'V' | 'R' | 'S' | 'K'
 */
export function familyOf(typeId) {
  const def = PORT_TYPES[typeId];
  if (def && def.family) return def.family;
  // 注入之前也算得对：ComfyUI 那 15 型是运行期才并进 PORT_TYPES 的，
  // 只查主表会让 MODEL/CLIP/VAE 在静态视角下全落到 'V'（单测、后端、首帧渲染都中招）。
  return comfyFamilyOf(typeId) || 'V';
}

/**
 * 按**族键**取中文标签（给已经有族、没有具体型的场合用：族点、图例、分组标题）。
 * 与下面那条 familyLabel 分开是有原因的：familyLabel 吃的是端口类型 id，
 * 拿 'V' 喂它也会回"值"，但那是走两层兜底撞出来的（查表落空 → comfyFamilyOf 落空 →
 * 回 'V' → 再查族表）—— 巧合不该被当接口用，改任一层兜底它就断。
 */
export function familyKeyLabel(fam) {
  return (PORT_FAMILIES[fam] && PORT_FAMILIES[fam].label) || String(fam || '');
}

/** 这一族的中文名（界面上那颗点旁边写的字，以及拒因文案都取这一份，不另写第二份） */
function familyLabel(typeId) {
  return familyKeyLabel(familyOf(typeId));
}

// 每族的代表型：按 PORT_TYPES 声明序取该族第一个**静态在册**的型（不硬写四个名字 ——
// 有人改名或调序时，写死的那一份会静默指空，而这里取到的仍然是同族另一个型、同一支色）。
const FAMILY_ANCHOR_TYPE = (() => {
  const anchor = {};
  for (const t of Object.keys(PORT_TYPES)) {
    const f = PORT_TYPES[t].family;
    if (f && !anchor[f]) anchor[f] = t;
  }
  return anchor;
})();

/**
 * 取一整族的颜色（给"没有具体口"的地方用：族点、图例、拒因文案）。
 * ★ 不另立 --an-family-* 四支 token：那是把同一颜色定义两遍，改色必有一处先漂。
 *   同族各口的色已被 R10b 量成 intra ΔE=0（硬墙），"任取一族里一个型"必然与全族同色，
 *   这一份就仍是唯一那一处定义。
 * ★ 也不能写成"取这一族第一个口的 getPortColor"：ComfyUI 节点的 widget 口 INT/NUMBER/BOOLEAN
 *   三者都不在那两张型表里（2026-11-03 现量），getPortColor 对它们回兜底灰 —— 最常见那类节点的
 *   族点会全画成兜底色（widget 口在画布上也是灰，那是另一件事，不在此顺手改全局色）。
 * @param {string} fam 'V' | 'R' | 'S' | 'K'
 */
export function familyColor(fam) {
  const anchor = FAMILY_ANCHOR_TYPE[fam];
  return anchor ? getPortColor(anchor) : 'var(--an-type-datatype-unknown)';
}

// ─── 端口颜色在哪里改 ───────────────────────────────────────────────────
// 颜色只有一个真相源: PORT_TYPES[].color 写的 var(--an-type-datatype-<小写类型>) 指向的
// CSS token (定义见 styles/alpha-design-tokens.css 暗/亮双档)。
// 曾经这里还有个 registerCssVariables()，把 --color-datatype-{TYPE} 写到 :root 上 ——
// 全仓无任何一处读它 (2026-09-25 实测: 唯一命中就是它自己)，改色改那个函数等于什么都没改，
// 故删。新增端口类型时: PORT_TYPES 加一行 + 补一个同名 token，两头由门禁 R10 双向核对。

// ─── vue-flow 连接校验回调 ──────────────────────────────────────────────
/**
 * 适配 vue-flow 的 isValidConnection 参数
 * vue-flow 传入 { source, target, sourceHandle, targetHandle } 以及 nodes 数组
 * 这里返回 boolean 表示是否允许连接
 *
 * Handle id 格式:
 *   - "type:端口类型名"     主端口 (如 "type:Expression")
 *   - "widget:端口名"       widget input slot (与主端口同类型, 通过节点定义查询)
 *   - null/其他             默认 STRING
 *
 * 用法: <VueFlow :is-valid-connection="isValidConnection" />
 *
 * @param {Object} params { source, target, sourceHandle, targetHandle }
 * @param {Object} ctx VueFlow 内部上下文, 含 getEdges/getNodes 等
 * @returns {boolean}
 */
export function isValidConnection(params, ctx, onInvalid) {
  const srcType = parseHandleType(params.sourceHandle);
  const dstType = parseHandleType(params.targetHandle);
  const ok = checkCompatible(srcType, dstType);
  // 类型不匹配: 直接拒绝
  if (!ok) {
    logger.info('Alpha.PortTypes', '拒绝连接:', srcType, '→', dstType);
    if (typeof onInvalid === 'function') onInvalid(srcType, dstType, params);
    return false;
  }
  // Z3.3: zone 跨区校验 (类型已通过后才校 zone)
  const nodes = (ctx && typeof ctx.getNodes === 'function') ? ctx.getNodes() : [];
  const srcNode = nodes.find(n => n.id === params.source);
  const dstNode = nodes.find(n => n.id === params.target);
  const srcZone = zoneOfHandle(srcNode, params.sourceHandle);
  const dstZone = zoneOfHandle(dstNode, params.targetHandle);
  const zr = checkZoneCompatible(srcZone, dstZone);
  if (!zr.ok) {
    logger.info('Alpha.PortTypes', '拒绝跨区连接:', srcZone, '→', dstZone, zr.reason);
    if (typeof onInvalid === 'function') onInvalid(srcType, dstType, params, zr.reason);
    return false;
  }
  return true;
}

// 由节点 + handle id 解析端口所属 zone (供跨区连接校验)
function zoneOfHandle(node, handleId) {
  if (!handleId || typeof handleId !== 'string') return 'main';
  if (handleId.startsWith('widget:')) return 'main'; // widget input slot 视为 main
  if (handleId.startsWith('type:')) {
    const portName = handleId.split(':')[1];
    const pm = node && node.data && node.data.portMeta;
    if (pm && portName && pm[portName]) return pm[portName];
  }
  return 'main';
}

/**
 * 从 Handle id 解析端口类型
 * Handle id 格式 (与 node-registry createHandle 约定一致):
 *   - "type:端口名:端口类型"  新格式, 类型在第三段 (如 type:user_prompt:STRING)
 *   - "type:端口类型"         旧格式兼容, 类型在第二段
 *   - "widget:端口名"         widget input slot, 默认按 STRING 处理 (widget 值都是字符串)
 *   - null/其他               默认 STRING
 * @param {string|null} handleId
 * @returns {string} 端口类型名, 默认 'STRING'
 */
function parseHandleType(handleId) {
  if (!handleId || typeof handleId !== 'string') return 'STRING';
  if (handleId.startsWith('type:')) {
    const parts = handleId.split(':');
    if (parts.length >= 3) return parts[2] || 'STRING';  // 新格式: type:name:TYPE
    return parts[1] || 'STRING';                          // 旧格式: type:TYPE
  }
  // widget:前缀 — widget input slot, 默认按 STRING 处理 (widget 值都是字符串)
  // 如需更严格的类型检查, 可在此查询节点定义
  if (handleId.startsWith('widget:')) {
    return 'STRING';
  }
  return 'STRING';
}

// ─── nodes-27: handle id 归一与边修复 (连线端点对位数据层) ────────────────
// 背景 (用户 2026-09-08 反馈 2a「连线乱接穿节点中心」): vue-flow 渲染边时按
// edge.sourceHandle/targetHandle 在节点 handleBounds 里查找同 id 的把手,
// 找不到就把端点画到节点中心。以下情况会产生失配:
//   ① 蓝图容器旧渲染用两段格式 "type:TYPE" (与全仓三段 "type:名:TYPE" 不一致);
//   ② 折叠容器曾把 handle id 换成 "_collapsed_in/out", 边数据仍指向展开态端口;
//   ③ 早期存档/模板里的边 handle id 是旧两段格式或已被改名/错接的端口名。
// 归一策略: 以「节点当前应渲染的合法 handle 集合」为真相源, 把失配 id 修复为
// 集合内的真实把手 (同名端口 > 同类型端口 > widget 槽), 修不了保留原值不乱改。

/**
 * 把手 id → 端口名（**引擎的取键口径**：collectInputs 用它决定 `inputs` 的键）。
 * 住在本文件而不是 execution-engine 里，是因为容器递归执行（subgraph-run.ts）也要问同一件事
 * 「这根把手对应哪个端口」—— 让它 import 引擎就成了引擎↔递归的循环依赖，
 * 而让它自己再写一份解析就是第二份判据（壳端口与内部端口两处各猜一次键名，
 * 表现是「界面上接好了而执行器读不到」，本仓这一族已经付过太多次学费）。
 *
 * 与同文件 `handlePortNameOf` **刻意不同**，不要合并：那一份只在「数一个把手上有几条线」时
 * 用，裸 id（非 type:/widget: 前缀）在它眼里不是端口 ⇒ 返回 ''；本份是引擎取键，
 * 裸 id 就是键本身（容器壳端口的 id 常常就是裸名，参数提升那条路 mint 的就是 widgetKey）。
 */
export function parsePortName(handleId) {
  if (!handleId || typeof handleId !== 'string') return '';
  if (handleId.startsWith('widget:')) {
    return handleId.slice('widget:'.length).split(':')[0];
  }
  const parts = handleId.split(':');
  // 新格式 type:name:TYPE → name
  if (parts.length >= 3) return parts[1] || '';
  // 旧格式 type:TYPE → TYPE
  if (parts.length === 2) return parts[1] || '';
  return handleId;
}

/**
 * 统一三段格式 handle id 出口 (与 node-registry createHandle 约定一致)
 * @param {string} name 端口名
 * @param {string} type 端口类型 (缺省 STRING)
 * @returns {string} "type:端口名:端口类型"
 */
export function portHandleId(name, type) {
  return 'type:' + String(name || '') + ':' + String(type || 'STRING');}

/**
 * 推导某节点当前应渲染的全部合法 handle id 集合
 * (与 node-registry createNodeComponent / BlueprintContainerNode 的渲染规则同源:
 *  普通节点 = def 端口推导; 实例容器 data.subgraph = 端口 id; 蓝图容器 data.blueprintId = 三段格式)
 * @param {Object} node vue-flow 节点实例
 * @param {Function} getNodeDef nodeType → 节点定义 (node-registry.getNodeDef)
 * @returns {Set<string>} 合法 handle id 集合 (无定义/无端口时为空集)
 */
/**
 * 该输入条目要不要长把手 —— 与 node-registry 的把手生成**共用同一判据**（否则本文件
 * 发出的 handle id 集合会比真实把手大，指向已消失把手的旧边被误判「已合法」而不去修，
 * 正是 ui-57「线接在文字上」那一族的成因）。
 *
 * 能力包节点: 只认 canvas.ports 声明过的端口（zones 由 capabilityToNodeDef 仅从端口写入）
 * ⇒ 配置项 (model / temperature / show_* …) 渲染控件但不占接口。
 * 老式后端定义 (无 zones 字段): 维持原行为，每个输入条目都有把手。
 */
export function defShowsInputHandle(nodeDef: any, portName: string): boolean {
  if (!nodeDef || !Object.prototype.hasOwnProperty.call(nodeDef, 'zones')) return true;
  const z = nodeDef.zones;
  return !!z && Object.prototype.hasOwnProperty.call(z, portName);
}

export function collectNodeHandleIds(node, getNodeDef) {
  const ids = new Set();
  if (!node) return ids;
  const data = node.data || {};
  // 容器节点: 端口列表在 data.inputs / data.outputs (实例容器 handle id=端口 id; 蓝图容器=三段格式)
  if (data.subgraph || data.blueprintId) {
    const typeOf = (p) => p && (p.type || 'STRING');
    for (const p of (data.inputs || [])) {
      const n = p && (p.name || p.id);
      if (!n) continue;
      ids.add(data.subgraph ? String(p.id ?? p.name) : portHandleId(n, typeOf(p)));
    }
    for (const p of (data.outputs || [])) {
      const n = p && (p.name || p.id);
      if (!n) continue;
      ids.add(data.subgraph ? String(p.id ?? p.name) : portHandleId(n, typeOf(p)));
    }
    return ids;
  }
  const def = typeof getNodeDef === 'function' ? getNodeDef(node.type) : null;
  if (!def) return ids;
  // 输入端口: 只发真实渲染的那个 id —— 'type:名:类型'（2026-09-27 与 createWidgetHandle /
  // renderAppFormShell 的 createHandle 同源：编排形态的 widget 行、应用形态壳、纯端口行
  // 三处把手 id 全等）。原此处额外补发 'widget:名'，看似兼容、实为过宽：让边上的 widget: 形态
  // 被判定「已合法」而跳过修复，而 DOM 上根本没有该 id ⇒ 端点落到节点边界（ui-57 同族）。
  const inTypes = def.input_port_types || {};
  const inputOrder = def.input_order || { required: [] };
  if (def.input) {
    if (def.input.required) {
      for (const name of (inputOrder.required || Object.keys(def.input.required))) {
        if (String(name).startsWith('_')) continue;
        if (!defShowsInputHandle(def, name)) continue;   // 配置项无把手 ⇒ 也不发 handle id
        ids.add(portHandleId(name, inTypes[name] || 'STRING'));
      }
    }
    if (def.input.optional) {
      for (const name of (inputOrder.optional || Object.keys(def.input.optional))) {
        if (String(name).startsWith('_')) continue;
        if (!defShowsInputHandle(def, name)) continue;
        ids.add(portHandleId(name, inTypes[name] || 'STRING'));
      }
    }
  }
  // 输出端口: type:NAME:TYPE (与 node-registry allOutputs 推导一致)
  const outputNames = def.output_name || def.output || [];
  const outputTypes = Array.isArray(def.output) ? def.output : [];
  const outTypes = def.output_port_types || {};
  for (let i = 0; i < outputNames.length; i++) {
    const name = outputNames[i];
    ids.add(portHandleId(name, outTypes[name] || outputTypes[i] || 'STRING'));
  }
  return ids;
}

/**
 * 把一个失配 handle id 归一到合法集合内 (找不到返回 null, 调用方保留原值)
 * 归一优先级: 同名端口(类型不同) > 同类型端口；历史 'widget:名' 形态 → 同名数据端口。
 * 2026-09-27 把手 id 已统一为 'type:名:类型'（见 createWidgetHandle），故
 * ① 删去「同名 widget 槽」兜底（ids 里不再有 widget: 形态）；
 * ② 历史 widget: 边改为按端口名找真数据口（原先只猜 STRING，非 STRING 端口会带病保留）。
 * @param {string|null} oldId 边上现存 handle id
 * @param {Set<string>} ids 节点合法 handle 集合
 * @returns {string|null}
 */
function resolveHandleCompat(oldId, ids) {
  if (!oldId || typeof oldId !== 'string' || !ids) return null;
  if (ids.has(oldId)) return null; // 已合法, 无需修复
  const parts = oldId.split(':');
  // 两段旧格式 "type:TYPE" → 找同类型的三段端口 (Set 迭代序=定义序, 稳定取第一个)
  if (parts.length === 2 && parts[0] === 'type') {
    for (const id of ids) {
      const p = id.split(':');
      if (p.length === 3 && p[0] === 'type' && p[2] === parts[1]) return id;
    }
  }
  // 三段格式但端口名失配: 同名端口 > 同类型端口
  if (parts.length === 3 && parts[0] === 'type') {
    const name = parts[1];
    const type = parts[2];
    for (const id of ids) {
      const p = id.split(':');
      if (p.length === 3 && p[0] === 'type' && p[1] === name) return id;
    }
    for (const id of ids) {
      const p = id.split(':');
      if (p.length === 3 && p[0] === 'type' && p[2] === type) return id;
    }
  }
  // 历史 "widget:NAME" 形态 → 同名数据端口（按 ids 里的真实类型，不再猜 STRING）
  if (parts.length === 2 && parts[0] === 'widget') {
    const name = parts[1];
    for (const id of ids) {
      const p = id.split(':');
      if (p.length === 3 && p[0] === 'type' && p[1] === name) return id;
    }
  }
  return null;
}

/**
 * 按节点真实把手归一一批边的 handle id (纯函数, 不改入参)
 * @param {Array} edges 边数组
 * @param {Array} nodes 节点数组
 * @param {Function} getNodeDef nodeType → 节点定义
 * @returns {{ edges: Array, repaired: number }} 修复后的边数组 (未修复的边保持原引用) 与修复处数
 */
export function normalizeEdgesForNodes(edges, nodes, getNodeDef) {
  const nodeById = new Map();
  for (const n of (nodes || [])) nodeById.set(n.id, n);
  const idsCache = new Map();
  const idsOf = (node) => {
    if (!node) return null;
    if (!idsCache.has(node.id)) idsCache.set(node.id, collectNodeHandleIds(node, getNodeDef));
    return idsCache.get(node.id);
  };
  const out = [];
  let repaired = 0;
  for (const e of (edges || [])) {
    let next = e;
    const srcIds = idsOf(nodeById.get(e.source));
    const dstIds = idsOf(nodeById.get(e.target));
    if (srcIds && srcIds.size > 0) {
      const fixed = resolveHandleCompat(e.sourceHandle, srcIds);
      if (fixed) {
        if (next === e) next = { ...e };
        next.sourceHandle = fixed;
        repaired++;
      }
    }
    if (dstIds && dstIds.size > 0) {
      const fixed = resolveHandleCompat(e.targetHandle, dstIds);
      if (fixed) {
        if (next === e) next = { ...e };
        next.targetHandle = fixed;
        repaired++;
      }
    }
    out.push(next);
  }
  return { edges: out, repaired };
}

// ─── nodes-49: 连接规范统一（显式声明制）─────────────────────────────────
// 五类校验全部纯函数化（checkSinkGeneric/checkNodeContract/checkCardinality/
// canConnectCycle/checkRequiredInputs），由 CanvasPanel 的 alphaIsValidConnection
// 单一接线点经 checkConnectionRules 按类型→泛型→zone→契约→基数→环 合成链式校验。

/**
 * sink 泛型内置注册表（V1/V5 审计产出 2026-09-12）: 节点类型 → STRING/DATA 输入端口名清单。
 * 设计意图: 特化类型（Expression/SimID/API_* 等）不得隐式连进通用 STRING/DATA;
 * 依赖「任意内容进文本/数据口」的存量合法通道在此显式标注（标注后原样可连）。
 * 优先级: def.sink_generic（节点定义显式声明, [] 表示显式收紧）> 本表 > 默认宽 + logger 可观测。
 * '*' 端口通配 = 该节点全部输入端口均为泛型通道（板块类输入端口名动态时使用）。
 * 自包含化: **已入包**的节点一律改由能力包 `sinkGeneric` 声明 (capabilityToNodeDef 合成成
 * def.sink_generic)，不得再往本表加类型名 —— 本表只留无包的历史定义。
 */
export const SINK_GENERIC_REGISTRY = {
  // PB1 通用逻辑节点（自由文本/结构化输入通道）
  'Switch': ['IN', 'select'],
  'ForEach': ['IN'],
  'ArraySrc': ['value'],
  'HTTP': ['url', 'method', 'headers', 'body'],
  'JSON解析': ['DATA'],
  '文本模板': ['template', 'name'],
  '数值运算': ['expr', 'a', 'b'],
  '条件': ['VALUE', 'operator', 'compare'],
  'Merge': ['A', 'B', 'C'],
  'Display': ['VALUE'],
};

/**
 * 从 handle id 解析端口名（'type:名:类型' → 名; 'widget:名' → 名）
 * 起导出：连线闸（checkCardinality）与把手外形（node-registry 数连接数）问的是
 * **同一件事** —— 「这条边接的是哪个端口」。两处各写一份解析，迟早一份认 `type:`
 * 一份不认 `widget:`，而那时界面上的胶囊与闸判定的单连/多连会互相打脸。
 */
export function handlePortNameOf(handleId) {
  if (typeof handleId !== 'string') return '';
  if (handleId.startsWith('type:')) {
    const p = handleId.split(':');
    return p.length >= 2 ? p[1] : '';
  }
  if (handleId.startsWith('widget:')) return handleId.slice(7);
  return '';
}

/**
 * 从 handle id 解析端口**类型**（'type:名:IMAGE' → IMAGE）—— 就是 parseHandleType 那份，
 * 导出只为堵住第二个解析口：子图边界块「拖一根线长一格」时要按内部那根把手的真实类型
 * 给新格子记 type。不导出它就会有人在别处再 split 一遍 ':'，于是同一根把手
 * 在连线闸里是 IMAGE、在边界块上是 STRING —— 那种分叉的表现是「线接上了但跑起来类型不对」。
 */
export function handlePortTypeOf(handleId) {
  return parseHandleType(handleId);
}

/** 端口基数读取（V2）: 能力包 canvas.ports.input.X.cardinality 或扁平 def.port_cardinality.X */
export function getPortCardinality(def, portName) {
  const v = def?.canvas?.ports?.input?.[portName]?.cardinality ?? def?.port_cardinality?.[portName];
  return v === 'single' || v === 'multiple' ? v : undefined;
}

/** 端口契约读取（V4）: accepts 白名单（来源节点类型） */
function getPortAccepts(def, portName) {
  const v = def?.canvas?.ports?.input?.[portName]?.accepts ?? def?.port_accepts?.[portName];
  return Array.isArray(v) ? v : undefined;
}

/** sink 泛型端口清单读取（V1）: def.sink_generic（[] = 显式收紧） */
function getSinkGenericPorts(def) {
  return Array.isArray(def?.sink_generic) ? def.sink_generic : undefined;
}

/**
 * V1: sink 泛型通道检查 —— 非 cast 源连入 STRING/DATA 时, 需目标端口显式声明泛型。
 * 缺省档位: 注册表命中放行; 均未声明时放行但 logger 可观测（后端 def 无法在前端标注,
 * 待 mock-server 标注 sink_generic 后可将缺省切严——见任务卡审计声明）。
 */
function checkSinkGeneric(srcType, dstType, dstDef, dstPortName, dstNodeType) {
  if (dstType !== 'STRING' && dstType !== 'DATA') return { ok: true };
  if (srcType === dstType) return { ok: true };
  const explicit = getSinkGenericPorts(dstDef);
  if (Array.isArray(explicit)) {
    if (explicit.includes('*') || explicit.includes(dstPortName)) return { ok: true };
    return { ok: false, reason: `${srcType} 不能连入 ${dstType} 端口 ${dstPortName}（该节点未声明泛型 sink 通道）` };
  }
  const reg = SINK_GENERIC_REGISTRY[dstNodeType || ''];
  if (reg && (reg.includes('*') || reg.includes(dstPortName))) return { ok: true };
  logger.info('Alpha.PortTypes', `隐式 sink 通道: ${dstNodeType || '?'}.${dstPortName} 接受 ${srcType} → ${dstType}（未显式声明, 建议标注 sink_generic）`);
  return { ok: true };
}

/**
 * V2: 端口基数检查 —— **输入端口缺省即单连**。
 * 旧写法是「只有显式声明 'single' 才拦」，而全仓零声明 ⇒ 这条规则从未生效过，
 * 用户实测「同一个接口能连无数条线、多条线叠在一起」。
 * 确需扇入的端口在能力包里声明 canvas.ports.input.X.cardinality = 'multiple'。
 * 输出端口不走本函数（扇出是正常语义）。widget:/type: 两种 handle 前缀按端口名归一。
 */
export function checkCardinality(def, dstPortName, edges, dstNodeId) {
  // 端口名解析不出来（未知 handle 前缀）时不做判断 —— 否则 '' === '' 会误伤同类 handle
  if (!dstPortName) return { ok: true };
  if (getPortCardinality(def, dstPortName) === 'multiple') return { ok: true };
  const dup = (edges || []).some((e) =>
    e.target === dstNodeId && e.targetHandle && handlePortNameOf(e.targetHandle) === dstPortName);
  if (dup) {
    return { ok: false, reason: `端口 ${dstPortName} 只接受一条连线（先断开原连线再接；确需扇入请在能力包声明 cardinality:'multiple'）` };
  }
  return { ok: true };
}

/**
 * V4a: 节点级契约检查 —— 端口声明 accepts 白名单时, 仅白名单内来源节点类型可连。
 * 未声明默认全接。
 */
function checkNodeContract(srcNodeType, def, dstPortName) {
  const accepts = getPortAccepts(def, dstPortName);
  if (accepts && accepts.length && !accepts.includes(srcNodeType)) {
    return { ok: false, reason: `端口 ${dstPortName} 只接受节点类型: ${accepts.join(' / ')}（来源: ${srcNodeType || '未知'}）` };
  }
  return { ok: true };
}

/**
 * V4b: 增量环检测 —— 新边 target→source 方向沿已有边可达即成环（含自连拒绝）。
 * 合法 DAG 不受影响。
 */
function canConnectCycle(edges, source, target) {
  if (!source || !target) return { ok: true };
  if (source === target) return { ok: false, reason: '不允许自连（节点连自己）' };
  const adj = new Map();
  for (const e of edges || []) {
    if (!adj.has(e.source)) adj.set(e.source, []);
    adj.get(e.source).push(e.target);
  }
  const seen = new Set([target]);
  const stack = [target];
  while (stack.length) {
    const cur = stack.pop();
    if (cur === source) return { ok: false, reason: '该连线会形成环（已存在回到起点的路径），已拒绝' };
    for (const nxt of adj.get(cur) || []) {
      if (!seen.has(nxt)) { seen.add(nxt); stack.push(nxt); }
    }
  }
  return { ok: true };
}

/**
 * 接线标准·类型判定（老式 def / ComfyUI /object_info 语义专用）：
 * 这个必填输入是不是「带默认值的参数口」。渲染层同款分界 = planWidgetControl；
 * 这里用 ui-types 的同一张别名表回答「类型认不认得出」：
 *   · meta.widget_type 存在且 ≠ 'none' ⇒ 参数口（combo/textarea/number/toggle…）；
 *   · combo 候选数组（`['a','b',…]` 作 type）⇒ 参数口；
 *   · 其余按类型查 UI_ALIASES：STRING/INT/FLOAT/NUMBER/BOOLEAN… ⇒ 参数口；
 *     IMAGE/DATA/JSON/Verify*、Kb*、Novel* 等（别名表不认识）⇒ 端口，值只能来自连线。
 * ⚠ 能力包（def.zones 存在）不看这里——它的端口/参数分界是 zones 声明（defShowsInputHandle
 *   同款），见 checkRequiredInputs / requiredPortMissing 的分支。
 */
export function isWidgetableInputType(type: unknown, meta?: unknown): boolean {
  const m = (meta && typeof meta === 'object') ? meta as { widget_type?: string } : undefined;
  if (m && m.widget_type !== undefined) return m.widget_type !== 'none';
  if (Array.isArray(type)) return true; // combo 候选数组 = 下拉参数
  return typeof type === 'string' && uiTypeOf(type) !== null;
}

/** 能力包分界：required 里的这一格是不是 zones 声明过的端口（defShowsInputHandle 同款结构判据） */
function zonesDeclaresPort(def, portName: string): boolean {
  if (!def || !Object.prototype.hasOwnProperty.call(def, 'zones')) return false;
  const z = def.zones;
  return !!z && Object.prototype.hasOwnProperty.call(z, portName);
}

/**
 * 输入端口的必连候选清单（契约 §11 P6）：
 *   · input.required 全部（含控件——是否真必连由 requiredPortMustWire 再判，控件默认吃默认值豁免）；
 *   · input.optional 里显式 meta.must_wire === true 的数据口（能力包 canvas.ports.input.<口>.required:true
 *     由 capabilityToNodeDef 落到这一格）。其余可选参数/端口不拦。
 * 三处消费（checkRequiredInputs / requiredPortMissing / wireAudit）共用这一份遍历，避免口径分叉。
 */
function mustWireCandidates(def: any): Array<[string, unknown]> {
  const out: Array<[string, unknown]> = [];
  const req = def?.input?.required;
  if (req && typeof req === 'object') {
    for (const [name, w] of Object.entries(req)) out.push([name, w]);
  }
  const opt = def?.input?.optional;
  if (opt && typeof opt === 'object') {
    for (const [name, w] of Object.entries(opt)) {
      const m = Array.isArray(w) ? w[1] : undefined;
      if (m && typeof m === 'object' && (m as { must_wire?: unknown }).must_wire === true) out.push([name, w]);
    }
  }
  return out;
}

/** 一格必填口是否强制连线（checkRequiredInputs / requiredPortMissing 共用的那段算术） */
function requiredPortMustWire(def, portName: string, w: [unknown, unknown?]): boolean {
  const type = Array.isArray(w) ? w[0] : undefined;
  const meta = Array.isArray(w) ? w[1] : undefined;
  const m = (meta && typeof meta === 'object') ? meta as { widget_type?: string; must_wire?: boolean } : undefined;
  if (m?.must_wire === true) return true;
  if (m?.must_wire === false) return false;
  // 能力包：zones 声明过的 = 端口（必连）；没声明的 = 配置项参数（豁免）
  if (def && Object.prototype.hasOwnProperty.call(def, 'zones')) return zonesDeclaresPort(def, portName);
  // 老式 def / ComfyUI 语义：纯数据口或非 widget 类型 = 端口（必连）
  return m?.widget_type === 'none' || !isWidgetableInputType(type, m);
}

/**
 * 必填输入检查 —— 接线标准（2026-11-21 goal，Houdini opmininputs 语义：
 * 必连输入没接线 ⇒ 节点不执行并报错。旧版只认 widget_type==='none'，而全仓包契约
 * 从未用过这个值 ⇒ 闸门对真实节点从不生效，「摆上去就能用」的偷懒工作流由此而来）：
 *   · 能力包（def.zones）—— zones 声明过的端口必须连线，配置项参数豁免；
 *   · 老式 def —— 纯数据口 / 非 widget 类型必须连线，STRING/INT/NUMBER 等 widget 型可吃默认值；
 *   · `meta.must_wire` 显式改判：true 强制连线（参数口也要接）、false 显式豁免（迁移出口）。
 * 返回缺失端口名清单（错误信息含端口名）。
 */
export function checkRequiredInputs(def, inputs) {
  const missing = [];
  for (const [name, w] of mustWireCandidates(def)) {
    if (String(name).startsWith('_')) continue;
    if (!Array.isArray(w)) continue;
    if (inputs?.[name] !== undefined && inputs?.[name] !== null) continue;
    if (requiredPortMustWire(def, name, w as [unknown, unknown?])) missing.push(name);
  }
  return missing;
}

/**
 * 画布红点判据（接线标准的呈现层，与 checkRequiredInputs 同一套算术）：
 * 这个输入口是不是「必连但此刻没接线」。count>0（已连）恒 false。
 * 消费者：node-registry.shapeOf → portShapeAttrs → .alpha-node__handle--missing。
 */
export function requiredPortMissing(def, portName: string, count: number): boolean {
  if (count > 0) return false;
  for (const [name, w] of mustWireCandidates(def)) {
    if (name !== portName) continue;
    if (!Array.isArray(w)) return false;
    return requiredPortMustWire(def, name, w as [unknown, unknown?]);
  }
  return false;
}

/**
 * 装载体检 wireAudit（接线标准的读时半环，2026-11-21 重放）：
 * 工作流载入后对全图跑一遍「必连口没接线」—— 判据与执行闸 checkRequiredInputs
 * 同一套（requiredPortMissing），但只播报不拦截：加载时就把「哪几颗节点跑不了」
 * 说出来，用户连线前就看得见；执行时仍会被 checkRequiredInputs 拦下。
 * 消费者：use-workflow-loader（_loadFromServerDefault 成功分支播报）。
 */
export function wireAudit(nodes, edges, getNodeDef) {
  const issues: Array<{ nodeId: string; nodeType: string; port: string }> = [];
  if (Array.isArray(nodes)) {
    const countBy = new Map<string, number>();
    for (const e of (Array.isArray(edges) ? edges : []) as any[]) {
      const key = `${e.target}\u0000${handlePortNameOf(e.targetHandle)}`;
      countBy.set(key, (countBy.get(key) || 0) + 1);
    }
    for (const n of nodes as any[]) {
      const def = typeof getNodeDef === 'function' ? getNodeDef(n.type) : null;
      for (const [name] of mustWireCandidates(def)) {
        if (String(name).startsWith('_')) continue;
        const c = countBy.get(`${n.id}\u0000${name}`) || 0;
        if (requiredPortMissing(def, name, c)) issues.push({ nodeId: String(n.id), nodeType: String(n.type), port: name });
      }
    }
  }
  const text = issues.length
    ? `接线体检：${issues.length} 处必连输入没接线（${issues.slice(0, 5).map((i) => `${i.nodeType}.${i.port}`).join('、')}${issues.length > 5 ? ' 等' : ''}）—— 不补线这些节点不会执行`
    : '';
  return { issues, text };
}

/**
 * 合成链（nodes-49）: 类型→泛型→zone→契约→基数→环, 单一接线点消费
 * （CanvasPanel.alphaIsValidConnection）。ctx = { getNodes, getEdges, getNodeDef }。
 * @returns {{ ok: boolean, reason?: string }}
 */
export function checkConnectionRules(params, ctx) {
  const nodes = (ctx && typeof ctx.getNodes === 'function') ? ctx.getNodes() : [];
  const edges = (ctx && typeof ctx.getEdges === 'function') ? ctx.getEdges() : [];
  const getNodeDef = ctx?.getNodeDef;
  const srcNode = nodes.find((n) => n.id === params.source);
  const dstNode = nodes.find((n) => n.id === params.target);
  const srcType = parseHandleType(params.sourceHandle);
  const dstType = parseHandleType(params.targetHandle);
  // 1 类型（收紧后: exact/castTo; 非 cast 连线仅 STRING/DATA sink 可经泛型声明通道放行）
  // T5 收尾：具名业务类型（wq.alpha 等）由 portTypeCheck 严格判——同型或 castTo 命中才通，
  // 不再落入 STRING/DATA sink 泛型默认放行（否则 wq.alpha 可被任意 STRING 文本口悄悄吃掉）。
  if (isNamedPortType(srcType) || isNamedPortType(dstType)) {
    const named = namedPortTypeVerdict(srcType, dstType);
    if (!named.ok) return named;
  } else if (!checkCompatible(srcType, dstType)) {
    if (dstType !== 'STRING' && dstType !== 'DATA') {
      return { ok: false, reason: `端口类型不匹配: ${srcType} → ${dstType}` };
    }
    const dstDef = dstNode && typeof getNodeDef === 'function' ? getNodeDef(dstNode.type) : null;
    const g = checkSinkGeneric(srcType, dstType, dstDef, handlePortNameOf(params.targetHandle), dstNode?.type);
    if (!g.ok) return { ok: false, reason: g.reason || `端口类型不匹配: ${srcType} → ${dstType}` };
  }
  // 2 zone（沿用 Z3.3 跨区规则）
  const srcZone = zoneOfHandle(srcNode, params.sourceHandle);
  const dstZone = zoneOfHandle(dstNode, params.targetHandle);
  const zr = checkZoneCompatible(srcZone, dstZone);
  if (!zr.ok) return { ok: false, reason: zr.reason };
  if (!dstNode) return { ok: true };
  const dstDef = typeof getNodeDef === 'function' ? getNodeDef(dstNode.type) : null;
  const dstPort = handlePortNameOf(params.targetHandle);
  // 3 节点级契约（accepts 白名单）
  const c = checkNodeContract(srcNode?.type, dstDef, dstPort);
  if (!c.ok) return c;
  // 4 端口基数（单连）
  const cd = checkCardinality(dstDef, dstPort, edges, dstNode.id);
  if (!cd.ok) return cd;
  // 5 环检测（增量; 自连拒绝）
  const cy = canConnectCycle(edges, params.source, params.target);
  if (!cy.ok) return cy;
  return { ok: true };
}

// ─── 暴露调试 API (window.AlphaPortTypes) ──────────────────────────────
if (typeof window !== 'undefined') {
  window.AlphaPortTypes = {
    PORT_TYPES,
    ZONES,
    ZONE_SET,
    SINK_GENERIC_REGISTRY,
    checkCompatible,
    portTypeCheck,
    isNamedPortType,
    checkZoneCompatible,
    checkSinkGeneric,
    checkNodeContract,
    checkCardinality,
    canConnectCycle,
    checkRequiredInputs,
    requiredPortMissing,
    wireAudit,
    checkConnectionRules,
    getPortColor,
    getPortShape,
    isValidConnection,
  };
}
