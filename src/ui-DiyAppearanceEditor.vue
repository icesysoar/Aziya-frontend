<template>
  <div class="dae-root" data-diy-editor :data-diy-node-id="props.nodeId || ''">
    <div class="dae-target-row">
      <span class="dae-target-label" data-diy-target-title>目标：{{ props.nodeTitle || props.nodeId || '未选择模块' }}</span>
      <button type="button" class="dae-btn dae-btn--ghost" data-diy-reset title="清除此模块的全部 DIY 外观，恢复壳默认" @click="onReset">还原默认</button>
    </div>

    <div class="dae-preset-row">
      <select v-model="selectedPresetId" class="dae-select" data-diy-preset-select>
        <option value="" disabled>选择造型方案…</option>
        <optgroup label="内置方案（DSH / WorkBuddy / Trae / EvoX）">
          <option v-for="p in builtinPresets" :key="p.id" :value="'builtin:' + p.id">{{ p.name }}</option>
        </optgroup>
        <optgroup v-if="customPresets.length" label="我的造型方案">
          <option v-for="p in customPresets" :key="p.id" :value="'custom:' + p.id">{{ p.name }}</option>
        </optgroup>
      </select>
      <button type="button" class="dae-btn" data-diy-apply-preset :disabled="!selectedPresetId" @click="applySelectedPreset">套用</button>
    </div>
    <div class="dae-preset-save-row">
      <input v-model="newPresetName" class="dae-input" type="text" placeholder="方案名（存后可跨模块复用）" data-diy-preset-name />
      <button type="button" class="dae-btn" data-diy-save-preset @click="saveAsPreset">存为方案</button>
      <button type="button" class="dae-btn dae-btn--ghost" data-diy-toggle-io @click="ioOpen = !ioOpen">{{ ioOpen ? '收起' : '导入/导出' }}</button>
    </div>
    <div v-if="statusMsg" class="dae-status" data-diy-status>{{ statusMsg }}</div>
    <div v-if="ioOpen" class="dae-io-box">
      <textarea v-model="ioText" class="dae-textarea" rows="4" placeholder="粘贴 DiyAppearanceSpec JSON（颜色仅 var(--an-*)）…" data-diy-io-text></textarea>
      <div class="dae-io-actions">
        <button type="button" class="dae-btn" data-diy-import @click="importJson">导入 JSON</button>
        <button type="button" class="dae-btn dae-btn--ghost" data-diy-export @click="exportJson">导出当前</button>
      </div>
    </div>

    <!-- 舞台点选元素快捷造型卡 -->
    <div v-if="focusSelector" class="dae-focus-card" data-diy-focus-card>
      <div class="dae-focus-head">
        <span class="dae-section-title">已选元素</span>
        <button type="button" class="dae-btn dae-btn--ghost dae-btn--sm" data-diy-focus-clear @click="clearFocusRule">清除此元素 DIY</button>
      </div>
      <code class="dae-focus-sel" data-diy-focus-selector>{{ focusSelector }}</code>
      <div class="dae-focus-cur">当前：圆角 {{ focusElementStyle?.borderRadius || '—' }} · 内边距 {{ focusElementStyle?.padding || '—' }} · 字号 {{ focusElementStyle?.fontSize || '—' }}</div>
      <div class="dae-quick-grid">
        <label class="dae-quick-item">
          <span class="dae-quick-label">元素背景</span>
          <select class="dae-select" data-diy-focus-bg @change="setFocusBg(($event.target as HTMLSelectElement).value); ($event.target as HTMLSelectElement).value=''">
            <option value="">选壳背景 token…</option>
            <option v-for="t in SURFACE_TOKENS" :key="t" :value="t">{{ t }}</option>
          </select>
        </label>
        <label class="dae-quick-item">
          <span class="dae-quick-label">元素文字色</span>
          <select class="dae-select" data-diy-focus-color @change="setFocusColor(($event.target as HTMLSelectElement).value); ($event.target as HTMLSelectElement).value=''">
            <option value="">选壳文字 token…</option>
            <option v-for="t in TEXT_TOKENS" :key="t" :value="t">{{ t }}</option>
          </select>
        </label>
      </div>
      <div class="dae-focus-actions">
        <button type="button" class="dae-btn dae-btn--sm" data-diy-focus-radius-dec @click="nudgeFocusPx('border-radius', -4, 0)">圆角 -4</button>
        <button type="button" class="dae-btn dae-btn--sm" data-diy-focus-radius-inc @click="nudgeFocusPx('border-radius', 4, 0)">圆角 +4</button>
        <button type="button" class="dae-btn dae-btn--sm" data-diy-focus-radius-pill @click="patchFocusDecl('border-radius', '999px')">胶囊</button>
        <button type="button" class="dae-btn dae-btn--sm" data-diy-focus-pad-tight @click="patchFocusDecl('padding', '4px 8px')">紧凑</button>
        <button type="button" class="dae-btn dae-btn--sm" data-diy-focus-pad-loose @click="patchFocusDecl('padding', '16px 24px')">宽松</button>
      </div>
      <div class="dae-focus-actions">
        <button type="button" class="dae-btn dae-btn--sm" data-diy-focus-font-dec @click="nudgeFocusPx('font-size', -1, 10)">字号 -1</button>
        <button type="button" class="dae-btn dae-btn--sm" data-diy-focus-font-inc @click="nudgeFocusPx('font-size', 1, 10)">字号 +1</button>
        <button type="button" class="dae-btn dae-btn--sm" data-diy-focus-border @click="patchFocusDecl('border', '1px solid var(--an-border)')">细边框</button>
        <button type="button" class="dae-btn dae-btn--sm" data-diy-focus-toggle-hide @click="toggleFocusHidden">{{ focusElementStyle?.display === 'none' ? '恢复显示' : '隐藏元素' }}</button>
      </div>
    </div>

    <!-- 快速外观：颜色只选壳 token（跟随主题），结构/尺寸/排版自由调 -->
    <div class="dae-section-title">模块造型（颜色取自壳标准，随壳主题）</div>
    <div class="dae-quick-grid">
      <label class="dae-quick-item">
        <span class="dae-quick-label">背景表面</span>
        <select class="dae-select" data-diy-token-bg :value="tokenOf(localRoot.background || localTokens['--an-card'])" @change="setBgToken(($event.target as HTMLSelectElement).value)">
          <option value="">（跟随默认）</option>
          <option v-for="t in SURFACE_TOKENS" :key="t" :value="t">{{ t }}</option>
        </select>
      </label>
      <label class="dae-quick-item">
        <span class="dae-quick-label">文字色</span>
        <select class="dae-select" data-diy-token-color :value="tokenOf(localRoot.color)" @change="setColorToken(($event.target as HTMLSelectElement).value)">
          <option value="">（跟随默认）</option>
          <option v-for="t in TEXT_TOKENS" :key="t" :value="t">{{ t }}</option>
        </select>
      </label>
      <label v-for="f in LENGTH_FIELDS" :key="f.key" class="dae-quick-item">
        <span class="dae-quick-label">{{ f.label }}</span>
        <input
          class="dae-input"
          type="text"
          :value="localRoot[f.prop] || ''"
          :placeholder="f.placeholder"
          :data-diy-quick="f.key"
          @change="setRootProp(f.prop, ($event.target as HTMLInputElement).value)"
        />
      </label>
    </div>

    <!-- 元素/区域规则（任意相对选择器 → 造型属性；颜色只准 var(--an-*)） -->
    <div class="dae-section-head">
      <span class="dae-section-title">元素与区域规则</span>
      <button type="button" class="dae-btn dae-btn--sm" data-diy-add-rule @click="addRule">+ 规则</button>
    </div>
    <div v-if="!localRules.length" class="dae-empty">暂无自定义规则。点「+ 规则」写相对选择器（如 .composer 或 .btn:hover）微调任意内部元素。</div>
    <div v-for="(rule, rIdx) in localRules" :key="rIdx" class="dae-rule" :data-diy-rule-index="rIdx">
      <div class="dae-rule-head">
        <input
          class="dae-input dae-mono"
          type="text"
          :value="rule.selector"
          placeholder="相对选择器，如 .card 或 .btn:hover"
          :data-diy-rule-selector="rIdx"
          @change="setRuleSelector(rIdx, ($event.target as HTMLInputElement).value)"
        />
        <button type="button" class="dae-btn dae-btn--ghost dae-btn--sm" :data-diy-del-rule="rIdx" title="删除此规则" @click="removeRule(rIdx)">×</button>
      </div>
      <div v-for="(decl, dIdx) in rule.decls" :key="dIdx" class="dae-decl-row">
        <input
          class="dae-input dae-mono dae-decl-prop"
          type="text"
          :value="decl.prop"
          placeholder="属性"
          :data-diy-decl-prop="`${rIdx}-${dIdx}`"
          @change="setDeclProp(rIdx, dIdx, ($event.target as HTMLInputElement).value)"
        />
        <input
          class="dae-input dae-mono dae-decl-val"
          type="text"
          :value="decl.value"
          placeholder="颜色仅 var(--an-*)"
          :data-diy-decl-val="`${rIdx}-${dIdx}`"
          @change="setDeclValue(rIdx, dIdx, ($event.target as HTMLInputElement).value)"
        />
        <button type="button" class="dae-btn dae-btn--ghost dae-btn--sm" @click="removeDecl(rIdx, dIdx)">×</button>
      </div>
      <div class="dae-rule-foot">
        <button type="button" class="dae-btn dae-btn--ghost dae-btn--sm" :data-diy-add-decl="rIdx" @click="addDecl(rIdx)">+ 属性</button>
        <button type="button" class="dae-btn dae-btn--ghost dae-btn--sm" @click="applyRulePreset(rIdx, 'card')">圆角卡片</button>
        <button type="button" class="dae-btn dae-btn--ghost dae-btn--sm" @click="applyRulePreset(rIdx, 'hide')">隐藏</button>
      </div>
    </div>

    <div class="dae-section-title">自定义 CSS（限定本模块作用域，颜色仅 var(--an-*)）</div>
    <textarea
      class="dae-textarea dae-mono"
      rows="3"
      :value="localCss"
      placeholder=".composer { border-radius: 16px; }&#10;.title:hover { color: var(--an-primary); }"
      data-diy-css
      @change="setRawCss(($event.target as HTMLTextAreaElement).value)"
    ></textarea>
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { normalizeDiyAppearance, type DiyAppearanceSpec } from './core-diy-appearance.ts'
import {
  listBuiltinDiyPresets,
  listCustomDiyPresets,
  parseDiyPresetJson,
  saveCustomDiyPreset,
  type DiyPreset,
} from './core-diy-presets.ts'

