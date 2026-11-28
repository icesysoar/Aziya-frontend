// @ts-nocheck
// platform-09: JS→TS 迁移期标注（原 .js，类型化随后续卡渐进补齐）
/**
 * node-package-registry.ts — 节点注册表热插拔封装（QB1）：registerPackage/unregisterPackage/getNodeDef/
 * getNodeExecutor/listPackages/hasNodeType。additive 兼容壳，不侵入 node-registry 的模块级状态。
 * QB1 loader 产出进 registerPackage，executor 按 permissions 用 guardExecutor 包裹、执行期动态解析。
 * QB2 lifecycle onLoad/onUnload/onEnable/onDisable + enabled；禁用后 getNodeDef/getNodeExecutor 返 null。
 * QB3 卸载安全：引用计数（画布实例/运行中），在用则拒卸。QB4 PACKAGE_EVENTS 事件供 UI/引擎订阅。
 */

import { guardExecutor } from '../node-packages/takeover/core/takeover-permissions.ts';

// 事件名常量（QB4）
const PACKAGE_EVENTS = {
  registered: 'package:registered',
  unregistered: 'package:unregistered',
  enabled: 'package:enabled',
  disabled: 'package:disabled',
};

export class NodeRegistry {
  constructor() {
    /**
     * @type {Map<string,{manifest:Object,nodeTypes:string[],lifecycle:Object|null,source:Object|null}>}
     * id -> 包元信息；nodes-57: source 保留原始注册态，使本表成为「已安装」唯一真相源
     * （画布桥/市场目录一律经 getPackage() 派生，不再各持一本台账）
     */
    this._packages = new Map();
    /** @type {Map<string,Object>} nodeType -> nodeDef */
    this._nodeDefs = new Map();
    /** @type {Map<string,Function>} nodeType -> executor */
    this._executors = new Map();
    /** @type {Map<string,string>} nodeType -> packageId（enabled 判定用） */
    this._pkgOfType = new Map();
    /** @type {Set<string>} enabled 的包 id */
    this._enabled = new Set();
    /** @type {Map<string,number>} packageId -> 画布实例引用计数（QB3） */
    this._refCount = new Map();
    /** @type {Map<string,number>} packageId -> 运行中执行计数（QB3） */
    this._runningCount = new Map();
    /** @type {Map<string,Set<Function>>} event -> handlers（QB4 事件总线） */
    this._listeners = new Map();
  }

  // ─── 事件总线（QB4） ──────────────────────────────────────────

  /**
   * 订阅事件
   * @param {string} event PACKAGE_EVENTS.*
   * @param {(data:Object)=>void} handler
   * @returns {()=>void} 取消订阅函数
   */
  on(event, handler) {
    if (typeof handler !== 'function') return () => {};
    if (!this._listeners.has(event)) this._listeners.set(event, new Set());
    this._listeners.get(event).add(handler);
    return () => this.off(event, handler);
  }

  /**
   * 取消订阅
   * @param {string} event
   * @param {Function} handler
   */
  off(event, handler) {
    const s = this._listeners.get(event);
    if (s) s.delete(handler);
  }

  /** 触发事件（异常隔离，不影响主流程） */
  emit(event, data) {
    const s = this._listeners.get(event);
    if (!s || s.size === 0) return;
    for (const h of [...s]) {
      try {
        h(data);
      } catch (e) {
        if (typeof console !== 'undefined') {
          console.error(`[NodeRegistry] 事件 ${event} 回调出错:`, e);
        }
      }
    }
  }

