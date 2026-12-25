<!--
  ui-AssetManagerPanel.vue — 设置 →「资产库」（Asset Manager 式蓝图资产管理入口）
  ============================================================================
  列出各来源的蓝图资产：名字 / 版本 / 来源库 / 内置或本地 / 可用状态；
  同名多版本可切换当前生效版本（走 blueprint-discovery 的 useBlueprintDefinition 判据，
  画布与搜索按名字解析时跟着所选那份走）；本地副本可卸载，内置资产卸载按钮不可用。
  数据判据在 node-blueprint-manager.ts::assetLibraryEntries / uninstallAssetLibraryEntry。
-->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  assetLibraryEntries,
  loadBlueprintDefs,
  uninstallAssetLibraryEntry,
} from './node-blueprint-manager.ts'
import { useBlueprintDefinition } from './blueprint-discovery.ts'
import { nodeRegistry } from './node-package-registry.ts'

interface AssetLibraryRow {
  id: string
  name: string
  stem: string
  label: string
  internalName: string
  namespace: string
  category: string
  version: number
  assetVersion: string
  typeVersion: number | string
  source: 'user' | 'workflow' | 'builtin'
  library: string
  libraryLabel: string
  builtin: boolean
  local: boolean
  uninstallable: boolean
  available: boolean
  status: string
  availabilityReason: string
  missingDeps?: string[]
  missingPackages?: string[]
  recoveryReason?: string
  openable?: boolean
  openNotice?: string
  isActive: boolean
  key: string
  versionCount: number
}

const props = defineProps<{ settings?: Record<string, unknown>; onClose?: () => void }>()
void props

const defs = ref<Record<string, unknown>>({})
const query = ref('')
const loading = ref(true)
const error = ref('')
const notice = ref('')
const busy = ref('')
const pendingUninstall = ref('')
// 节点包安装/卸载/启停后触发清单重算（缺依赖自动标红 / 补齐自动转回可用，无需重启或重开面板）
const installedBump = ref(0)
const offRegistryEvents: Array<() => void> = []

const allRows = computed<AssetLibraryRow[]>(() => {
  void installedBump.value
  return assetLibraryEntries(defs.value) as unknown as AssetLibraryRow[]
})

const rows = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return allRows.value
  return allRows.value.filter((r) =>
    `${r.name} ${r.stem} ${r.internalName} ${r.libraryLabel} v${r.version} ${r.assetVersion}`.toLowerCase().includes(q))
})

const activeCount = computed(() => allRows.value.filter((r) => r.isActive).length)

async function refresh(force = false): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const r = await loadBlueprintDefs(force)
    defs.value = { ...(r.defs || {}) }
  } catch (e) {
    error.value = '读取蓝图资产失败：' + (e instanceof Error ? e.message : String(e))
  } finally {
    loading.value = false
  }
}

function activate(row: AssetLibraryRow): void {
  if (busy.value || row.isActive || !row.available) return
  error.value = ''
  if (!useBlueprintDefinition(row.id, defs.value)) {
    error.value = `切换失败：清单里找不到「${row.name}」（${row.id}）`
    return
  }
  // 重新赋值触发清单重算（isActive 从同一份 preferred 判据派生）
  defs.value = { ...defs.value }
  notice.value = `已切换「${row.stem}」当前生效版本为 v${row.version}（${row.assetVersion}）`
}

async function askUninstall(row: AssetLibraryRow): Promise<void> {
  if (row.builtin || busy.value) return
  if (pendingUninstall.value !== row.id) {
    pendingUninstall.value = row.id
    notice.value = ''
    return
  }
  busy.value = 'uninstall:' + row.id
  error.value = ''
  notice.value = ''
  const r = await uninstallAssetLibraryEntry(row.id, defs.value)
  if (!r.ok) {
    error.value = r.error || '卸载失败'
  } else {
    notice.value = `已卸载本地副本「${row.name}」（${row.id}）`
    await refresh(false)
  }
  pendingUninstall.value = ''
  busy.value = ''
}

function cancelPending(row: AssetLibraryRow): void {
  if (pendingUninstall.value === row.id) pendingUninstall.value = ''
}

onMounted(() => {
  void refresh(true)
  for (const ev of ['package:registered', 'package:unregistered', 'package:enabled', 'package:disabled']) {
    offRegistryEvents.push(nodeRegistry.on(ev, () => { installedBump.value++ }))
  }
})

onBeforeUnmount(() => {
  for (const off of offRegistryEvents) { try { off() } catch { /* 已卸载的订阅忽略 */ } }
  offRegistryEvents.length = 0
})
</script>