const props = defineProps<{
  value?: unknown
  nodeId?: string
  nodeTitle?: string
  focusSelector?: string
  focusElementStyle?: Record<string, string>
}>()
const emit = defineEmits<{
  (e: 'update', next: Record<string, unknown> | null): void
}>()

const SURFACE_TOKENS = [
  '--an-bg', '--an-card', '--an-bg-soft', '--an-muted', '--an-hover', '--an-popover', '--an-primary',
]
const TEXT_TOKENS = [
  '--an-card-foreground', '--an-foreground', '--an-muted-foreground', '--an-primary', '--an-primary-foreground',
]
const LENGTH_FIELDS = [
  { key: 'radius', label: '圆角', prop: 'border-radius', placeholder: '如 12px' },
  { key: 'padding', label: '内边距', prop: 'padding', placeholder: '如 8px 12px' },
  { key: 'margin', label: '外边距', prop: 'margin', placeholder: '如 0 auto' },
  { key: 'fontSize', label: '字号', prop: 'font-size', placeholder: '如 14px' },
  { key: 'lineHeight', label: '行高', prop: 'line-height', placeholder: '如 1.5' },
  { key: 'gap', label: '元素间距', prop: 'gap', placeholder: '如 8px' },
  { key: 'maxWidth', label: '最大宽度', prop: 'max-width', placeholder: '如 720px' },
] as const

