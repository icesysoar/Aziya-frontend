<script setup lang="ts">
// @ts-nocheck
// platform-09: JS→TS 迁移期标注（原 .js，类型化随后续卡渐进补齐）
// node-editor/MarketPanel.vue
// ============================================================================
// 节点包市场 —— 节点模式左侧栏的「市场」页（内容件，不自带外壳）
// 列出"可安装目录"(packages/catalog.ts) 与"已安装"(nodeRegistry.listPackages)。
// 2026-11-12 统一成一个面板：此前它是左栏第三种独立外壳（写死 300px、自带头部与关闭钮、
// 整套内联 style）。现在外壳交给 SidePanel + BoardShell，搜索框也交给库那一枚
// （query 由宿主递进来，与「节点包」页同一口径），本件只出内容：行吃 .alpha-lib__item
// 那一族、钮吃规范件 .azb__btn —— 侧栏里不再有两种行。
// 2026-10-18 由 .ts 改写为 SFC，四类交互原样保留（安装卸载 / 启停 / 搜索 / 拉远程索引），
// CATEGORY_ORDER 排序未动；@ts-nocheck 是既有迁移债（market/installer/remote 三模块无类型），
// R11 预算账上零增减。
// ============================================================================

import { ref, computed } from 'vue';
import { nodeRegistry } from './node-package-registry.ts';
import { marketItemsFromRegistry } from '../node-packages/stock/core/stock-market.ts';
// QD2: 安装/卸载编排（内置包安装免 node:fs）
import { installer, installBuiltin, installRemote } from './sys-installer.ts';
// QD4: 远程包源（fetch 索引 + 校验）
import { fetchRemoteCatalog } from './sys-remote.ts';
// Vite 解析静态目录数据（浏览器不能走 node:fs 的 scanNodePackages）
import catalog from './core-catalog.ts';

const CATEGORY_ORDER = ['内置', '官方', '社区', '其他'];

const props = withDefaults(defineProps<{
  /** 过滤词由侧栏那一枚搜索框给（同一把尺子，不另开一个搜索口） */
  query?: string;
}>(), { query: '' });

const installedBump = ref(0); // nodeRegistry 非响应式，安装/卸载后强制重算
const notice = ref('');
// QD4: 远程包源
const remoteUrl = ref('');
const remoteCatalog = ref([]); // 远程拉取合并进的目录
const remoteLoading = ref(false);

// 已安装 = 节点包注册表实时状态（QD2 安装/卸载后经 installedBump 刷新）
const items = computed(() => {
  void installedBump.value; // 依赖变化触发重算
  const available = [...((catalog && catalog.catalog) || []), ...remoteCatalog.value];
  // nodes-57: installed 由注册表派生（唯一真相源），目录只给静态元数据
  const all = marketItemsFromRegistry({ registry: nodeRegistry, available });
  const q = props.query.trim().toLowerCase();
  const filtered = q ? all.filter((x) =>
    x.name.toLowerCase().includes(q) || x.id.toLowerCase().includes(q)) : all;
  // 按分类排序（内置优先，其余按字母序）
  return filtered.slice().sort((a, b) => {
    const ia = CATEGORY_ORDER.indexOf(a.category);
    const ib = CATEGORY_ORDER.indexOf(b.category);
    return (ia === -1 ? CATEGORY_ORDER.length : ia) - (ib === -1 ? CATEGORY_ORDER.length : ib);
  });
});

function onRemoteInput(e) { remoteUrl.value = (e && e.target && e.target.value) || ''; }

/**
 * 副标题那一行的文案。原实现是字符串模板拼接，这里收成函数而不是在模板里插值 ——
 * 模板插值的空白处理会把「 · 」的空格吃掉或变形，而这一行的空格是排版的一部分。
 */
function metaText(p) {
  return `${p.author || '—'} · ${p.category || '其他'}` +
    (p.installed ? ` · ${p.enabled ? '已启用' : '已禁用'}` : '');
}

