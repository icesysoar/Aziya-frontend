// @ts-nocheck
// platform-09: JS→TS 迁移期标注（原 .js，类型化随后续卡渐进补齐）
/**
 * permissions.js — 节点包权限模型 (QA4)
 * ============================================================================
 * manifest.permissions[] 声明包的能力（network / fs / python …）。
 * 本模块提供：
 *   - checkPermission(granted, required)  权限判定（越权 / 放行）
 *   - validatePermissions(list)           权限声明合法性校验（未知权限）
 *   - guardExecutor(...)                  执行器拦截门：越权调用抛结构化错误
 *
 * 结构化错误形状：{ code:'permission_denied', meta:{ nodeId, permission } }。
 * 由 QB1 注册包时用 guardExecutor 包一层 executor，即可在执行期拦截越权。
 * ============================================================================
 */

// 已知权限能力白名单（未知权限在 manifest 校验期即拦截，防止拼写漂移）
export const KNOWN_PERMISSIONS = new Set(['network', 'fs', 'python', 'llm']);

/**
 * 校验权限声明列表
 * @param {Array<string>} list manifest.permissions
 * @returns {{ valid: boolean, unknown: string[] }}
 */
export function validatePermissions(list) {
  const unknown = [];
  for (const p of list || []) {
    if (typeof p === 'string' && !KNOWN_PERMISSIONS.has(p)) unknown.push(p);
  }
  return { valid: unknown.length === 0, unknown };
}

/**
 * 权限判定：required 必须被 granted 包含才放行。
 * 无要求（'' / 'none' / undefined / null / []）一律放行。
 * required 支持单字符串或字符串数组（数组需全部命中才放行）。
 * @param {Array<string>|undefined} granted 包已声明的权限集合
 * @param {string|string[]|undefined} required 执行器所需权限
 * @returns {boolean}
 */
export function checkPermission(granted, required) {
  if (!required || required === 'none') return true;
  const g = Array.isArray(granted) ? granted : [];
  const reqs = Array.isArray(required) ? required : [required];
  if (reqs.length === 0) return true;
  return reqs.every((r) => g.includes(r));
}

/**
 * 构造结构化权限错误
 * @param {string} nodeId
 * @param {string} permission
 * @returns {Error & { code:'permission_denied', meta:{ nodeId, permission } }}
 */
function permissionError(nodeId, permission) {
  const err = new Error(`节点包越权：节点 ${nodeId} 需要权限 "${permission}"，但所在包未声明该权限`);
  err.code = 'permission_denied';
  err.meta = { nodeId, permission, code: 'permission_denied' };
  return err;
}

/**
 * 执行器拦截门：包装一个 executor，调用前校验权限，越权即抛结构化错误。
 * required 支持单字符串或字符串数组（数组需全部命中才放行，fail-closed）。
 * @param {Object} opt
 * @param {string|string[]} opt.required      所需权限（如 'network' 或 ['network','fs']）
 * @param {Array<string>|undefined} opt.grantedPermissions 包 manifest.permissions
 * @param {string} opt.nodeId         节点标识（错误定位用）
 * @param {(inputs:Object, wv:Object, ctx:Object)=>any} opt.fn 原始执行器
 * @returns 包装后的执行器
 */
export function guardExecutor({ required, grantedPermissions, nodeId, fn }) {
  const reqs = Array.isArray(required) ? required : (required ? [required] : []);
  const g = Array.isArray(grantedPermissions) ? grantedPermissions : [];
  const missing = reqs.filter((r) => !g.includes(r));
  if (missing.length > 0) {
    const err = permissionError(nodeId ?? 'unknown-node', missing[0]);
    // 越权：返回与原 fn 同调用形态的函数，调用即抛结构化错误（fail-closed）。
    // 同步执行器 → 同步抛；异步执行器 → 被 await 时拒绝，两种形态都正确拦截。
    return function guarded(...args) { throw err; };
  }
  // 授权通过：透传原始 fn，保持其同步/异步性质（零包裹开销，不破坏同步执行器契约）。
  return fn;
}