// settings-blocks.ts — Z4.3 设置浮窗区块注册表
// ============================================================================
// 把设置浮窗里的"内容分类"抽象成可注册区块 (机制节点化, 外观保持).
// 通道语义对齐 registerUiBlock: 区块以 { label, icon, component, zone } 注册;
// 可选地 asNode:true 时同时走 registerUiBlock 提升为画布 overlay 节点.
// SettingsModal 从 listSettingsBlocks() 读取并渲染, 而非写死分类.
// ============================================================================
import { registerUiBlock } from './node-registry.ts';

// 注册入参（label/icon/zone/order/asNode 可省略，组件必填）
interface SettingsBlockInput {
  label?: string;
  icon?: string;
  component: object;
  zone?: string;
  order?: number;
  asNode?: boolean;
}

// 已登记区块条目（缺省值在注册时落定）
interface SettingsBlockEntry {
  key: string;
  label: string;
  icon: string;
  component: object;
  zone: string;
  order: number;
  asNode: boolean;
}

const settingsBlocks = new Map<string, SettingsBlockEntry>();

/**
 * 注册一个设置浮窗区块
 * @param key 唯一 key (作为 SettingsModal 分类 key)
 * @param block 区块描述
 * @returns 是否注册成功
 */
export function registerSettingsBlock(key: string, block: SettingsBlockInput): boolean {
  if (!key || !block || !block.component) {
    console.warn('[SettingsBlocks] registerSettingsBlock 参数不合法:', key);
    return false;
  }
  const entry: SettingsBlockEntry = {
    key,
    label: block.label || key,
    // ui-03 收尾: 图标用语义 key (SettingsModal 渲染为 SVG), 不再用 emoji 占位
    icon: block.icon || 'sparkle',
    component: block.component,
    zone: block.zone || 'overlay',
    order: typeof block.order === 'number' ? block.order : 100,
    asNode: !!block.asNode,
  };
  settingsBlocks.set(key, entry);
  if (entry.asNode) {
    // 走 registerUiBlock 通道: 提升为画布 overlay 节点 (可选)
    registerUiBlock('settings:' + key, {
      component: entry.component,
      label: entry.label,
      category: '设置区块',
    });
  }
  return true;
}

/** 列出已注册设置区块 (按 order 升序) */
export function listSettingsBlocks(): SettingsBlockEntry[] {
  return [...settingsBlocks.values()].sort((a, b) => a.order - b.order);
}

/** 按 key 取区块 */
export function getSettingsBlock(key: string): SettingsBlockEntry | null {
  return settingsBlocks.get(key) || null;
}

// ─── 演示区块已移除（用户 2026-09-14 口径「不能再有演示模式的东西」）──────────
// 原 DemoOverlayBlock / registerSettingsBlock('demo-overlay') 纯为证明注册表机制而存在，
// 会在设置浮窗显示「演示浮窗区块」干扰真实配置；注册表机制本身由真实区块（通用/助手/应用等）承载。
// ⚠️ 本文件被 node:test 直接 import，禁止顶层静态 import .vue（node 不解析 .vue）。
// 设置页「技能」区块的注册在 SettingsModal.js 模块顶层完成（浏览器入口）。
