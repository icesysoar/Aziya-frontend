<!--
  AppRightDrawer.vue — 全局右侧菜单抽屉 (X2.3, 对称 AppLeftDrawer)
  ============================================================================
  内容: 上下文统计(消息数/字符/模型) + 配置入口。受控 by ui.rightDrawerOpen;
  遮罩点击/✕ 关闭。设置经 alpha-open-settings 事件打开 App.vue 全局单例 SettingsModal
  (AA1.2 单例化)。复用全局 token 类(非 scoped)。
  ============================================================================
-->
<script setup lang="ts">
import { computed } from 'vue'
import { useUiStore } from './ui-store.ts'
import { useSessionStore } from '../node-packages/session/core/session-store.ts'
const ui = useUiStore()
const sessionStore = useSessionStore()

const activeMsgs = computed(() => sessionStore.activeSession.value?.messages || [])
const ctxStats = computed(() => ({
  count: activeMsgs.value.length,
  chars: activeMsgs.value.reduce((n, m) => n + m.content.length, 0),
  model: ui.currentModel || '默认模型',
}))
// 「信息」面板补读画布节点图（节点数/连线数/所用节点包），
// 与 ContextPanel 复用同一份数据口径（ui store nodes/edges + __NODE_PKG_NAME）
const graphStats = computed(() => {
  const nodes = (ui.nodes as unknown as any[]) || []
  const edges = (ui.edges as unknown as any[]) || []
  const pkgName = (type: string) => ((window as any).__NODE_PKG_NAME?.(type) || '内置/未分组') as string
  const byPkg = new Map<string, number>()
  for (const n of nodes) {
    const type = n?.type
    if (!type) continue
    const name = pkgName(type)
    byPkg.set(name, (byPkg.get(name) || 0) + 1)
  }
  return {
    nodes: nodes.length,
    edges: edges.length,
    packages: [...byPkg.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count),
  }
})

function close() {
  ui.setRightDrawerOpen(false)
}
// 设置入口已统一到 App.vue 顶栏, 此处 openSettings 函数已删除
</script>

<template>
  <Transition name="drawer-fade">
    <div v-if="ui.rightDrawerOpen" class="app-right-drawer__mask" @click="close"></div>
  </Transition>
  <Transition name="drawer-slide-right">
    <aside v-if="ui.rightDrawerOpen" class="app-right-drawer" aria-label="右侧导航">
      <div class="app-right-drawer__header">
        <span class="app-right-drawer__title">信息</span>
        <button class="app-right-drawer__close" title="关闭" @click="close">×</button>
      </div>

      <div class="app-right-drawer__body">
        <!-- 上下文统计 -->
        <section class="app-right-drawer__section">
          <div class="app-right-drawer__section-title">上下文</div>
          <div class="app-right-drawer__stat"><span>消息数</span><b>{{ ctxStats.count }}</b></div>
          <div class="app-right-drawer__stat"><span>字符数</span><b>{{ ctxStats.chars }}</b></div>
          <div class="app-right-drawer__stat"><span>当前模型</span><b>{{ ctxStats.model }}</b></div>
        </section>

        <!-- nodes-37 V2: 画布节点图统计（重新定位「信息」面板：补读节点图而非仅消息元信息） -->
        <section class="app-right-drawer__section">
          <div class="app-right-drawer__section-title">画布</div>
          <div class="app-right-drawer__stat"><span>节点数</span><b>{{ graphStats.nodes }}</b></div>
          <div class="app-right-drawer__stat"><span>连线数</span><b>{{ graphStats.edges }}</b></div>
          <div class="app-right-drawer__pkg" v-for="p in graphStats.packages" :key="p.name">
            <span class="app-right-drawer__pkg-name">{{ p.name }}</span>
            <b class="app-right-drawer__pkg-count">{{ p.count }}</b>
          </div>
          <div v-if="graphStats.packages.length === 0" class="app-right-drawer__pkg-empty">暂无节点</div>
        </section>

        <!-- ui-23: 「配置」section 唯一按钮「打开设置」已删除, 整个 section 不再有子元素 → 直接删掉 -->
      </div>
    </aside>
  </Transition>
</template>

<style>
/* ─── X2.3: 右侧菜单抽屉 (镜像 AppLeftDrawer) ─── */
.app-right-drawer__mask {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.35);
  z-index: 108;
}
.app-right-drawer {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  width: 280px;
  max-width: calc(100vw - 32px);
  background: var(--bg, var(--bg-color, #111113));
  border-left: 1px solid var(--border-subtle);
  z-index: 110;
  display: flex;
  flex-direction: column;
}
.app-right-drawer__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 16px;
  border-bottom: 1px solid var(--border-subtle);
}
.app-right-drawer__title {
  font: var(--an-font-heading);
  color: var(--text, #f5f5f7);
}
.app-right-drawer__close {
  width: 28px;
  height: 28px;
  border: none;
  background: transparent;
  color: var(--an-muted-foreground, #8e8e93);
  font-size: var(--an-text-2xl);
  line-height: 1;
  cursor: pointer;
}
.app-right-drawer__close:hover { color: var(--text, #f5f5f7); }
.app-right-drawer__body {
  flex: 1;
  overflow-y: auto;
  padding: 10px;
  display: flex;
  flex-direction: column;
}
.app-right-drawer__section + .app-right-drawer__section { margin-top: 16px; }
.app-right-drawer__section-title {
  font: var(--an-font-micro);
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-muted);
  margin-bottom: 6px;
}
.app-right-drawer__stat {
  display: flex;
  justify-content: space-between;
  padding: 6px 2px;
  font: var(--an-font-body);
  color: var(--an-muted-foreground, #8e8e93);
}
.app-right-drawer__stat b {
  color: var(--text, #f5f5f7);
  font-weight: 600;
}
/* nodes-37 V2: 画布节点包行 */
.app-right-drawer__pkg {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 5px 2px;
  font: var(--an-font-body);
  color: var(--an-muted-foreground, #8e8e93);
}
.app-right-drawer__pkg-empty {
  padding: 6px 2px;
  font: var(--an-font-body);
  color: var(--text-muted);
}
.app-right-drawer__pkg-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.app-right-drawer__pkg-count {
  color: var(--text, #f5f5f7);
  font-weight: 600;
  margin-left: 8px;
}
.app-right-drawer__link {
  width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--an-radius-m);
  background: var(--content-bg, rgba(255, 255, 255, 0.06));
  color: var(--text, #f5f5f7);
  font: var(--an-font-body);
  text-align: left;
  cursor: pointer;
  transition: border-color 0.14s ease, background 0.14s ease;
}
.app-right-drawer__link:hover {
  border-color: var(--an-primary, #2d9089);
  background: var(--content-hover-bg, rgba(255, 255, 255, 0.10));
}

/* 抽屉过渡 (对称) */
.drawer-slide-right-enter-active,
.drawer-slide-right-leave-active {
  transition: transform 0.22s ease;
}
.drawer-slide-right-enter-from,
.drawer-slide-right-leave-to {
  transform: translateX(100%);
}
/* 批次 3 · 窄屏抽屉不顶满：仅 <=639 生效 */
@media (max-width: 639px) {
  .app-right-drawer { width: calc(100vw - 24px); max-width: calc(100vw - 24px); }
}
</style>