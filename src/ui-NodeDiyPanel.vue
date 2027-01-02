<!-- ui-NodeDiyPanel.vue — 全节点通用 DIY 面板（任何节点都能进换装舞台） -->
<template>
  <div class="ndp-root" data-node-diy-panel :data-diy-node-id="targetNode ? String(targetNode.id) : ''">
    <div class="ndp-target-bar">
      <span class="ndp-target-label">给哪个零件面板换装：</span>
      <select
        class="ndp-select an-select azb__select"
        data-diy-panel-target-select
        :value="targetNode ? String(targetNode.id) : ''"
        @change="targetId = ($event.target as HTMLSelectElement).value"
      >
        <option v-for="n in props.nodes" :key="String(n.id)" :value="String(n.id)">{{ titleOf(n) }}（{{ n.type }}）</option>
      </select>
    </div>

    <BlueprintDiyStage
      v-if="targetNode"
      :key="String(targetNode.id)"
      :node="targetNode"
      :node-defs="props.nodeDefs"
      :external-selector="pickedSelector"
      @select-selector="onPick"
    />

    <DiyAppearanceEditor
      v-if="targetNode"
      :node-id="String(targetNode.id)"
      :node-title="titleOf(targetNode)"
      :value="targetValue"
      :focus-selector="pickedSelector"
      :focus-element-style="pickedStyle"
      @update="onEditorUpdate"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import BlueprintDiyStage from './ui-BlueprintDiyStage.vue'
import DiyAppearanceEditor from './ui-DiyAppearanceEditor.vue'
import { resolveNodeTitle } from './node-content.ts'

type DiyTargetNode = { id: string; type?: string; data?: Record<string, any>; [k: string]: any }

const props = defineProps<{
  nodes: DiyTargetNode[]
  nodeDefs?: Record<string, any>
  initialNodeId?: string
}>()
const emit = defineEmits<{
  (e: 'update-diy', nodeId: string, next: Record<string, unknown> | null): void
}>()

const targetId = ref('')
const pickedSelector = ref('')
const pickedStyle = ref<Record<string, string>>({})

function titleOf(n: DiyTargetNode): string {
  try { return resolveNodeTitle(n as any) || String(n.type || n.id) } catch { return String(n.data?.title || n.type || n.id) }
}

function pickDefaultId(): string {
  if (props.initialNodeId && props.nodes.some((n) => String(n.id) === props.initialNodeId)) return props.initialNodeId
  return props.nodes[0] ? String(props.nodes[0].id) : ''
}

watch(() => props.initialNodeId, (id) => {
  if (id && props.nodes.some((n) => String(n.id) === id) && targetId.value !== id) targetId.value = id
}, { immediate: true })

watch(() => `${props.nodes.map((n) => String(n.id)).join('|')}|${pickDefaultId()}`, () => {
  if (!props.nodes.some((n) => String(n.id) === targetId.value)) targetId.value = pickDefaultId()
}, { immediate: true })

watch(targetId, () => {
  pickedSelector.value = ''
  pickedStyle.value = {}
})

const targetNode = computed<DiyTargetNode | null>(() => {
  const hit = props.nodes.find((n) => String(n.id) === targetId.value)
  return hit || props.nodes[0] || null
})

const targetValue = computed<unknown>(() => {
  const n = targetNode.value
  return (n?.data as Record<string, unknown> | undefined)?.diyAppearance ?? null
})

function onPick(sel: string | null, summary: Record<string, string>): void {
  pickedSelector.value = sel || ''
  pickedStyle.value = summary || {}
}

function onEditorUpdate(next: Record<string, unknown> | null): void {
  const n = targetNode.value
  if (!n) return
  emit('update-diy', String(n.id), next)
}
</script>

<style scoped>
.ndp-root {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 4px 0 8px;
}
.ndp-target-bar { display: flex; align-items: center; gap: 6px; }
.ndp-target-label { flex: 0 0 auto; font: var(--an-font-caption); color: var(--an-muted-foreground); }
.ndp-select { flex: 1 1 auto; min-width: 0; }
</style>
