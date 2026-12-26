<!--
  AssistantSummary.vue — 助手默认视图（2026-10-26 用户口径：默认只露头像 / 名称 / 人格，设置点进去再改）
  ============================================================================
  谁在用：助手节点板块（应用态）与右栏「助手信息」。
  为什么单独一份：此前这两个地方直接铺 <AssistantProfileCard>（整张设置卡，含四块折叠），
  用户要的是「像正规软件」——默认一屏只回答「这是谁」，其余收进独立的设置页。
  数据仍与档案卡同源：名册（stores/agent）+ agentConfigGet + buildAgentPersonaPrompt
  （人格预览就是每轮真正喂给模型的那段原文，不自造第二种口径）。
  「设置」= 写 settings-focus（分类 agents + 这位 id）再开设置窗；设置页据此直接落到 Ta。
-->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useOverlayDismiss } from './ui-overlay-manager.ts'
import { buildConnectionConfig } from './core-connection-config.ts'
import { agentConfigGet } from '../node-packages/agent/core/agent-agents.ts'
import type { AgentConfig } from '../node-packages/agent/core/agent-agents.ts'
import { buildAgentPersonaPrompt } from '../node-packages/agent/core/agent-persona.ts'
import { writeSettingsFocus } from './core-settings-focus.ts'
import { useAgentStore } from '../node-packages/agent/core/agent.ts'
import TakeoverBadge from './ui-TakeoverBadge.vue'
import AssistantIdentityRow from './ui-AssistantIdentityRow.vue'
const props = withDefaults(defineProps<{
  agentId: string
  /** 节点板块要能换人；右栏只读生效助手，不给换（换人走输入栏 chip） */
  switchable?: boolean
  /** 宿主自带「编辑/设置」入口时关掉这颗钮（如「设置 → 助手」的概览页） */
  showSettings?: boolean
  /** 只要「这是谁」那一行头（助手节点把人格交给下方可编辑的档案卡）；默认连人格摘要一起画 */
  showPersona?: boolean
  /**
   * 头像可换（2026-11-18 用户：「助手节点上面没办法设置助手的头像」）——
   * 传 true = 头像变按钮，点了发 `avatar` 事件；宿主接去档案卡的 openAvatarPicker()，
   * 裁剪 / 上传 / 写档案仍只有档案卡那一条写路径，本组件不自己发请求。
   */
  avatarEditable?: boolean
  /** 改名入口（名字旁的笔）：助手节点传 true；右栏这类只读宿主保持缺省 false，别把窄栏再挤乱 */
  nameEditable?: boolean
}>(), { switchable: false, showSettings: true, showPersona: true, avatarEditable: false, nameEditable: false })

const emit = defineEmits<{ select: [id: string]; avatar: [] }>()

const cfg = buildConnectionConfig()
const agentStore = useAgentStore()
const raw = ref<AgentConfig | null>(null)
const menuOpen = ref(false)

const rosterItem = computed(() => agentStore.agents.find((a) => a.id === props.agentId) || null)
const shownName = computed(() => String(rosterItem.value?.name || raw.value?.name || props.agentId || '助手'))
const avatarValue = computed(() => String(rosterItem.value?.yuan || raw.value?.avatar || ''))
const personaText = computed(() => (raw.value ? buildAgentPersonaPrompt(raw.value) : ''))
/** 外层只给摘要；超过四行的完整原文在设置页里读 */
const personaLong = computed(() => personaText.value.length > 180)

async function load(): Promise<void> {
  const id = props.agentId
  if (!id) { raw.value = null; return }
  await agentStore.ensure().catch(() => null)
  const c = await agentConfigGet(cfg, id).catch(() => null)
  if (props.agentId !== id) return
  raw.value = c
}
watch(() => props.agentId, () => { menuOpen.value = false; void load() }, { immediate: true })

function onAgentsUpdated(): void {
  void agentStore.refresh().catch(() => null)
  void load()
}
// 统一浮层管理器：外点/Esc/打开别的菜单时收起
useOverlayDismiss({
  id: 'assistant-switch-menu',
  kind: 'menu',
  active: () => menuOpen.value,
  root: () => document.querySelector('[data-overlay="assistant-switch"]'),
  trigger: () => document.querySelector('.asum__switch'),
  onDismiss: () => { menuOpen.value = false },
})
onMounted(() => {
  window.addEventListener('openaziya:agents-updated', onAgentsUpdated)
})
onBeforeUnmount(() => {
  window.removeEventListener('openaziya:agents-updated', onAgentsUpdated)
})

function pick(id: string): void {
  menuOpen.value = false
  emit('select', id)
}

/** 「设置」= 写落点 + 开设置；2026-11-12 起统一走主窗内浮窗（不再开独立辅助窗） */
function openSettings(): void {
  if (!props.agentId) return
  writeSettingsFocus('agent', props.agentId)
  // 这条事件桥由 App.vue 接住（onOpenSettingsEvent → openSettings → 主窗内浮窗），
  // 纯浏览器与桌面壳同一条路，不再分叉去开第二颗渲染进程。
  window.dispatchEvent(new CustomEvent('alpha-open-settings', { detail: { category: 'agent', agentId: props.agentId } }))
}
</script>

