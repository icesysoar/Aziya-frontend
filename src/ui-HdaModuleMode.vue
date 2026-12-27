<script setup lang="ts">
import { computed, defineComponent, h, ref } from 'vue'
import { availableModulesOf, normalizeModulePorts, type AppearanceModuleSpec, type ModuleSpec } from './hda-module-spec.ts'
import type { ModuleChain } from './hda-module-compose.ts'
import type { AppearancePreviewResult } from './hda-module-appearance-preview.ts'
import { renderNodeTile } from './node-tile-view.ts'

const props = defineProps<{
  chain: ModuleChain | null
  modules: Array<ModuleSpec | AppearanceModuleSpec>
  preview: AppearancePreviewResult | null
  issues?: string[]
}>()

const emit = defineEmits<{
  (e: 'add-module', moduleId: string, index?: number): void
  (e: 'move-module', from: number, to: number): void
  (e: 'remove-module', idOrIndex: number | string): void
  (e: 'select-appearance', idOrPreset: string): void
}>()

const dragPayload = ref('')

const functionalModules = computed(() => (props.modules || []).filter((m) =>
  m && (m as ModuleSpec).kind !== 'appearance' && !(m as AppearanceModuleSpec).presetId) as ModuleSpec[])

const appearanceModules = computed(() => (props.modules || []).filter((m) =>
  m && ((m as ModuleSpec).kind === 'appearance' || !!(m as AppearanceModuleSpec).presetId)) as AppearanceModuleSpec[])

const usableModules = computed(() => {
  const chain = props.chain
  if (!chain) return []
  const list = functionalModules.value
  const last = chain.modules[chain.modules.length - 1]
  const lastSpec = last ? list.find((m) => m.id === last.moduleId || m.id === last.type) : null
  const outputs = lastSpec ? normalizeModulePorts(lastSpec.outputs, 'output') : []
  return availableModulesOf(list, { outputs }).usable
})

const moduleTitle = (m: { id?: unknown; title?: unknown; label?: unknown }) => String(m.title || m.label || m.id || '')
const moduleSub = (m: ModuleSpec) => {
  const ins = normalizeModulePorts(m.inputs, 'input')
  const outs = normalizeModulePorts(m.outputs, 'output')
  return `${ins.map((p) => p.type).join('/') || '—'} → ${outs.map((p) => p.type).join('/') || '—'}`
}

const activeAppearance = computed(() => {
  const p = props.preview
  const chain = props.chain
  return String(p?.presetId || p?.moduleId || chain?.appearanceId || '')
})

const parmEntries = computed(() => {
  const p = props.preview
  if (!p?.ok) return [] as Array<{ key: string; label: string }>
  if (Array.isArray(p.parms) && p.parms.length) {
    return p.parms.map((row) => ({ key: row.key, label: row.label || row.key }))
  }
  const order = p.parmInterface?.order || []
  const entries = p.parmInterface?.entries || {}
  return order.filter((k) => !entries[k]?.hidden).map((k) => ({ key: k, label: entries[k]?.label || k }))
})

const PreviewTile = defineComponent({
  name: 'HdaModulePreviewTile',
  setup() {
    return () => {
      const p = props.preview
      if (!p?.ok) return null
      const label = String(p.label || '预览')
      return h('div', {
        class: 'hda-module-preview-tile alpha-node alpha-node--blueprint alpha-node--bp-tile',
        'data-shape': String(p.shape || 'rect'),
        style: '--node-color: var(--an-type-blueprint);',
      }, [
        renderNodeTile(label, null, { id: 'hda-module-preview', data: { shape: p.shape, title: label } }, {
          displayTitle: label,
          shapeName: String(p.shape || 'rect'),
          iconOverride: 'blueprint',
        }),
      ])
    }
  },
})