type DeclRow = { prop: string; value: string }
type RuleRow = { selector: string; decls: DeclRow[] }

const builtinPresets = listBuiltinDiyPresets()
const customPresets = ref<DiyPreset[]>(listCustomDiyPresets())
const selectedPresetId = ref('')
const newPresetName = ref('')
const statusMsg = ref('')
const ioOpen = ref(false)
const ioText = ref('')

const localRoot = ref<Record<string, string>>({})
const localTokens = ref<Record<string, string>>({})
const localRules = ref<RuleRow[]>([])
const localCss = ref('')

function clone<T>(v: T): T { return JSON.parse(JSON.stringify(v)) as T }

let lastEmittedNormalized = ''
let lastWatchedNodeId = ''

watch(() => [props.value, props.nodeId], () => {
  const normJson = JSON.stringify(normalizeDiyAppearance(props.value) ?? null)
  if (props.nodeId === lastWatchedNodeId && lastEmittedNormalized && normJson === lastEmittedNormalized) return
  lastWatchedNodeId = props.nodeId || ''
  const spec = normalizeDiyAppearance(props.value)
  localRoot.value = spec?.root ? clone(spec.root) : {}
  localTokens.value = spec?.tokens ? clone(spec.tokens) : {}
  localCss.value = spec?.css || ''
  localRules.value = spec?.rules
    ? Object.entries(spec.rules).map(([sel, d]) => ({
        selector: sel,
        decls: Object.entries(d).map(([prop, value]) => ({ prop, value })),
      }))
    : []
}, { immediate: true, deep: true })

