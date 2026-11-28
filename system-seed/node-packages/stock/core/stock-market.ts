// @ts-nocheck
// platform-09: JS→TS 迁移期标注（原 .js，类型化随后续卡渐进补齐）
/**
 * market.js — 节点包市场装配逻辑 (QD1)
 * ============================================================================
 * 纯前端可运行（无 node:fs / 无 Vue 依赖）：把"已安装"（registry.listPackages）
 * 与"可安装目录"（packages/catalog.ts）装配为市场列表，并提供展示所需的
 * manifest 元信息字段。可离线单测。
 *
 * 说明：浏览器无法使用 loader.scanNodePackages（依赖 node:fs），
 * 故目录以静态 `packages/catalog.ts` 提供（Vite 可直接 import）。
 * ============================================================================
 */

/**
 * 装配市场列表
 * @param {Object} param
 * @param {Array<{id:string,name?:string,version?:string,nodeTypes?:string[],enabled?:boolean}>} [param.installed] registry.listPackages()
 * @param {Array<{id:string,name?:string,version?:string,author?:string,description?:string,category?:string}>} [param.available] catalog.ts.catalog
 * @returns {Array<{id,name,version,author,description,category,installed,installedVersion,enabled}>}
 */
function assembleMarket({ installed = [], available = [] } = {}) {
  const items = [];
  for (const a of available || []) {
    const inst = (installed || []).find((i) => i.id === a.id);
    items.push({
      id: a.id,
      name: a.name || a.id,
      version: a.version || '',
      author: a.author || '',
      description: a.description || '',
      category: a.category || '其他',
      installed: !!inst,
      installedVersion: inst?.version || '',
      enabled: !!inst?.enabled,
    });
  }
  // 已安装但不在目录中的也列出（保证完整）
  for (const i of installed || []) {
    if (!items.some((x) => x.id === i.id)) {
      items.push({
        id: i.id,
        name: i.name || i.id,
        version: i.version || '',
        author: '',
        description: '',
        category: '其他',
        installed: true,
        installedVersion: i.version || '',
        enabled: !!i.enabled,
      });
    }
  }
  return items;
}

/**
 * nodes-57: 市场条目的**唯一派生入口**。
 * 「已安装」一律取自 NodeRegistry（唯一真相源），catalog 只提供静态元数据
 * （id/name/description/category…），**不得携带 installed 持久字段**。
 * @param {Object} param
 * @param {Object} param.registry 节点包注册表（须实现 listPackages）
 * @param {Array<{id:string,name?:string,version?:string,author?:string,description?:string,category?:string}>} [param.available]
 * @returns {Array<{id,name,version,author,description,category,installed,installedVersion,enabled}>}
 */
export function marketItemsFromRegistry({ registry, available = [] } = {}) {
  const list = registry && typeof registry.listPackages === 'function' ? registry.listPackages() : [];
  return assembleMarket({ installed: toInstalled(list), available });
}

/**
 * 从 registry.listPackages() 规整为市场需要的"已安装"形态
 * @param {Array<{id:string,name?:string,version?:string,nodeTypes?:string[],enabled?:boolean}>} listPackages
 * @returns {Array<{id,name,version,nodeTypes,enabled}>}
 */
function toInstalled(listPackages) {
  return (listPackages || []).map((p) => ({
    id: p.id,
    name: p.name || p.id,
    version: p.version || '',
    nodeTypes: p.nodeTypes || [],
    enabled: !!p.enabled,
  }));
}