<template>
  <section class="asum">
    <div v-if="!agentId" class="asum__empty">还没有助手 —— 到「设置 → 助手」新建一个。</div>
    <template v-else>
      <header class="asum__hero">
        <!-- 身份行 = 共用件（2026-11-18「一个 UI 全部统一」）：点脸换头像、名字旁的笔改名，
             与「设置 → 助手」的档案卡是同一份；这里只额外挂「切换助手」这些宿主动作。 -->
        <AssistantIdentityRow
          :agent-id="agentId"
          :name="shownName"
          :folder="agentId"
          :avatar="avatarValue"
          :avatar-editable="avatarEditable"
          :name-editable="nameEditable"
          @avatar="emit('avatar')"
        >
          <template #avatar-badge><TakeoverBadge :agent="rosterItem" placement="corner" /></template>
          <template #badges><TakeoverBadge :agent="rosterItem" :with-time="false" /></template>
          <template #actions>
            <div v-if="switchable || showSettings || $slots.actions" class="asum__acts">
              <div v-if="switchable" class="asum__switch">
                <button class="asum__btn" type="button" :aria-expanded="menuOpen" @click.stop="menuOpen = !menuOpen">切换助手</button>
                <div v-if="menuOpen" class="asum__menu alpha-select-pop" data-overlay="assistant-switch" role="listbox" aria-label="切换助手">
                  <div class="alpha-select-pop__list">
                    <button
                      v-for="a in agentStore.agents"
                      :key="a.id"
                      class="asum__menu-item alpha-select-pop__item"
                      :class="{ 'is-active': a.id === agentId }"
                      type="button"
                      role="option"
                      :aria-selected="a.id === agentId"
                      @click.stop="pick(a.id)"
                    ><span class="alpha-select-pop__item-label">{{ a.name || a.id }}</span
                      ><svg v-if="a.id === agentId" class="alpha-select-pop__check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg
                      ></button>
                    <div v-if="!agentStore.agents.length" class="asum__menu-empty alpha-select-pop__item--hint">暂无助手（检查后端连接）</div>
                  </div>
                </div>
              </div>
              <slot name="actions" />
              <button v-if="showSettings" class="asum__btn asum__btn--primary" type="button" title="到「设置 → 助手」改这位的档案" @click="openSettings">设置</button>
            </div>
          </template>
        </AssistantIdentityRow>
      </header>

      <div v-if="showPersona" class="asum__persona">
        <div class="asum__persona-head">
          <span class="asum__persona-title">人格</span>
          <span v-if="personaLong" class="asum__hint">摘要 · 完整内容在设置</span>
        </div>
        <p class="asum__persona-text" :class="{ 'is-empty': !personaText }" :title="personaText || undefined">
          {{ personaText || '还没写人格 —— 点右上角「设置」补一段，它会成为每轮对话的自述。' }}
        </p>
      </div>
    </template>
  </section>
</template>

<style scoped>
.asum {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
}
.asum__empty { padding: 14px; font-size: var(--an-text-sm); color: var(--an-muted-foreground, #8e8e93); }

.asum__hero {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px;
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-lg);
  background: var(--an-card, #fff);
}
.asum__acts { display: flex; align-items: center; gap: 6px; flex: 0 0 auto; }
.asum__btn {
  height: 28px;
  padding: 0 12px;
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-mm);
  background: var(--an-card, #fff);
  color: var(--an-card-foreground, #f5f5f7);
  font-size: var(--an-text-sm);
  cursor: pointer;
}
.asum__btn:hover { background: var(--an-hover, rgba(0, 0, 0, 0.05)); }
.asum__btn--primary { border-color: transparent; background: var(--an-primary, #2d9089); color: #fff; }
.asum__btn--primary:hover { background: var(--an-primary, #2d9089); opacity: 0.92; }
.asum__switch { position: relative; }
.asum__menu {
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  z-index: 60;
  min-width: 160px;
  max-height: 220px;
}
.asum__menu-item { font-size: var(--an-text-sm); }
.asum__menu-empty { padding: 8px; font-size: var(--an-text-sm); color: var(--an-muted-foreground, #8e8e93); }

.asum__persona {
  padding: 12px;
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-lg);
  background: var(--an-card, #fff);
  min-height: 0;
}
.asum__persona-head { display: flex; align-items: baseline; gap: 8px; margin-bottom: 6px; }
.asum__persona-title { font-size: var(--an-text-sm); font-weight: 600; color: var(--an-card-foreground, #f5f5f7); }
.asum__hint { font-size: var(--an-text-xs); color: var(--an-muted-foreground, #8e8e93); }
.asum__persona-text {
  margin: 0;
  font-size: var(--an-text-sm);
  line-height: 1.7;
  color: var(--an-card-foreground, #f5f5f7);
  white-space: pre-wrap;
  word-break: break-word;
  display: -webkit-box;
  -webkit-line-clamp: 4;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.asum__persona-text.is-empty { color: var(--an-muted-foreground, #8e8e93); }
/* 多端适配（批次 2）：原 480px 断点收编为规范档 639（<640 操作钮纵向） */
@media (max-width: 639px) {
  .asum__acts { flex-direction: column; align-items: stretch; }
}
</style>