function emitFromLocal(): void {
  const rules: Record<string, Record<string, string>> = {}
  for (const r of localRules.value) {
    const sel = r.selector.trim()
    if (!sel) continue
    const decls: Record<string, string> = {}
    for (const d of r.decls) {
      if (d.prop.trim() && d.value.trim()) decls[d.prop.trim()] = d.value.trim()
    }
    if (Object.keys(decls).length) rules[sel] = decls
  }
  const candidate: Record<string, unknown> = { version: 1 }
  if (Object.keys(localTokens.value).length) candidate.tokens = clone(localTokens.value)
  if (Object.keys(localRoot.value).length) candidate.root = clone(localRoot.value)
  if (Object.keys(rules).length) candidate.rules = rules
  if (localCss.value.trim()) candidate.css = localCss.value
  const clean = normalizeDiyAppearance(candidate)
  lastEmittedNormalized = JSON.stringify(clean ?? null)
  emit('update', clean ? (clean as unknown as Record<string, unknown>) : null)
}

function tokenOf(cssVal?: string): string {
  const m = /^var\((--an-[a-z0-9-]+)\)$/.exec(String(cssVal || '').trim())
  return m ? m[1] : ''
}

function setBgToken(tok: string): void {
  if (tok) {
    localRoot.value.background = `var(${tok})`
    localTokens.value['--an-card'] = `var(${tok})`
  } else {
    delete localRoot.value.background
    delete localTokens.value['--an-card']
  }
  emitFromLocal()
}

function setColorToken(tok: string): void {
  if (tok) {
    localRoot.value.color = `var(${tok})`
    localTokens.value['--an-card-foreground'] = `var(${tok})`
  } else {
    delete localRoot.value.color
    delete localTokens.value['--an-card-foreground']
  }
  emitFromLocal()
}

function setRootProp(prop: string, raw: string): void {
  const v = raw.trim()
  if (v) localRoot.value[prop] = v
  else delete localRoot.value[prop]
  emitFromLocal()
}

function setRuleSelector(idx: number, sel: string): void {
  if (!localRules.value[idx]) return
  localRules.value[idx].selector = sel
  emitFromLocal()
}

function removeRule(idx: number): void {
  localRules.value.splice(idx, 1)
  emitFromLocal()
}

function addRule(): void {
  localRules.value.push({
    selector: '.card',
    decls: [{ prop: 'border-radius', value: '12px' }],
  })
  emitFromLocal()
}