  /**
   * 注册一个已由 loader 加载的包
   * @param {{ manifest:Object, nodeDefs?:Object, executors?:Object, requiredPermissions?:Object, lifecycle?:Object }} pkg
   *   - requiredPermissions: nodeType -> permission，需用 guardExecutor 拦截（默认无）
   *   - lifecycle: { onLoad(ctx), onUnload(ctx), onEnable(), onDisable() }（QB2）
   * @returns {string[]} 实际注册的节点类型
   */
  registerPackage(pkg) {
    if (!pkg || !pkg.manifest) throw new Error('NodeRegistry: pkg 缺少 manifest');
    const id = pkg.manifest.id;
    if (!id) throw new Error('NodeRegistry: manifest 缺 id');
    const lifecycle = pkg.lifecycle || null;
    const nodeTypes = [];
    const granted = pkg.manifest.permissions || [];

    for (const [type, def] of Object.entries(pkg.nodeDefs || {})) {
      // 复用 K1 思想，非关键：def 缺失时跳过
      this._nodeDefs.set(type, def);
      this._pkgOfType.set(type, id);
      nodeTypes.push(type);
    }
    for (const [type, fn] of Object.entries(pkg.executors || {})) {
      const required = pkg.requiredPermissions && pkg.requiredPermissions[type];
      this._executors.set(
        type,
        required ? guardExecutor({ required, grantedPermissions: granted, nodeId: type, fn }) : fn
      );
      this._pkgOfType.set(type, id);
      nodeTypes.push(type);
    }
    nodeTypes.forEach((t) => this._pkgOfType.set(t, id));
    this._packages.set(id, { manifest: pkg.manifest, nodeTypes, lifecycle, source: pkg });
    this._enabled.add(id);

    if (lifecycle && typeof lifecycle.onLoad === 'function') {
      lifecycle.onLoad({ packageId: id, registry: this });
    }
    this.emit(PACKAGE_EVENTS.registered, { packageId: id, manifest: pkg.manifest, nodeTypes });

    // 与既有 registerPluginNodes 同语义：返回去重后的实际类型
    return [...new Set(nodeTypes)];
  }

  /**
   * 卸载一个包（QB3 安全校验：有实例引用/运行中则拒绝；否则先 onUnload 再移除）
   * @param {string} id
   * @returns {boolean} 是否存在并已卸载
   * @throws {Error} code='package-in-use'（有引用/运行中，拒绝卸载）
   */
  unregisterPackage(id) {
    const pkg = this._packages.get(id);
    if (!pkg) return false;
    const ref = this._refCount.get(id) || 0;
    const running = this._runningCount.get(id) || 0;
    if (ref > 0 || running > 0) {
      const err = new Error(
        `NodeRegistry: 包 ${id} 正在使用（画布实例 ${ref}，运行中 ${running}），拒绝卸载`
      );
      err.code = 'package-in-use';
      err.meta = { packageId: id, refCount: ref, running };
      throw err;
    }
    if (pkg.lifecycle && typeof pkg.lifecycle.onUnload === 'function') {
      pkg.lifecycle.onUnload({ packageId: id, registry: this });
    }
    for (const type of pkg.nodeTypes) {
      this._nodeDefs.delete(type);
      this._executors.delete(type);
      this._pkgOfType.delete(type);
    }
    this._packages.delete(id);
    this._enabled.delete(id);
    this._refCount.delete(id);
    this._runningCount.delete(id);
    this.emit(PACKAGE_EVENTS.unregistered, { packageId: id });
    return true;
  }

  // ─── 热更（QG3） ───────────────────────────────────────────────

