<!--
  SettingsSkillsPanel.vue — 设置 →「技能」管理页
  ============================================================================
  来源：skill-skills.ts 注释明确要求「设置页技能管理：用户上传 / 手动添加」，但设置分类表缺失。
  本面板直接复用 skills 注册表：启停、删除、添加自定义技能，与聊天 `/` 建议和助手技能勾选共用同一真相源。
-->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  addCustomSkill,
  hydrateSkills,
  listSkills,
  removeSkill,
  setSkillEnabled,
  skillSyncError,
  type Skill,
} from '../node-packages/skill/core/skill-skills.ts'

const props = defineProps<{ settings?: Record<string, unknown>; onClose?: () => void }>()
void props

const rows = ref<Skill[]>([])
const query = ref('')
const loading = ref(true)
const adding = ref(false)
const busy = ref('')
const error = ref('')
const draftName = ref('')
const draftDescription = ref('')
const draftTemplate = ref('')
const pendingRemove = ref('')

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return rows.value
  return rows.value.filter((s) => `${s.name} ${s.description}`.toLowerCase().includes(q))
})
const enabledCount = computed(() => rows.value.filter((s) => s.enabled).length)

function refreshList(): void {
  rows.value = listSkills().slice()
}

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    await hydrateSkills()
    refreshList()
  } catch (e) {
    error.value = `读取技能失败：${e instanceof Error ? e.message : String(e)}`
  } finally {
    loading.value = false
  }
}

async function toggle(skill: Skill): Promise<void> {
  busy.value = `toggle:${skill.name}`
  await setSkillEnabled(skill.name, !skill.enabled)
  refreshList()
  busy.value = ''
}

async function askRemove(name: string): Promise<void> {
  if (pendingRemove.value !== name) {
    pendingRemove.value = name
    return
  }
  busy.value = `remove:${name}`
  const r = await removeSkill(name)
  if (!r.ok) error.value = r.error || '删除失败'
  refreshList()
  pendingRemove.value = ''
  busy.value = ''
}

function startAdd(): void {
  adding.value = true
  draftName.value = ''
  draftDescription.value = ''
  draftTemplate.value = ''
  error.value = ''
}
function cancelAdd(): void {
  adding.value = false
  error.value = ''
}
async function submitAdd(): Promise<void> {
  const name = draftName.value.trim()
  if (!name) {
    error.value = '请填写技能名'
    return
  }
  busy.value = 'add'
  error.value = ''
  const r = await addCustomSkill({ name, description: draftDescription.value.trim(), template: draftTemplate.value })
  if (!r.ok) error.value = r.error || '添加失败'
  else adding.value = false
  refreshList()
  busy.value = ''
}

onMounted(() => { void load() })
</script>