function setDeclProp(rIdx: number, dIdx: number, prop: string): void {
  const row = localRules.value[rIdx]?.decls[dIdx]
  if (!row) return
  row.prop = prop
  emitFromLocal()
}

function setDeclValue(rIdx: number, dIdx: number, value: string): void {
  const row = localRules.value[rIdx]?.decls[dIdx]
  if (!row) return
  row.value = value
  emitFromLocal()
}

function addDecl(rIdx: number): void {
  const r = localRules.value[rIdx]
  if (!r) return
  r.decls.push({ prop: 'padding', value: '8px' })
  emitFromLocal()
}

function removeDecl(rIdx: number, dIdx: number): void {
  localRules.value[rIdx]?.decls.splice(dIdx, 1)
  emitFromLocal()
}

function applyRulePreset(rIdx: number, kind: 'card' | 'hide'): void {
  const r = localRules.value[rIdx]
  if (!r) return
  if (kind === 'card') {
    r.decls = [
      { prop: 'background-color', value: 'var(--an-card)' },
      { prop: 'border', value: '1px solid var(--an-border)' },
      { prop: 'border-radius', value: '12px' },
      { prop: 'padding', value: '12px' },
    ]
  } else {
    r.decls = [{ prop: 'display', value: 'none' }]
  }
  emitFromLocal()
}

function setRawCss(css: string): void {
  localCss.value = css
  emitFromLocal()
}

function mutateFocusRule(mutate: (map: Map<string, string>) => void): void {
  const sel = (props.focusSelector || '').trim()
  if (!sel) return
  let row = localRules.value.find((r) => r.selector.trim() === sel)
  if (!row) {
    row = { selector: sel, decls: [] }
    localRules.value.push(row)
  }
  const map = new Map<string, string>()
  for (const d of row.decls) if (d.prop.trim()) map.set(d.prop.trim(), d.value)
  mutate(map)
  row.decls = Array.from(map.entries()).map(([prop, value]) => ({ prop, value }))
  if (!row.decls.length) localRules.value = localRules.value.filter((r) => r !== row)
  emitFromLocal()
}

function patchFocusDecl(prop: string, value: string): void {
  mutateFocusRule((m) => { if (value) m.set(prop, value); else m.delete(prop) })
}

function nudgeFocusPx(prop: string, delta: number, min: number): void {
  const curMap: Record<string, string> = {
    'border-radius': props.focusElementStyle?.borderRadius || '',
    'font-size': props.focusElementStyle?.fontSize || '',
  }
  const cur = parseFloat(curMap[prop] || '') || min
  const next = Math.max(min, Math.round(cur + delta))
  patchFocusDecl(prop, `${next}px`)
}

function setFocusBg(tok: string): void {
  if (tok) patchFocusDecl('background-color', `var(${tok})`)
}
function setFocusColor(tok: string): void {
  if (tok) patchFocusDecl('color', `var(${tok})`)
}
function toggleFocusHidden(): void {
  if (props.focusElementStyle?.display === 'none') patchFocusDecl('display', '')
  else patchFocusDecl('display', 'none')
}
function clearFocusRule(): void {
  const sel = (props.focusSelector || '').trim()
  if (!sel) return
  localRules.value = localRules.value.filter((r) => r.selector.trim() !== sel)
  emitFromLocal()
}

function applySelectedPreset(): void {
  const [group, id] = selectedPresetId.value.split(':')
  const all = group === 'builtin' ? builtinPresets : customPresets.value
  const preset = all.find((p) => p.id === id)
  if (!preset) return
  if (!preset.spec) {
    onReset()
    return
  }
  emit('update', clone(preset.spec) as unknown as Record<string, unknown>)
  statusMsg.value = `已套用「${preset.name}」`
}

function onReset(): void {
  emit('update', null)
  statusMsg.value = '已恢复壳默认外观'
}

