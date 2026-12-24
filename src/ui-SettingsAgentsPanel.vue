<!--
  SettingsAgentsPanel.vue — 设置 →「助手」管理页（唯一入口承接 ctx.navigate settings.agents / 助手摘要「设置」）
  ============================================================================
  由来：SettingsModal 的分类表一度只剩 模型/扩展/通用/主题/快捷键/关于，包侧「管理助手（设置）」
  落到通用页且无高亮分类。本面板把名册 + 编辑卡接回设置窗：
    · 左侧：助手名册（头像/名称/英文名）+ 新建助手 + 刷新；
    · 右侧：AssistantProfileCard（compact，与助手节点/右栏同一份可编辑实现）；
    · 落点：settings-focus.agentId 指定哪位就选哪位，否则取 effectiveId / 名册首位。
-->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import AssistantProfileCard from './ui-AssistantProfileCard.vue'
import { buildConnectionConfig } from './core-connection-config.ts'
import { readSettingsFocus, SETTINGS_FOCUS_EVENT } from './core-settings-focus.ts'
import { useAgentStore } from '../node-packages/agent/core/agent.ts'
import { agentCreate } from '../node-packages/agent/core/agent-agents.ts'
import { avatarLetterFor, isAvatarImage, resolveAvatarSrc } from '../node-packages/agent/core/agent-avatar.ts'

const props = defineProps<{ settings?: Record<string, unknown>; onClose?: () => void }>()
void props

const cfg = buildConnectionConfig()
const agentStore = useAgentStore()
const selectedId = ref('')
const loading = ref(true)
const error = ref('')
const creating = ref(false)
const draftName = ref('')
const draftEnglish = ref('')
const createError = ref('')
const creatingBusy = ref(false)

const agents = computed(() => agentStore.agents || [])

function ensureSelection(preferred = ''): void {
  const focusId = readSettingsFocus()?.agentId || ''
  const candidates = [preferred, selectedId.value, focusId, agentStore.effectiveId(''), agents.value[0]?.id || '']
  const hit = candidates.find((id) => !!id && agents.value.some((a) => a.id === id))
  selectedId.value = hit || ''
}

async function load(force = false): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    await agentStore.refresh()
    ensureSelection()
    if (!selectedId.value) error.value = ''
  } catch (e) {
    error.value = `读取助手列表失败：${e instanceof Error ? e.message : String(e)}`
  } finally {
    loading.value = false
  }
  void force
}

function onAgentsUpdated(): void {
  void agentStore.refresh().then(() => ensureSelection()).catch(() => null)
}
function onFocusEvent(e?: Event): void {
  const detail = (e as CustomEvent | undefined)?.detail as { agentId?: string } | undefined
  if (detail?.agentId) ensureSelection(String(detail.agentId))
}

function startCreate(): void {
  creating.value = true
  draftName.value = ''
  draftEnglish.value = ''
  createError.value = ''
}
function cancelCreate(): void {
  creating.value = false
  createError.value = ''
}
async function submitCreate(): Promise<void> {
  const name = draftName.value.trim()
  const english = draftEnglish.value.trim()
  if (!name) {
    createError.value = '请填写助手显示名'
    return
  }
  creatingBusy.value = true
  createError.value = ''
  try {
    const result = (await agentCreate(cfg, english ? { name, englishName: english } : { name })) as unknown as {
      ok?: boolean
      error?: string
      agent?: { id?: string; name?: string }
      id?: string
    }
    if (result && result.ok === false) throw new Error(String(result.error || '创建失败'))
    await agentStore.refresh()
    const newId = String(result?.agent?.id || result?.id || '')
    ensureSelection(newId)
    if (!newId) ensureSelection()
    creating.value = false
  } catch (e) {
    createError.value = `创建失败：${e instanceof Error ? e.message : String(e)}`
  } finally {
    creatingBusy.value = false
  }
}

onMounted(() => {
  void load()
  window.addEventListener('openaziya:agents-updated', onAgentsUpdated)
  window.addEventListener(SETTINGS_FOCUS_EVENT, onFocusEvent)
})
onBeforeUnmount(() => {
  window.removeEventListener('openaziya:agents-updated', onAgentsUpdated)
  window.removeEventListener(SETTINGS_FOCUS_EVENT, onFocusEvent)
})
</script>

