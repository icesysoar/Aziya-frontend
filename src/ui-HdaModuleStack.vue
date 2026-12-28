<script setup lang="ts">
import { computed, ref } from 'vue'
import type { ModuleChain } from './hda-module-compose.ts'
import type { ModuleSpec } from './hda-module-spec.ts'

// 中间画布的模块栈呈现：原 HDA 节点瓦片+连线在此换成单列、拖动调序、自动串联的栈；
// 左右侧栏不动，外观预览落在右侧属性栏。数据源仍是同一份 HDA subgraph。
const props = defineProps<{
  chain: ModuleChain | null
  modules: ModuleSpec[]
  issues?: string[]
}>()

const emit = defineEmits<{
  (e: 'add-module', moduleId: string, index?: number): void
  (e: 'move-module', from: number, to: number): void
  (e: 'remove-module', idOrIndex: number | string): void
}>()

const dragPayload = ref('')

const specById = computed(() => {
  const map = new Map<string, ModuleSpec>()
  for (const m of props.modules || []) map.set(m.id, m)
  return map
})

function rowTitle(m: ModuleChain['modules'][number]) {
  return String(m.title || m.moduleId || m.type || m.id)
}

function rowPorts(m: ModuleChain['modules'][number]) {
  const spec = specById.value.get(String(m.moduleId || m.type))
  if (!spec) return String(m.type || m.moduleId)
  const ins = Array.isArray(spec.inputs) ? spec.inputs : []
  const outs = Array.isArray(spec.outputs) ? spec.outputs : []
  const names = (list: unknown[]) => list.map((p) => {
    if (typeof p === 'string') return p
    const o = p as Record<string, unknown>
    return String(o.type || o.name || '')
  }).filter(Boolean).join('/') || '—'
  return `${names(ins)} → ${names(outs)}`
}

function setDrag(e: DragEvent, payload: string) {
  dragPayload.value = payload
  try {
    e.dataTransfer?.setData('text/plain', payload)
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
  } catch { /* drag payload unavailable in jsdom */ }
}

function readDrop(e: DragEvent): string {
  try {
    // 左栏「全部节点」拖出来的是 NODE_DRAG_MIME 里的节点类型；栈内调序用 text/plain
    return e.dataTransfer?.getData('text/plain')
      || e.dataTransfer?.getData('application/alpha-node-type')
      || dragPayload.value
  } catch { return dragPayload.value }
}

function onRowDragStart(index: number, e: DragEvent) {
  setDrag(e, `move:${index}`)
}

function onDropAt(e: DragEvent, index: number) {
  const payload = readDrop(e)
  dragPayload.value = ''
  if (payload.startsWith('module:')) emit('add-module', payload.slice(7), index)
  else if (payload.startsWith('move:')) emit('move-module', Number(payload.slice(5)), index)
  else if (payload) emit('add-module', payload, index)
}
</script>

<template>
  <section class="hda-module-stack" data-hda-module-pane="stack" aria-label="模块栈">
    <header class="hda-module-stack__head">
      <span class="hda-module-stack__title">模块栈</span>
      <span class="hda-module-stack__sub">单列 · 拖动调序 · 自动串联</span>
      <span class="hda-module-stack__count" data-hda-module-count>{{ chain?.modules.length || 0 }}</span>
    </header>
    <div
      class="hda-module-stack__scroll"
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
      <div v-if="issues?.length" class="hda-module-issues" role="alert" data-hda-module-issues>
        <div v-for="(msg, i) in issues" :key="i">{{ msg }}</div>
      </div>
    </div>
  </section>
</template>
