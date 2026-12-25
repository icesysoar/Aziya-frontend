<!--
  SettingsSkillsPanel.vue — 设置 →「技能」管理页
  ============================================================================
  来源：skill-skills.ts 注释明确要求「设置页技能管理：用户上传 / 手动添加」，但设置分类表缺失。
  本面板直接复用 skills 注册表：启停、删除、添加自定义技能，与聊天 `/` 建议和助手技能勾选共用同一真相源。
  视觉：复用壳设置页既有 `.alpha-settings__*` 面板/行/输入/开关结构，保持与其它设置分类一致。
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
  if (busy.value) return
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
  <div class="alpha-settings__panel ssp">
    <h3 class="alpha-settings__panel-title">技能</h3>
    <div class="alpha-settings__panel-desc">
      管理对话与助手中可调用的技能，已启用 {{ enabledCount }} / {{ rows.length }} 项。
    </div>

    <div class="ssp__bar">
      <input v-model="query" class="alpha-settings__input ssp__search" placeholder="搜索技能" />
      <button class="alpha-settings__btn" type="button" title="刷新技能列表" @click="load">刷新</button>
      <button class="alpha-settings__btn alpha-settings__btn--primary" type="button" @click="startAdd">添加技能</button>
    </div>

    <form v-if="adding" class="ssp__form" @submit.prevent="submitAdd">
      <div class="ssp__field">
        <label class="ssp__field-label">技能名</label>
        <input v-model="draftName" class="alpha-settings__input" placeholder="唯一名称，必填" maxlength="48" />
      </div>
      <div class="ssp__field">
        <label class="ssp__field-label">描述</label>
        <input v-model="draftDescription" class="alpha-settings__input" placeholder="一句话描述，显示在 / 建议里" maxlength="120" />
      </div>
      <div class="ssp__field">
        <label class="ssp__field-label">提示词</label>
        <textarea v-model="draftTemplate" class="alpha-settings__textarea" rows="3" placeholder="提示词模板（可选）"></textarea>
      </div>
      <div class="ssp__form-actions">
        <button class="alpha-settings__btn alpha-settings__btn--primary" type="submit" :disabled="busy === 'add'">{{ busy === 'add' ? '添加中…' : '保存技能' }}</button>
        <button class="alpha-settings__btn" type="button" :disabled="busy === 'add'" @click="cancelAdd">取消</button>
      </div>
    </form>

    <div v-if="error || skillSyncError" class="ssp__err">{{ error || skillSyncError }}</div>

    <div v-if="loading" class="alpha-settings__panel-desc ssp__state">加载中…</div>
    <div v-else-if="!filtered.length" class="alpha-settings__panel-desc ssp__state">
      {{ rows.length ? '没有匹配的技能' : '还没有技能，点「添加技能」创建。' }}
    </div>
    <div v-else class="ssp__list">
      <div v-for="skill in filtered" :key="skill.name" class="alpha-settings__row ssp__row">
        <div class="alpha-settings__row-info ssp__meta">
          <div class="alpha-settings__row-label ssp__name-line">
            <span class="ssp__name">{{ skill.name }}</span>
            <span v-if="skill.source === 'custom'" class="ssp__tag">自定义</span>
          </div>
          <div class="alpha-settings__row-desc ssp__desc" :title="skill.description || ''">{{ skill.description || '暂无描述' }}</div>
        </div>
        <div class="ssp__actions">
          <button
            class="ssp__remove"
            :class="{ 'is-confirm': pendingRemove === skill.name }"
            type="button"
            :disabled="busy === `remove:${skill.name}`"
            :title="pendingRemove === skill.name ? '再次点击确认删除' : '删除技能'"
            @click="askRemove(skill.name)"
          >
            <template v-if="pendingRemove === skill.name">确认删除</template>
            <svg v-else viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M2.8 4.4h10.4M6.2 4.4V3a.9.9 0 0 1 .9-.9h1.8a.9.9 0 0 1 .9.9v1.4M4.2 4.4l.6 8.1a1 1 0 0 0 1 .9h4.4a1 1 0 0 0 1-.9l.6-8.1M6.6 7v3.6M9.4 7v3.6" />
            </svg>
          </button>
          <label class="alpha-switch" :title="skill.enabled ? '点击停用' : '点击启用'">
            <input
              type="checkbox"
              :checked="skill.enabled"
              :disabled="busy === `toggle:${skill.name}`"
              @change="toggle(skill)"
            />
            <span class="alpha-switch__slider"></span>
          </label>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ssp { display: flex; flex-direction: column; min-width: 0; }
.ssp__bar { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; }
.ssp__bar .alpha-settings__btn { flex: none; height: 34px; white-space: nowrap; }
.ssp__search { flex: 1 1 auto; min-width: 0; height: 34px; }
.ssp__form { display: flex; flex-direction: column; gap: 8px; padding: 4px 0 14px; border-bottom: 1px solid var(--border-subtle); }
.ssp__field { display: flex; align-items: flex-start; gap: 12px; }
.ssp__field-label { flex: 0 0 56px; padding-top: 8px; font: var(--an-font-caption); color: var(--text-muted); }
.ssp__form-actions { display: flex; gap: 8px; padding-left: 68px; }
.ssp__err { margin: 8px 0 4px; font: var(--an-font-caption); color: var(--an-error, var(--an-danger)); }
.ssp__state { margin: 10px 0; }
.ssp__list { display: flex; flex-direction: column; }
.ssp__row { gap: 12px; }
.ssp__meta { flex: 1 1 auto; }
.ssp__name-line { display: flex; align-items: baseline; gap: 6px; }
.ssp__name { font: var(--an-font-body); color: var(--an-card-foreground); }
.ssp__tag { font: var(--an-font-caption); color: var(--text-muted); }
.ssp__desc { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.ssp__actions { flex: none; display: flex; align-items: center; gap: 6px; }
.ssp__remove { display: inline-flex; align-items: center; justify-content: center; min-width: 24px; height: 24px; padding: 0 4px; border: 0; border-radius: var(--an-radius-sm); background: transparent; color: var(--text-muted); font: var(--an-font-caption); cursor: pointer; opacity: .6; }
.ssp__row:hover .ssp__remove,
.ssp__remove:focus-visible { opacity: 1; }
.ssp__remove:hover:not(:disabled) { color: var(--an-error, var(--an-danger)); background: color-mix(in srgb, var(--an-error, var(--an-danger)) 12%, transparent); }
.ssp__remove:disabled { opacity: .4; cursor: default; }
.ssp__remove.is-confirm { opacity: 1; width: auto; padding: 0 6px; color: var(--an-error, var(--an-danger)); }
.ssp__remove svg { width: 14px; height: 14px; }
.ssp__actions :deep(.alpha-switch input:disabled + .alpha-switch__slider) { opacity: .55; cursor: default; }
</style>