function setDrag(e: DragEvent, payload: string) {
  dragPayload.value = payload
  try {
    e.dataTransfer?.setData('text/plain', payload)
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
  } catch { /* drag payload unavailable in jsdom */ }
}

function readDrop(e: DragEvent): string {
  try { return e.dataTransfer?.getData('text/plain') || dragPayload.value } catch { return dragPayload.value }
}

function onAvailableDragStart(m: ModuleSpec, e: DragEvent) {
  setDrag(e, `module:${m.id}`)
}

function onRowDragStart(index: number, e: DragEvent) {
  setDrag(e, `move:${index}`)
}

function onDropAt(e: DragEvent, index: number) {
  const payload = readDrop(e)
  dragPayload.value = ''
  if (payload.startsWith('module:')) emit('add-module', payload.slice(7), index)
  else if (payload.startsWith('move:')) emit('move-module', Number(payload.slice(5)), index)
}

function addAtEnd(m: ModuleSpec) {
  emit('add-module', m.id, props.chain?.modules.length ?? 0)
}

function rowTitle(m: ModuleChain['modules'][number]) {
  return String(m.title || m.moduleId || m.type || m.id)
}

function rowPorts(m: ModuleChain['modules'][number]) {
  const spec = functionalModules.value.find((s) => s.id === m.moduleId || s.id === m.type)
  return spec ? moduleSub(spec) : String(m.type || m.moduleId)
}
</script>