<template>
  <div class="ssp">
    <div class="ssp__head">
      <div>
        <div class="ssp__title">技能管理</div>
        <div class="ssp__hint">已启用 {{ enabledCount }}/{{ rows.length }} · 与聊天 / 命令和助手技能勾选共用同一份注册表</div>
      </div>
      <div class="ssp__head-actions">
        <button class="ssp__btn" type="button" title="刷新技能列表" @click="load">刷新</button>
        <button class="ssp__btn ssp__btn--primary" type="button" @click="startAdd">添加技能</button>
      </div>
    </div>

    <form v-if="adding" class="ssp__create" @submit.prevent="submitAdd">
      <input v-model="draftName" class="ssp__input" placeholder="技能名（唯一，必填）" maxlength="48" />
      <input v-model="draftDescription" class="ssp__input" placeholder="一句话描述（显示在 / 建议里）" maxlength="120" />
      <textarea v-model="draftTemplate" class="ssp__textarea" rows="3" placeholder="提示词模板（可选）"></textarea>
      <div class="ssp__create-actions">
        <button class="ssp__btn ssp__btn--primary" type="submit" :disabled="busy === 'add'">{{ busy === 'add' ? '添加中…' : '保存技能' }}</button>
        <button class="ssp__btn" type="button" :disabled="busy === 'add'" @click="cancelAdd">取消</button>
      </div>
    </form>

    <div v-if="error || skillSyncError" class="ssp__err">{{ error || skillSyncError }}</div>

    <input v-model="query" class="ssp__input ssp__search" placeholder="搜索技能" />
    <div v-if="loading" class="ssp__state">加载中…</div>
    <div v-else-if="!filtered.length" class="ssp__state">{{ rows.length ? '没有匹配的技能' : '还没有技能，点「添加技能」创建。' }}</div>
    <ul v-else class="ssp__list">
      <li v-for="skill in filtered" :key="skill.name" class="ssp__row">
        <div class="ssp__meta">
          <div class="ssp__name-line">
            <span class="ssp__name">{{ skill.name }}</span>
            <span class="ssp__badge">{{ skill.source === 'custom' ? '自定义' : skill.source === 'extension' ? '扩展' : '内置' }}</span>
          </div>
          <div class="ssp__desc">{{ skill.description || '（无描述）' }}</div>
        </div>
        <div class="ssp__actions">
          <button
            class="ssp__btn"
            :class="{ 'ssp__btn--primary': skill.enabled }"
            type="button"
            :disabled="busy === `toggle:${skill.name}`"
            :title="skill.enabled ? '点击停用' : '点击启用'"
            @click="toggle(skill)"
          >{{ skill.enabled ? '已启用' : '已停用' }}</button>
          <button
            class="ssp__btn ssp__btn--danger"
            type="button"
            :disabled="busy === `remove:${skill.name}`"
            :title="pendingRemove === skill.name ? '再次点击确认删除' : '删除技能'"
            @click="askRemove(skill.name)"
          >{{ pendingRemove === skill.name ? '确认删除' : '删除' }}</button>
        </div>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.ssp { display: flex; flex-direction: column; gap: 10px; color: var(--an-card-foreground, #e6e6e6); min-width: 0; }
.ssp__head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
.ssp__title { font-size: var(--an-text-sm, 13px); font-weight: 600; }
.ssp__hint { margin-top: 2px; font-size: 11px; color: var(--an-muted-foreground, #9aa0a6); }
.ssp__head-actions { display: flex; gap: 6px; }
.ssp__btn { border: 1px solid var(--an-border, rgba(255,255,255,.14)); border-radius: var(--an-radius-mm, 6px); background: var(--an-card, transparent); color: var(--an-muted-foreground, #9aa0a6); font: inherit; font-size: var(--an-text-xs, 12px); padding: 4px 8px; cursor: pointer; white-space: nowrap; }
.ssp__btn:hover:not(:disabled) { color: var(--an-card-foreground, #fff); border-color: var(--an-primary, #2d9089); }
.ssp__btn:disabled { opacity: .55; cursor: default; }
.ssp__btn--primary { background: var(--an-primary, #2d9089); border-color: var(--an-primary, #2d9089); color: #fff; }
.ssp__btn--danger:hover:not(:disabled) { color: #fff; border-color: var(--an-destructive, #e5534b); background: var(--an-destructive, #e5534b); }
.ssp__create { display: flex; flex-direction: column; gap: 6px; padding: 8px; border: 1px solid var(--an-border, rgba(255,255,255,.14)); border-radius: var(--an-radius-mm, 8px); }
.ssp__input, .ssp__textarea { width: 100%; box-sizing: border-box; border: 1px solid var(--an-border, rgba(255,255,255,.14)); border-radius: var(--an-radius-mm, 6px); background: var(--an-background, transparent); color: var(--an-card-foreground, #fff); font: inherit; font-size: var(--an-text-xs, 12px); padding: 5px 7px; outline: none; resize: vertical; }
.ssp__input:focus, .ssp__textarea:focus { border-color: var(--an-primary, #2d9089); }
.ssp__create-actions { display: flex; gap: 6px; }
.ssp__err { color: var(--an-destructive, #e5534b); font-size: var(--an-text-xs, 12px); }
.ssp__state { padding: 12px 4px; color: var(--an-muted-foreground, #9aa0a6); font-size: var(--an-text-sm, 13px); }
.ssp__list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.ssp__row { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 10px; border: 1px solid var(--an-border, rgba(255,255,255,.1)); border-radius: var(--an-radius-mm, 8px); }
.ssp__meta { min-width: 0; }
.ssp__name-line { display: flex; align-items: center; gap: 6px; }
.ssp__name { font-size: var(--an-text-sm, 13px); font-weight: 600; }
.ssp__badge { font-size: 10px; color: var(--an-muted-foreground, #9aa0a6); border: 1px solid var(--an-border, rgba(255,255,255,.14)); border-radius: 999px; padding: 0 6px; }
.ssp__desc { margin-top: 2px; font-size: var(--an-text-xs, 12px); color: var(--an-muted-foreground, #9aa0a6); word-break: break-word; }
.ssp__actions { display: flex; gap: 6px; flex: 0 0 auto; }
</style>