<template>
  <div class="sag">
    <aside class="sag__list">
      <div class="sag__head">
        <div class="sag__title">助手管理</div>
        <div class="sag__head-actions">
          <button class="sag__btn" type="button" title="刷新助手列表" @click="load(true)">刷新</button>
          <button class="sag__btn sag__btn--primary" type="button" @click="startCreate">新建助手</button>
        </div>
      </div>

      <form v-if="creating" class="sag__create" @submit.prevent="submitCreate">
        <input v-model="draftName" class="sag__input" placeholder="显示名（必填）" maxlength="32" />
        <input v-model="draftEnglish" class="sag__input" placeholder="英文名 / 目录名（可选）" maxlength="32" />
        <div v-if="createError" class="sag__err">{{ createError }}</div>
        <div class="sag__create-actions">
          <button class="sag__btn sag__btn--primary" type="submit" :disabled="creatingBusy">{{ creatingBusy ? '创建中…' : '创建' }}</button>
          <button class="sag__btn" type="button" :disabled="creatingBusy" @click="cancelCreate">取消</button>
        </div>
      </form>

      <div v-if="loading" class="sag__state">加载中…</div>
      <div v-else-if="error" class="sag__state sag__state--err">{{ error }}</div>
      <div v-else-if="!agents.length" class="sag__state">还没有助手，点「新建助手」开始。</div>
      <ul v-else class="sag__items">
        <li v-for="agent in agents" :key="agent.id">
          <button
            class="sag__item"
            :class="{ 'is-active': agent.id === selectedId }"
            type="button"
            :title="agent.id"
            @click="selectedId = agent.id"
          >
            <span class="sag__avatar">
              <img v-if="isAvatarImage(agent.yuan)" :src="resolveAvatarSrc(agent.yuan)" alt="" />
              <template v-else>{{ avatarLetterFor(agent.yuan, agent.name || '助手', 'A') }}</template>
            </span>
            <span class="sag__meta">
              <span class="sag__name">{{ agent.name || agent.id }}</span>
              <span class="sag__sub">{{ agent.id }}</span>
            </span>
          </button>
        </li>
      </ul>
    </aside>

    <section class="sag__detail">
      <AssistantProfileCard v-if="selectedId" :key="selectedId" :agent-id="selectedId" compact />
      <div v-else class="sag__state">从左侧选择一位助手查看与编辑档案。</div>
    </section>
  </div>
</template>

<style scoped>
.sag { display: grid; grid-template-columns: 220px minmax(0, 1fr); gap: 16px; min-height: 100%; color: var(--an-card-foreground, #e6e6e6); }
.sag__list { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.sag__head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.sag__title { font-size: var(--an-text-sm, 13px); font-weight: 600; }
.sag__head-actions { display: flex; gap: 6px; }
.sag__btn { border: 1px solid var(--an-border, rgba(255,255,255,.14)); border-radius: var(--an-radius-mm, 6px); background: var(--an-card, transparent); color: var(--an-muted-foreground, #9aa0a6); font: inherit; font-size: var(--an-text-xs, 12px); padding: 4px 8px; cursor: pointer; white-space: nowrap; }
.sag__btn:hover:not(:disabled) { color: var(--an-card-foreground, #fff); border-color: var(--an-primary, #2d9089); }
.sag__btn:disabled { opacity: .55; cursor: default; }
.sag__btn--primary { background: var(--an-primary, #2d9089); border-color: var(--an-primary, #2d9089); color: #fff; }
.sag__create { display: flex; flex-direction: column; gap: 6px; padding: 8px; border: 1px solid var(--an-border, rgba(255,255,255,.14)); border-radius: var(--an-radius-mm, 8px); }
.sag__input { width: 100%; box-sizing: border-box; border: 1px solid var(--an-border, rgba(255,255,255,.14)); border-radius: var(--an-radius-mm, 6px); background: var(--an-background, transparent); color: var(--an-card-foreground, #fff); font: inherit; font-size: var(--an-text-xs, 12px); padding: 5px 7px; outline: none; }
.sag__input:focus { border-color: var(--an-primary, #2d9089); }
.sag__create-actions { display: flex; gap: 6px; }
.sag__err { color: var(--an-destructive, #e5534b); font-size: var(--an-text-xs, 12px); }
.sag__state { padding: 12px 4px; color: var(--an-muted-foreground, #9aa0a6); font-size: var(--an-text-sm, 13px); }
.sag__state--err { color: var(--an-destructive, #e5534b); }
.sag__items { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; overflow: auto; }
.sag__item { width: 100%; display: flex; align-items: center; gap: 8px; padding: 6px 8px; border: 1px solid transparent; border-radius: var(--an-radius-mm, 8px); background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.sag__item:hover { background: var(--an-hover, rgba(255,255,255,.05)); }
.sag__item.is-active { background: var(--an-active, rgba(45,144,137,.16)); border-color: var(--an-primary, #2d9089); }
.sag__avatar { width: 26px; height: 26px; border-radius: 50%; overflow: hidden; flex: 0 0 26px; display: inline-flex; align-items: center; justify-content: center; background: var(--an-card, rgba(255,255,255,.08)); color: var(--an-card-foreground, #fff); font-size: var(--an-text-xs, 12px); }
.sag__avatar img { width: 100%; height: 100%; object-fit: cover; }
.sag__meta { min-width: 0; display: flex; flex-direction: column; }
.sag__name { font-size: var(--an-text-sm, 13px); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sag__sub { font-size: 11px; color: var(--an-muted-foreground, #9aa0a6); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sag__detail { min-width: 0; }
</style>