<template>
  <section class="hda-module-mode" data-hda-module-mode>
    <section class="hda-module-pane hda-module-pane--available" data-hda-module-pane="available" aria-label="可用模块">
      <header class="hda-module-pane__head">
        <span class="hda-module-pane__title">可用模块</span>
        <span class="hda-module-pane__sub">拖入右侧模块栈</span>
      </header>
      <div class="hda-module-pane__scroll">
        <div v-if="usableModules.length" class="hda-module-list">
          <div
            v-for="m in usableModules"
            :key="m.id"
            class="hda-module-card"
            draggable="true"
            :data-hda-module-item="m.id"
            @dragstart="onAvailableDragStart(m, $event)"
          >
            <button
              type="button"
              class="hda-module-card__add"
              :data-hda-module-add="m.id"
              :title="`添加 ${moduleTitle(m)}`"
              @click="addAtEnd(m)"
            >
              <span class="hda-module-card__title">{{ moduleTitle(m) }}</span>
              <span class="hda-module-card__sub">{{ moduleSub(m) }}</span>
            </button>
          </div>
        </div>
        <div v-else class="hda-module-empty" data-hda-module-available-empty>当前没有可用模块。</div>
      </div>
    </section>

    <section class="hda-module-pane hda-module-pane--stack" data-hda-module-pane="stack" aria-label="模块栈">
      <header class="hda-module-pane__head">
        <span class="hda-module-pane__title">模块栈</span>
        <span class="hda-module-pane__sub">单列 · 拖动调序 · 自动串联</span>
        <span class="hda-module-pane__count" data-hda-module-count>{{ chain?.modules.length || 0 }}</span>
      </header>
      <div
        class="hda-module-pane__scroll hda-module-stack"
        data-hda-module-stack
        @dragover.prevent
        @drop.prevent="onDropAt($event, chain?.modules.length || 0)"
      >
        <template v-if="chain?.modules.length">
          <div
            v-for="(m, idx) in chain.modules"
            :key="m.id"
            class="hda-module-stack-row"
            :class="{ 'is-auto': m.autoProvided }"
            draggable="true"
            :data-hda-module-row="m.id"
            :data-hda-module-index="idx"
            @dragstart="onRowDragStart(idx, $event)"
            @dragover.prevent
            @drop.stop.prevent="onDropAt($event, idx)"
          >
            <span class="hda-module-stack-row__index">{{ idx + 1 }}</span>
            <div class="hda-module-stack-row__body">
              <span class="hda-module-stack-row__title">{{ rowTitle(m) }}</span>
              <span class="hda-module-stack-row__sub">{{ rowPorts(m) }}<template v-if="m.autoProvided"> · 自动配备</template></span>
            </div>
            <div class="hda-module-stack-row__actions">
              <button
                type="button"
                class="hda-module-iconbtn"
                :data-hda-module-up="idx"
                :disabled="idx === 0"
                title="上移"
                aria-label="上移"
                @click="emit('move-module', idx, idx - 1)"
              >↑</button>
              <button
                type="button"
                class="hda-module-iconbtn"
                :data-hda-module-down="idx"
                :disabled="idx === chain.modules.length - 1"
                title="下移"
                aria-label="下移"
                @click="emit('move-module', idx, idx + 1)"
              >↓</button>
              <button
                type="button"
                class="hda-module-iconbtn"
                :data-hda-module-remove="m.id"
                title="删除模块并重连"
                aria-label="删除模块"
                @click="emit('remove-module', m.id)"
              >×</button>
            </div>
          </div>
        </template>
        <div v-else class="hda-module-empty" data-hda-module-stack-empty>
          从左侧拖入模块；首个模块直接落到栈顶，后续模块自动完成签名匹配与串联。
        </div>
        <div v-if="issues?.length || preview?.issues?.length" class="hda-module-issues" role="alert" data-hda-module-issues>
          <div v-for="(msg, i) in [...(issues || []), ...(preview?.issues || [])]" :key="i">{{ msg }}</div>
        </div>
      </div>
    </section>

    <section class="hda-module-pane hda-module-pane--preview" data-hda-module-pane="preview" aria-label="外形预览">
      <header class="hda-module-pane__head">
        <span class="hda-module-pane__title">外形预览</span>
        <span class="hda-module-pane__sub">壳统一发放皮肤与颜色</span>
      </header>
      <div class="hda-module-pane__scroll">
        <div v-if="preview?.ok" class="hda-module-preview" data-hda-module-preview>
          <div class="hda-module-preview__frame">
            <component :is="PreviewTile" />
          </div>
          <div class="hda-module-preview__meta">
            <div class="hda-module-preview__row"><span>形状</span><strong data-hda-preview-shape>{{ preview.shape }}</strong></div>
            <div class="hda-module-preview__row"><span>名称</span><strong data-hda-preview-label>{{ preview.label }}</strong></div>
            <div class="hda-module-preview__row"><span>皮肤</span><strong data-hda-preview-skin>{{ preview.skin }}</strong></div>
          </div>
          <div v-if="parmEntries.length" class="hda-module-preview__parms" data-hda-preview-parms>
            <div class="hda-module-subhead">提升参数</div>
            <div v-for="p in parmEntries" :key="p.key" class="hda-module-parm-row" :data-hda-preview-parm="p.key">
              <code>{{ p.key }}</code><span>{{ p.label }}</span>
            </div>
          </div>
        </div>
        <div v-else class="hda-module-empty" data-hda-module-preview-invalid>链路非法，暂不出预览。</div>

        <div class="hda-module-subhead">外观组合（统一 5 套）</div>
        <div class="hda-module-appearance-list" data-hda-appearance-list>
          <button
            v-for="a in appearanceModules"
            :key="a.id"
            type="button"
            class="hda-module-appearance"
            :class="{ 'is-on': activeAppearance === String(a.presetId || a.id) || activeAppearance === a.id }"
            :data-appearance-choice="a.presetId || a.id"
            :aria-pressed="activeAppearance === String(a.presetId || a.id) || activeAppearance === a.id"
            @click="emit('select-appearance', a.presetId || a.id)"
          >
            <span class="hda-module-appearance__title">{{ moduleTitle(a) }}</span>
            <span class="hda-module-appearance__sub">{{ a.presetId || a.id }} · {{ a.skin }}</span>
          </button>
        </div>
      </div>
    </section>
  </section>
</template>
