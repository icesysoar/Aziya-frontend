// @ts-nocheck
// platform-09: JS→TS 迁移期标注（原 .js，类型化随后续卡渐进补齐）
/**
 * installer.js — 节点包安装/卸载编排 (QD2)
 * ============================================================================
 * 市场内"安装/卸载"的真机路径：安装 = 注册进节点包注册表(NodeRegistry) +
 * 桥接画布节点库(现有 node-registry，使"节点库出现新分类")；卸载 = 走 QB3
 * 安全校验(unregisterPackage，有引用/运行中则拒绝)。
 *
 * 结构：createInstaller 支持注入 canvasBridge（默认桥接现有 node-registry 的
 * registerPluginNodes / unregisterPluginNodes），便于离线单测（fake bridge）。
 * 浏览器端 core-nodes 内置包无需 node:fs，从 packages/core-nodes/index 直接取。
 * ============================================================================
 */

import { nodeRegistry } from './node-package-registry.ts';
import { registerPluginNodes, unregisterPluginNodes } from './node-registry.ts';
// QI3 收尾: core-nodes 内置包静态握手（Vite 打包，避免运行时动态 import 触发浏览器现代语法解析）
import * as coreNodesPkg from './core-nodes.ts';

// 把 pkg 转为 registerPluginNodes 兼容的 plugin 形态
function toPlugin(pkg) {
  return {
    id: pkg.manifest.id,
    nodes: Object.entries(pkg.nodeDefs || {}).map(([type, def]) => ({
      type, def, executor: (pkg.executors && pkg.executors[type]) || null,
    })),
  };
}

/**
 * nodes-57: 默认画布节点库桥接（真机路径）。
 * 只负责「画布侧可见性」，**不再自存 _installed 台账**——「已安装」以 NodeRegistry 为
 * 唯一真相源，需要包体时向 `registry.getPackage(id)` 现取。
 * （原先自持一份 id→pkg 表 = 与 registry 并行的第二本账，已退役）
 * @param {Object} registry 节点包注册表（唯一真相源）
 */
function createDefaultBridge(registry) {
  return {
    install(pkg) {
      registerPluginNodes(toPlugin(pkg));
    },
    uninstall(id) {
      unregisterPluginNodes(id);
    },
    setEnabled(id, enabled) {
      if (!enabled) {
        unregisterPluginNodes(id); // 禁用 → 从节点库隐藏
        return;
      }
      const pkg = registry && typeof registry.getPackage === 'function' ? registry.getPackage(id) : null;
      if (pkg) registerPluginNodes(toPlugin(pkg)); // 真相源现取包 → 恢复节点库可见
    },
  };
}

/**
 * 创建安装器
 * @param {Object} [param]
 * @param {Object} [param.registry] 节点包注册表（默认单例）
 * @param {Object} [param.bridgeCanvas] 画布桥（默认按 registry 建真机桥 —— nodes-57 单一真相源）
 * @returns {{ install:Function, uninstall:Function }}
 */
function createInstaller({ registry = nodeRegistry, bridgeCanvas = null } = {}) {
  const bridge = bridgeCanvas || createDefaultBridge(registry);
  return {
    /**
     * 安装一个包
     * @param {{ manifest:Object, nodeDefs?:Object, executors?:Object, requiredPermissions?:Object }} pkg
     * @returns {string[]} 注册的节点类型
     */
    install(pkg) {
      if (!pkg || !pkg.manifest) throw new Error('Installer: pkg 缺少 manifest');
      const types = registry.registerPackage(pkg);
      if (bridge && typeof bridge.install === 'function') {
        bridge.install(pkg, types);
      }
      return types;
    },
    /**
     * 卸载一个包（QB3 安全：有引用/运行中抛 package-in-use）
     * @param {string} id
     * @returns {boolean}
     */
    uninstall(id) {
      const ok = registry.unregisterPackage(id); // 可能抛 package-in-use
      if (ok && bridge && typeof bridge.uninstall === 'function') {
        bridge.uninstall(id);
      }
      return ok;
    },
    /**
     * 启用/禁用一个包（接 QB2 enablePackage/disablePackage + 画布隐藏/恢复）
     * @param {string} id
     * @param {boolean} enabled
     * @returns {boolean}
     */
    setEnabled(id, enabled) {
      const ok = enabled ? registry.enablePackage(id) : registry.disablePackage(id);
      if (ok && bridge && typeof bridge.setEnabled === 'function') {
        bridge.setEnabled(id, enabled);
      }
      return ok;
    },
  };
}

// 单例（真机）
export const installer = createInstaller();

/**
 * 安装内置节点包（浏览器无需 node:fs；executor 由 QG2 回落 NODE_EXECUTORS）
 * @param {string} id 目前支持 'core-nodes'
 * @param {Object} [param]
 * @returns {Promise<string[]>}
 */
export async function installBuiltin(id, { registry = nodeRegistry, bridgeCanvas = null } = {}) {
  if (id === 'core-nodes') {
    const pkg = {
      manifest: { id: 'core-nodes', name: '核心节点包', version: '1.0.0', permissions: [], category: '内置' },
      nodeDefs: coreNodesPkg.nodeDefs || {},
      executors: {},
    };
    return createInstaller({ registry, bridgeCanvas }).install(pkg);
  }
  throw new Error(`Installer: 未知内置包 ${id}`);
}

/**
 * 远程包安装（R3.8，接 QD4 远程索引）：条目带 inline（manifest/nodeDefs/executors）→ 直接注册；
 * 否则回退内置安装。
 * @param {Object} entry 远程目录条目 { id, name?, version?, inline? }
 * @param {{registry?:Object, bridgeCanvas?:Function}} [param]
 * @returns {Promise<string[]>}
 */
export async function installRemote(entry, { registry = nodeRegistry, bridgeCanvas = null } = {}) {
  if (!entry || !entry.id) throw new Error('Installer: 远程包缺 id');
  const inline = entry.inline || {};
  if (inline.nodeDefs || inline.manifest) {
    const pkg = {
      manifest: inline.manifest || {
        id: entry.id, name: entry.name || entry.id, version: entry.version || '0.0.0',
        permissions: [], category: '远程',
      },
      nodeDefs: inline.nodeDefs || {},
      executors: inline.executors || {},
      requiredPermissions: inline.requiredPermissions || {},
    };
    return createInstaller({ registry, bridgeCanvas }).install(pkg);
  }
  return installBuiltin(entry.id, { registry, bridgeCanvas });
}