  /**
   * 热更一个包：保留画布实例映射与引用计数，只覆盖 nodeDefs/executors/lifecycle。
   * 运行中（running>0）默认拒绝（保持状态），force 可强制覆盖。
   * @param {string} id
   * @param {{manifest:Object,nodeDefs?:Object,executors?:Object,requiredPermissions?:Object,lifecycle?:Object}} newPkg
   * @param {{force?:boolean}} [opts]
   * @returns {string[]} 更新后的节点类型
   * @throws {Error} code='package-running'（运行中且未 force）
   */
  hotReloadPackage(id, newPkg, opts = {}) {
    if (!newPkg || !newPkg.manifest) throw new Error('NodeRegistry: newPkg 缺少 manifest');
    const running = this._runningCount.get(id) || 0;
    if (!opts.force && running > 0) {
      const err = new Error(`NodeRegistry: 包 ${id} 正在运行（${running} 个执行），拒绝热更（force 可覆盖）`);
      err.code = 'package-running';
      err.meta = { packageId: id, running };
      throw err;
    }
    if (!this._packages.has(id)) {
      return this.registerPackage(newPkg); // 未安装 → 注册
    }
    const old = this._packages.get(id);
    const granted = newPkg.manifest.permissions || [];
    for (const [t, d] of Object.entries(newPkg.nodeDefs || {})) {
      this._nodeDefs.set(t, d);
      this._pkgOfType.set(t, id);
    }
    for (const [t, fn] of Object.entries(newPkg.executors || {})) {
      const required = newPkg.requiredPermissions && newPkg.requiredPermissions[t];
      this._executors.set(t, required ? guardExecutor({ required, grantedPermissions: granted, nodeId: t, fn }) : fn);
      this._pkgOfType.set(t, id);
    }
    const nodeTypes = [...new Set([...(old.nodeTypes || []), ...Object.keys(newPkg.nodeDefs || {}), ...Object.keys(newPkg.executors || {})])];
    this._packages.set(id, {
      manifest: newPkg.manifest, nodeTypes,
      lifecycle: newPkg.lifecycle || old.lifecycle || null,
      source: newPkg, // nodes-57: 热更同步刷新唯一真相源
    });
    return nodeTypes;
  }

  // ─── 引用计数（QB3） ────────────────────────────────────────────

  /**
   * 记录某个节点类型新增一个画布实例（引用计数 +1）
   * @param {string} type
   * @returns {number} 该包当前画布实例数（未注册返回 -1）
   */
  createInstance(type) {
    const pkgId = this._pkgOfType.get(type);
    if (pkgId === undefined) return -1;
    const next = (this._refCount.get(pkgId) || 0) + 1;
    this._refCount.set(pkgId, next);
    return next;
  }

  /**
   * 释放某个节点类型的一个画布实例（引用计数 -1，下限 0）
   * @param {string} type
   * @returns {number} 该包剩余画布实例数（未注册返回 -1）
   */
  releaseInstance(type) {
    const pkgId = this._pkgOfType.get(type);
    if (pkgId === undefined) return -1;
    const next = Math.max(0, (this._refCount.get(pkgId) || 0) - 1);
    this._refCount.set(pkgId, next);
    return next;
  }

  /**
   * 标记一次执行开始（运行中计数 +1）
   * @param {string} idOrType 包 id 或节点类型（自动解析所属包）
   * @returns {number} 该包运行中计数
   */
  beginExecution(idOrType) {
    const pkgId = this._resolvePkgId(idOrType);
    if (pkgId === undefined) return -1;
    const next = (this._runningCount.get(pkgId) || 0) + 1;
    this._runningCount.set(pkgId, next);
    return next;
  }

  /**
   * 标记某包一次执行结束（运行中计数 -1，下限 0）
   * @param {string} idOrType 包 id 或节点类型
   * @returns {number} 该包剩余运行中计数
   */
  endExecution(idOrType) {
    const pkgId = this._resolvePkgId(idOrType);
    if (pkgId === undefined) return -1;
    const next = Math.max(0, (this._runningCount.get(pkgId) || 0) - 1);
    this._runningCount.set(pkgId, next);
    return next;
  }

  /**
   * 包是否正在使用（有画布实例或运行中）
   * @param {string} id
   * @returns {boolean}
   */
  isInUse(id) {
    return (this._refCount.get(id) || 0) > 0 || (this._runningCount.get(id) || 0) > 0;
  }

  /** 解析"包 id 或节点类型" → 包 id */
  _resolvePkgId(idOrType) {
    if (this._packages.has(idOrType)) return idOrType;
    return this._pkgOfType.get(idOrType);
  }