async function onInstall(p) {
  try {
    // R3.8: 远程/内联包走 installRemote（inline 直接注册），否则内置安装
    if (p.inline) await installRemote(p, { registry: nodeRegistry });
    else await installBuiltin(p.id, { registry: nodeRegistry });
    installedBump.value++;
    notice.value = `已安装 ${p.name}`;
  } catch (e) {
    notice.value = `安装失败：${e && e.message || e}`;
  }
}

function onUninstall(p) {
  try {
    installer.uninstall(p.id);
    installedBump.value++;
    notice.value = `已卸载 ${p.name}`;
  } catch (e) {
    notice.value = (e && e.code === 'package-in-use')
      ? `卸载失败：${p.name} 正在使用（画布实例/运行中）`
      : `卸载失败：${e && e.message || e}`;
  }
}

// QD3: 启用/禁用开关（接 QB2 + 画布隐藏/恢复）
function onToggleEnabled(p) {
  try {
    installer.setEnabled(p.id, !p.enabled);
    installedBump.value++;
    notice.value = `${p.name} 已${p.enabled ? '禁用' : '启用'}`;
  } catch (e) {
    notice.value = `操作失败：${e && e.message || e}`;
  }
}

// QD4: 拉取远程索引并合并进目录
async function onFetchRemote() {
  const url = remoteUrl.value.trim();
  if (!url) { notice.value = '请输入远程索引 URL'; return; }
  remoteLoading.value = true;
  notice.value = '拉取远程目录…';
  try {
    const r = await fetchRemoteCatalog(url);
    if (r.errors.length) {
      notice.value = r.errors.join('；');
    } else {
      remoteCatalog.value = r.catalog;
      notice.value = `已拉取远程目录（${r.catalog.length} 个包）`;
    }
  } catch (e) {
    notice.value = `拉取失败：${e && e.message || e}`;
  } finally {
    remoteLoading.value = false;
  }
}
</script>

<template>
  <div class="alpha-mkt">
    <!-- QD4: 远程源输入栏（搜索那一行由侧栏统一提供，这里不再摆第二枚） -->
    <div class="alpha-mkt__remote">
      <input
        class="azb__input"
        placeholder="远程索引 URL (…/index.json)"
        :value="remoteUrl"
        @input="onRemoteInput"
      />
      <button class="azb__btn azb__btn--primary" type="button" :disabled="remoteLoading" @click="onFetchRemote">
        {{ remoteLoading ? '拉取中…' : '拉取' }}
      </button>
    </div>

    <div v-if="notice" class="alpha-mkt__notice">{{ notice }}</div>

    <div v-if="!items.length" class="alpha-lib__empty">暂无节点包。请安装或注册一个节点包。</div>

    <div v-for="p in items" :key="p.id" class="alpha-lib__item alpha-mkt__item">
      <div class="alpha-mkt__head">
        <span class="alpha-lib__item-label">{{ p.name }}</span>
        <span class="alpha-mkt__ver">v{{ p.version }}</span>
        <span class="alpha-mkt__acts">
          <!-- QD3: 已安装包的启用/禁用开关 -->
          <button
            v-if="p.installed"
            class="azb__btn"
            :class="{ 'is-on': p.enabled }"
            type="button"
            :aria-pressed="p.enabled ? 'true' : 'false'"
            @click="onToggleEnabled(p)"
          >{{ p.enabled ? '启用中' : '已禁用' }}</button>
          <button class="azb__btn" :class="{ 'azb__btn--primary': !p.installed }" type="button" @click="p.installed ? onUninstall(p) : onInstall(p)">
            {{ p.installed ? '卸载' : '安装' }}
          </button>
        </span>
      </div>
      <span class="alpha-lib__item-meta">{{ metaText(p) }}</span>
      <span v-if="p.description" class="alpha-lib__item-desc">{{ p.description }}</span>
    </div>
  </div>
</template>