function saveAsPreset(): void {
  const clean = normalizeDiyAppearance(props.value)
  const res = saveCustomDiyPreset(newPresetName.value, clean)
  if (!res.ok) { statusMsg.value = res.error || '保存失败'; return }
  customPresets.value = listCustomDiyPresets()
  if (res.preset) selectedPresetId.value = `custom:${res.preset.id}`
  newPresetName.value = ''
  statusMsg.value = `已保存方案「${res.preset?.name}」，可套用到任意模块`
}

function importJson(): void {
  const res = parseDiyPresetJson(ioText.value)
  if (!res.ok) { statusMsg.value = `导入失败：${res.error}`; return }
  emit('update', res.spec ? (clone(res.spec) as unknown as Record<string, unknown>) : null)
  statusMsg.value = '已导入并套用 DIY 造型'
}

function exportJson(): void {
  const clean: DiyAppearanceSpec | null = normalizeDiyAppearance(props.value)
  ioText.value = JSON.stringify(clean || { version: 1 }, null, 2)
}
</script>

<style scoped>
.dae-root {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 6px 0 8px;
  font: var(--an-font-body);
  color: var(--an-card-foreground);
}
.dae-target-row, .dae-preset-row, .dae-preset-save-row, .dae-section-head, .dae-rule-head, .dae-rule-foot, .dae-io-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}
.dae-target-row, .dae-section-head { justify-content: space-between; }
.dae-target-label {
  font-size: var(--an-text-xs);
  font-weight: 600;
  color: var(--an-muted-foreground);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dae-section-title {
  margin-top: 4px;
  font-size: var(--an-text-xs);
  font-weight: 600;
  color: var(--an-muted-foreground);
}
.dae-input, .dae-select, .dae-textarea {
  box-sizing: border-box;
  min-width: 0;
  padding: 4px 6px;
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-sm);
  background: var(--an-input-bg, var(--an-bg));
  color: var(--an-card-foreground);
  font: var(--an-font-caption);
}
.dae-input:focus, .dae-select:focus, .dae-textarea:focus {
  outline: 1px solid var(--an-primary);
  outline-offset: -1px;
}
.dae-preset-row .dae-select { flex: 1 1 auto; }
.dae-preset-save-row .dae-input { flex: 1 1 auto; }
.dae-textarea { width: 100%; resize: vertical; }
.dae-mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: var(--an-text-xs); }
.dae-btn {
  flex: 0 0 auto;
  padding: 4px 8px;
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-sm);
  background: var(--an-bg-soft);
  color: var(--an-card-foreground);
  font: var(--an-font-caption);
  cursor: pointer;
}
.dae-btn:hover:not(:disabled) { background: var(--an-hover); }
.dae-btn:disabled { opacity: 0.5; cursor: default; }
.dae-btn--ghost { background: transparent; border-color: transparent; }
.dae-btn--sm { padding: 2px 6px; }
.dae-status { font: var(--an-font-caption); color: var(--an-primary); }
.dae-io-box { display: flex; flex-direction: column; gap: 4px; }
.dae-quick-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px 8px;
}
.dae-quick-item { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.dae-quick-label { font-size: var(--an-text-xs); color: var(--an-muted-foreground); }
.dae-rule {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px;
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-sm);
  background: var(--an-bg-soft);
}
.dae-rule-head .dae-input { flex: 1 1 auto; }
.dae-decl-row { display: flex; align-items: center; gap: 4px; }
.dae-decl-prop { flex: 0 0 38%; }
.dae-decl-val { flex: 1 1 auto; }
.dae-empty { font: var(--an-font-caption); color: var(--an-muted-foreground); }
.dae-focus-card {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 6px;
  border: 1px solid var(--an-primary);
  border-radius: var(--an-radius-sm);
  background: var(--an-bg-soft);
}
.dae-focus-head { display: flex; align-items: center; justify-content: space-between; }
.dae-focus-sel {
  font-size: var(--an-text-xs);
  color: var(--an-primary);
  word-break: break-all;
}
.dae-focus-cur { font: var(--an-font-caption); color: var(--an-muted-foreground); }
.dae-focus-actions { display: flex; flex-wrap: wrap; gap: 4px; }
</style>