  /**
   * 查节点定义；未找到或所在包被禁用返回 null（画布不可见 / 查不到回退）
   * @param {string} type
   * @returns {Object|null}
   */
  getNodeDef(type) {
    const pkgId = this._pkgOfType.get(type);
    if (pkgId !== undefined && !this._enabled.has(pkgId)) return null;
    return this._nodeDefs.get(type) || null;
  }

  /**
   * 查节点执行器（执行期动态取，QG2 友好）；所在包被禁用返回 null（执行期跳过）
   * @param {string} type
   * @returns {Function|null}
   */
  getNodeExecutor(type) {
    const pkgId = this._pkgOfType.get(type);
    if (pkgId !== undefined && !this._enabled.has(pkgId)) return null;
    return this._executors.get(type) || null;
  }

  /**
   * 是否已注册且可用某节点类型
   * @param {string} type
   */
  hasNodeType(type) {
    const pkgId = this._pkgOfType.get(type);
    if (pkgId !== undefined && !this._enabled.has(pkgId)) return false;
    return this._nodeDefs.has(type);
  }

  /**
   * 启用一个包（触发 onEnable）
   * @param {string} id
   * @returns {boolean} 是否已启用
   */
  enablePackage(id) {
    const pkg = this._packages.get(id);
    if (!pkg) return false;
    if (!this._enabled.has(id)) {
      this._enabled.add(id);
      if (pkg.lifecycle && typeof pkg.lifecycle.onEnable === 'function') {
        pkg.lifecycle.onEnable({ packageId: id, registry: this });
      }
      this.emit(PACKAGE_EVENTS.enabled, { packageId: id });
    }
    return true;
  }

  /**
   * 禁用一个包（触发 onDisable；禁用后画布不可见 / 执行期跳过）
   * @param {string} id
   * @returns {boolean} 是否已禁用
   */
  disablePackage(id) {
    const pkg = this._packages.get(id);
    if (!pkg) return false;
    if (this._enabled.has(id)) {
      this._enabled.delete(id);
      if (pkg.lifecycle && typeof pkg.lifecycle.onDisable === 'function') {
        pkg.lifecycle.onDisable({ packageId: id, registry: this });
      }
      this.emit(PACKAGE_EVENTS.disabled, { packageId: id });
    }
    return true;
  }

  /**
   * 包是否处于启用态
   * @param {string} id
   */
  isEnabled(id) {
    return this._enabled.has(id);
  }

  /**
   * 罗列已注册的包
   * @returns {Array<{id:string,name:string,version:string,nodeTypes:string[],enabled:boolean}>}
   */
  listPackages() {
    return Array.from(this._packages.values()).map((p) => ({
      id: p.manifest.id,
      name: p.manifest.name || p.manifest.id,
      version: p.manifest.version || '',
      nodeTypes: p.nodeTypes,
      enabled: this._enabled.has(p.manifest.id),
    }));
  }

  /**
   * nodes-57: 取已注册包的完整注册态（「已安装」唯一真相源出口）。
   * 画布桥恢复可见、市场面板派生 installed 一律走本方法，禁止各自另存一份台账。
   * @param {string} id
   * @returns {{manifest:Object,nodeDefs:Object,executors:Object,requiredPermissions:Object,lifecycle:Object|null}|null}
   */
  getPackage(id) {
    const p = this._packages.get(id);
    if (!p) return null;
    if (p.source) return p.source;
    // 兜底：历史条目缺 source 时按内部表重建（executors 可能已被 guard 包裹，仅作最后手段）
    const nodeDefs = {};
    const executors = {};
    for (const t of p.nodeTypes) {
      const d = this._nodeDefs.get(t);
      if (d) nodeDefs[t] = d;
      const f = this._executors.get(t);
      if (f) executors[t] = f;
    }
    return { manifest: p.manifest, nodeDefs, executors, requiredPermissions: {}, lifecycle: p.lifecycle };
  }
}

// 单例（与既有 node-registry 单例对齐）
export const nodeRegistry = new NodeRegistry();