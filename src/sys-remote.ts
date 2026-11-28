// @ts-nocheck
// platform-09: JS→TS 迁移期标注（原 .js，类型化随后续卡渐进补齐）
/**
 * remote.js — 远程包源拉取与校验 (QD4)
 * ============================================================================
 * 从远程索引 URL 拉取节点包目录（复用 M1 的 fetch + 校验，浏览器安全）：
 *   fetchRemoteCatalog(indexUrl)  → { ok, catalog, errors }
 * 索引结构（与本地 packages/catalog.ts 一致）：
 *   { "catalog": [ { id, name, version, author?, description?, category? }, ... ] }
 *
 * 供统一节点包面板的“远程源”输入拉取，与本地目录合并展示；安装仍走 installer
 * （目前内置 core-nodes 可装）。无 Vue / node:fs 依赖，可离线单测（注入 fetchFn）。
 * ============================================================================
 */

/** 单个远程包项完整校验（必填 id/name/version） */
function validateRemotePackage(entry) {
  const errors = [];
  if (!entry || typeof entry !== 'object') return { valid: false, errors: ['条目必须是对象'] };
  for (const f of ['id', 'name', 'version']) {
    if (entry[f] === undefined || entry[f] === null || entry[f] === '') {
      errors.push(`缺少字段: ${f}`);
    }
  }
  if (typeof entry.id === 'string' && /\s|\/|\\/.test(entry.id)) {
    errors.push(`id 非法: ${entry.id}`);
  }
  return { valid: errors.length === 0, errors };
}

/**
 * 拉取并校验远程索引
 * @param {string} indexUrl 远程索引 URL
 * @param {Object} [param]
 * @param {(url:string)=>Promise<*} [param.fetchFn] 注入 fetch（默认 globalThis.fetch）
 * @returns {Promise<{ ok:boolean, catalog:Array, errors:Array }>}
 */
export async function fetchRemoteCatalog(indexUrl, { fetchFn } = {}) {
  const doFetch = fetchFn || (globalThis.fetch ? globalThis.fetch.bind(globalThis) : null);
  if (!doFetch) return { ok: false, catalog: [], errors: ['环境无 fetch'] };
  if (!indexUrl || typeof indexUrl !== 'string') {
    return { ok: false, catalog: [], errors: ['缺少远程索引 URL'] };
  }
  try {
    const resp = await doFetch(indexUrl);
    // 兼容真 fetch(Response) 与注入的普通对象
    const data = resp && typeof resp.json === 'function' ? await resp.json() : resp;
    const list = data && data.catalog;
    if (!Array.isArray(list)) {
      return { ok: false, catalog: [], errors: ['索引结构非法：缺 catalog 数组'] };
    }
    const catalog = [];
    const errors = [];
    for (const entry of list) {
      const v = validateRemotePackage(entry);
      if (v.valid) catalog.push(entry);
      else errors.push(`${entry && entry.id || '?'}: ${v.errors.join('; ')}`);
    }
    return { ok: errors.length === 0, catalog, errors };
  } catch (e) {
    return { ok: false, catalog: [], errors: [`拉取失败: ${e && e.message || e}`] };
  }
}

/**
 * 读取注册表索引（QI4）：分开本地目录与远程源
 * @param {Object} index 索引对象（结构: { catalog, remoteSources }，注入式传入）
 * @returns {{ local:Array, remoteSources:Array<{name:string,url:string}> }}
 */