<template>
  <div class="alpha-settings__panel amp">
    <h3 class="alpha-settings__panel-title">资产库</h3>
    <div class="alpha-settings__panel-desc">
      Asset Manager 式蓝图资产清单：共 {{ allRows.length }} 项，当前生效 {{ activeCount }} 项。每行可看名字、版本、来源库、内置/本地与可用状态；同名多版本可选一份生效，本地副本可卸载，内置资产只读不可卸载。
    </div>

    <div class="amp__bar">
      <input v-model="query" class="alpha-settings__input amp__search" placeholder="搜索资产名 / 内部名 / 来源库" />
      <button class="alpha-settings__btn" type="button" :disabled="loading" title="重新读取蓝图清单" @click="refresh(true)">刷新</button>
    </div>

    <div v-if="error" class="amp__err">{{ error }}</div>
    <div v-else-if="notice" class="amp__notice">{{ notice }}</div>

    <div v-if="loading" class="alpha-settings__panel-desc amp__state">加载中…</div>
    <div v-else-if="!rows.length" class="alpha-settings__panel-desc amp__state">
      {{ allRows.length ? '没有匹配的资产' : '资产库还是空的：保存一份蓝图后这里会出现。' }}
    </div>
    <div v-else class="amp__list">
      <div
        v-for="row in rows"
        :key="row.id"
        class="alpha-settings__row amp__row"
        :class="{ 'is-active': row.isActive, 'is-unavailable': !row.available }"
        :data-asset-id="row.id"
      >
        <div class="alpha-settings__row-info amp__meta">
          <div class="alpha-settings__row-label amp__name-line">
            <span class="amp__name">{{ row.name }}</span>
            <span class="amp__tag amp__tag--version" :title="'类型版本 ' + row.typeVersion + ' / 资产版本 ' + row.assetVersion">v{{ row.version }} · {{ row.assetVersion }}</span>
            <span class="amp__tag" :class="row.builtin ? 'amp__tag--builtin' : 'amp__tag--local'">{{ row.builtin ? '内置' : '本地' }}</span>
            <span class="amp__tag" :class="row.available ? 'amp__tag--ok' : 'amp__tag--bad'">{{ row.status }}</span>
            <span v-if="row.isActive" class="amp__tag amp__tag--active">当前生效</span>
          </div>
          <div class="alpha-settings__row-desc amp__desc">
            <span>来源库：{{ row.libraryLabel }}</span>
            <span v-if="row.versionCount > 1" class="amp__multi">同名 {{ row.versionCount }} 个版本</span>
            <span class="amp__internal" :title="row.internalName">{{ row.internalName }}</span>
            <span v-if="row.availabilityReason && !(row.missingDeps && row.missingDeps.length)" class="amp__reason" :class="{ 'amp__reason--bad': !row.available }">{{ row.availabilityReason }}</span>
          </div>
          <div v-if="row.missingDeps && row.missingDeps.length" class="amp__missing" role="alert">
            缺少节点包：<strong class="amp__missing-names">{{ row.missingDeps.join('、') }}</strong>
            <span class="amp__missing-hint">（请安装对应节点包后点击刷新，或重新打开资产库；补齐后自动恢复可用）</span>
          </div>
        </div>
        <div class="amp__actions">
          <button
            class="alpha-settings__btn amp__btn"
            type="button"
            :disabled="busy !== '' || row.isActive || !row.available"
            :title="row.isActive ? '已是当前生效版本' : '把这份设为同名资产当前生效版本'"
            @click="activate(row)"
          >{{ row.isActive ? '使用中' : '使用此版本' }}</button>
          <button
            class="alpha-settings__btn amp__btn amp__btn--danger"
            :class="{ 'is-confirm': pendingUninstall === row.id }"
            type="button"
            :disabled="row.builtin || busy === `uninstall:${row.id}`"
            :title="row.builtin ? '内置资产不可卸载' : (pendingUninstall === row.id ? '再次点击确认卸载本地副本' : '卸载本地副本')"
            @click="askUninstall(row)"
            @blur="cancelPending(row)"
          >{{ row.builtin ? '内置不可卸载' : (pendingUninstall === row.id ? '确认卸载' : '卸载本地副本') }}</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.amp { display: flex; flex-direction: column; min-width: 0; }
.amp__bar { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; }
.amp__bar .alpha-settings__btn { flex: none; height: 34px; white-space: nowrap; }
.amp__search { flex: 1 1 auto; min-width: 0; height: 34px; }
.amp__err { margin: 6px 0; font: var(--an-font-caption); color: var(--an-error, var(--an-danger)); }
.amp__notice { margin: 6px 0; font: var(--an-font-caption); color: var(--text-muted); }
.amp__state { margin: 10px 0; }
.amp__list { display: flex; flex-direction: column; }
.amp__row { gap: 12px; align-items: flex-start; }
.amp__row.is-active { background: color-mix(in srgb, var(--an-primary, #4f8cff) 8%, transparent); }
.amp__row.is-unavailable .amp__name { color: var(--text-muted); }
.amp__meta { flex: 1 1 auto; min-width: 0; }
.amp__name-line { display: flex; align-items: baseline; flex-wrap: wrap; gap: 6px; }
.amp__name { font: var(--an-font-body); color: var(--an-card-foreground); }
.amp__tag { font: var(--an-font-caption); color: var(--text-muted); border: 1px solid var(--border-subtle); border-radius: var(--an-radius-sm); padding: 0 4px; white-space: nowrap; }
.amp__tag--builtin { color: var(--an-warning, #c08a2e); }
.amp__tag--local { color: var(--text-muted); }
.amp__tag--ok { color: var(--an-success, #2f9e6e); }
.amp__tag--bad { color: var(--an-error, var(--an-danger)); }
.amp__tag--active { color: var(--an-primary, #4f8cff); border-color: currentColor; }
.amp__desc { display: flex; flex-wrap: wrap; gap: 4px 10px; font: var(--an-font-caption); color: var(--text-muted); }
.amp__reason--bad { color: var(--an-error, var(--an-danger)); }
.amp__missing { margin-top: 4px; font: var(--an-font-caption); color: var(--an-error, var(--an-danger)); }
.amp__missing-names { font-weight: 600; word-break: break-all; }
.amp__missing-hint { color: var(--text-muted); }
.amp__internal { font-family: var(--an-font-mono, monospace); word-break: break-all; }
.amp__actions { flex: none; display: flex; align-items: center; gap: 6px; }
.amp__btn { height: 28px; padding: 0 8px; white-space: nowrap; }
.amp__btn:disabled { opacity: .45; cursor: not-allowed; }
.amp__btn--danger:not(:disabled) { color: var(--an-error, var(--an-danger)); }
.amp__btn--danger.is-confirm:not(:disabled) { border-color: currentColor; }
</style>
