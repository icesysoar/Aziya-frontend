// @ts-nocheck
// platform-09: JS→TS 迁移期标注（原 .js，类型化随后续卡渐进补齐）
/**
 * canvas.js — 画布插件编排面逻辑 (Q-E)
 * ============================================================================
 * 浏览器安全、无 Vue/node:fs 依赖，纯 JS 供画布面使用（可离线单测）：
 *   - QE1 groupByPackage     节点库按包分组
 *   - QE2 ensurePackageEnabledForNode  拖入即装载（包未启用自动 enable）
 *   - QE3 collectCanvasPackages        画布用到的包集合元信息
 *   - QE4 resolveConflicts             同类型跨包冲突检测
 *
 * listPackages 形态：registry.listPackages() → [{id,name,version,nodeTypes[],enabled}]
 * （可注入 fake，便于单测）。
 * ============================================================================
 */

/** 由 nodeType 反查所属包 id（多包冲突时取第一个，冲突项单独由 resolveConflicts 报） */
function pkgOfType(listPackages) {
  const m = new Map();
  for (const p of listPackages || []) {
    for (const t of p.nodeTypes || []) {
      if (!m.has(t)) m.set(t, []);
      m.get(t).push(p.id);
    }
  }
  return m;
}

/**
 * QE1: 节点库按包分组
 * @param {Object} param
 * @param {Object} param.nodeDefs 节点类型 -> def
 * @param {Array} param.listPackages registry.listPackages()
 * @returns {{ byPackage:Array<{packageId:string,name:string,nodeTypes:string[]}>, unassigned:string[] }}
 */
export function groupByPackage({ nodeDefs = {}, listPackages = [] } = {}) {
  const owner = pkgOfType(listPackages);
  const byPackage = new Map();
  const unassigned = [];
  for (const [type, def] of Object.entries(nodeDefs)) {
    const owners = owner.get(type) || [];
    // 若 def 本身带 _source 之类的归属，可优先；这里以注册表为准
    if (owners.length === 1) {
      const pid = owners[0];
      if (!byPackage.has(pid)) {
        const p = listPackages.find((x) => x.id === pid);
        byPackage.set(pid, { packageId: pid, name: (p && p.name) || pid, nodeTypes: [] });
      }
      byPackage.get(pid).nodeTypes.push(type);
    } else {
      unassigned.push(type); // 无归属或跨包冲突（冲突由 QE4 处理）
    }
  }
  // 顺带包含有节点但已装未在 nodeDefs 的包
  for (const p of listPackages) {
    if (p.nodeTypes && p.nodeTypes.length && !byPackage.has(p.id)) {
      byPackage.set(p.id, { packageId: p.id, name: p.name || p.id, nodeTypes: [] });
    }
  }
  for (const g of byPackage.values()) g.nodeTypes.sort();
  return { byPackage: [...byPackage.values()], unassigned: unassigned.sort() };
}

/**
 * QE4: 同类型/同名节点跨包冲突检测
 * @param {Object} param
 * @param {Object} param.nodeDefs
 * @param {Array} param.listPackages
 * @returns {Array<{nodeType:string, packages:string[]}>} 冲突列表（一个类型被 ≥2 个包声明）
 */
function resolveConflicts({ nodeDefs = {}, listPackages = [] } = {}) {
  const owner = pkgOfType(listPackages);
  const conflicts = [];
  for (const [type] of Object.entries(nodeDefs)) {
    const owners = owner.get(type) || [];
    if (owners.length >= 2) conflicts.push({ nodeType: type, packages: owners });
  }
  return conflicts;
}

/**
 * QE2: 确保某节点类型所在包已启用（拖入画布时若未启用则自动 enable）
 * @param {Object} param
 * @param {string} param.nodeType
 * @param {Array} param.listPackages
 * @param {Function} [param.setEnabled] (packageId, enabled) => boolean | Promise<boolean>（默认无操作）
 * @returns {Promise<{packageId:string|null, action:'enabled'|'already'|'none'}>}
 */
async function ensurePackageEnabledForNode({ nodeType, listPackages = [], setEnabled } = {}) {
  const owner = pkgOfType(listPackages);
  const owners = owner.get(nodeType) || [];
  if (owners.length !== 1) return { packageId: null, action: 'none' };
  const pid = owners[0];
  const p = listPackages.find((x) => x.id === pid);
  if (p && !p.enabled && typeof setEnabled === 'function') {
    await setEnabled(pid, true);
    return { packageId: pid, action: 'enabled' };
  }
  return { packageId: pid, action: (p && p.enabled) ? 'already' : 'none' };
}

/**
 * QE3: 收集当前画布节点使用的包集合（画布顶部元信息）
 * @param {Array<{nodeType?:string,type?:string}>} canvasNodes
 * @param {Array} listPackages
 * @returns {Array<{packageId:string,name:string,nodeType:string}>}
 */
function collectCanvasPackages(canvasNodes = [], listPackages = []) {
  const owner = pkgOfType(listPackages);
  const seen = new Set();
  const out = [];
  for (const n of canvasNodes) {
    const type = (n && (n.nodeType || n.type));
    if (!type) continue;
    const owners = owner.get(type) || [];
    if (owners.length !== 1) continue;
    const pid = owners[0];
    const key = `${pid}::${type}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const p = listPackages.find((x) => x.id === pid);
    out.push({ packageId: pid, name: (p && p.name) || pid, nodeType: type });
  }
  return out;
}