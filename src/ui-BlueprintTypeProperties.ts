// ui-BlueprintTypeProperties.ts — HDA 1:1 类型属性窗口（SPEC §4.4）
// 右键实例 → Type Properties… 打开；Basic 页改 Label/图标/分类/Version/最小最大输入口（内部名只读）；
// Parameters 页编辑参数接口（新建/提升、排序、分组、隐藏禁用条件、帮助、Import 来源）。
// 底部 Apply / Accept 都触发 apply（落库 = Save Node Type），Accept 后关闭。
import { computed, defineComponent, h, ref, watch } from 'vue'
import { TYPE_ICON_GLYPHS } from './node-icon-catalog.ts'
import {
  addStandaloneParamInDef, applyTypePropertiesBasic, moveParamInDef, promoteInternalParamInDef,
  readTypeProperties, removeParamInDef, updateParamInDef,
} from './blueprint-type-properties.ts'
import { readPromotedParams } from './node-promote.ts'

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v ?? null)) as T
const fieldStyle = { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }
const inputStyle = { flex: '1', minWidth: '0' }
const listItemStyle = { borderTop: '1px solid var(--an-border, #ddd)', padding: '8px 0' }

export default defineComponent({
  name: 'BlueprintTypeProperties',
  props: {
    open: { type: Boolean, default: false },
    definition: { type: Object as () => Record<string, unknown> | null, default: null },
  },
  emits: ['apply', 'close'],
  setup(props, { emit }) {
    const activeTab = ref<'basic' | 'parameters'>('basic')
    const draft = ref<Record<string, unknown>>({})
    const error = ref('')
    const promoteNodeId = ref('')
    const promoteWidgetKey = ref('')
    let paramSeq = 1

    function reset() {
      draft.value = props.definition && typeof props.definition === 'object'
        ? clone(props.definition)
        : {}
      error.value = ''
      activeTab.value = 'basic'
    }
    watch(() => [props.open, props.definition], () => { if (props.open) reset() }, { immediate: true })

    const basic = computed(() => readTypeProperties(draft.value))
    const params = computed(() => readPromotedParams(draft.value))
    const iconKeys: string[] = Object.keys(TYPE_ICON_GLYPHS).filter((k) => Array.isArray((TYPE_ICON_GLYPHS as Record<string, unknown>)[k]))

    function patchBasic(patch: Record<string, unknown>) {
      try {
        draft.value = applyTypePropertiesBasic(draft.value, patch as never)
        error.value = ''
      } catch (e: unknown) {
        error.value = (e as { message?: string })?.message || String(e)
      }
    }

    function patchParam(key: string, patch: Record<string, unknown>) {
      try {
        draft.value = updateParamInDef(draft.value, key, patch as never)
        error.value = ''
      } catch (e: unknown) {
        error.value = (e as { message?: string })?.message || String(e)
      }
    }

    function moveParam(key: string, dir: -1 | 1) {
      draft.value = moveParamInDef(draft.value, key, dir)
    }

    function addParam() {
      const existing = new Set(params.value.map((p) => p.id))
      let key = `param_${paramSeq++}`
      while (existing.has(key)) key = `param_${paramSeq++}`
      const r = addStandaloneParamInDef(draft.value, { key, label: key, type: 'text', defaultValue: '' })
      if (r.added) draft.value = r.def
    }

    function promoteInternal() {
      const nodeId = promoteNodeId.value.trim()
      const widgetKey = promoteWidgetKey.value.trim()
      if (!nodeId || !widgetKey) { error.value = '提升内部参数需要填内部节点 id 与控件键'; return }
      const r = promoteInternalParamInDef(draft.value, { nodeId, widgetKey, label: widgetKey, name: widgetKey })
      if (!r.added) { error.value = `「${nodeId}.${widgetKey}」已经提升过了`; return }
      draft.value = r.def
      error.value = ''
      promoteNodeId.value = ''
      promoteWidgetKey.value = ''
    }

    function removeParam(key: string) {
      draft.value = removeParamInDef(draft.value, key)
    }

    function apply(closeAfter: boolean) {
      emit('apply', clone(draft.value))
      if (closeAfter) emit('close')
    }

    const input = (field: string, value: unknown, onInput: (v: string) => void, extra: Record<string, unknown> = {}) =>
      h('input', {
        'data-field': field,
        value: value === undefined || value === null ? '' : String(value),
        style: inputStyle,
        onInput: (e: Event) => onInput((e.target as HTMLInputElement).value),
        ...extra,
      })

    const basicTab = () => h('div', { 'data-pane': 'basic' }, [
      h('label', { style: fieldStyle }, [
        h('span', null, 'Label'),
        input('label', basic.value.label, (v) => patchBasic({ label: v })),
      ]),
      h('label', { style: fieldStyle }, [
        h('span', null, '图标'),
        h('select', {
          'data-field': 'icon',
          value: basic.value.icon,
          style: inputStyle,
          onChange: (e: Event) => patchBasic({ icon: (e.target as HTMLSelectElement).value }),
        }, [
          h('option', { value: '' }, '(默认蓝图图标)'),
          ...iconKeys.map((k) => h('option', { value: k, selected: basic.value.icon === k }, k)),
        ]),
      ]),
      h('label', { style: fieldStyle }, [
        h('span', null, '分类（Tab 菜单归属）'),
        input('category', basic.value.category, (v) => patchBasic({ category: v })),
      ]),
      h('label', { style: fieldStyle }, [
        h('span', null, 'Version'),
        input('version', basic.value.version, (v) => { if (String(v).trim()) patchBasic({ version: v }) }, { type: 'number', min: 1 }),
      ]),
      h('label', { style: fieldStyle }, [
        h('span', null, '最小输入口'),
        input('minInputs', basic.value.minInputs, (v) => patchBasic({ minInputs: v === '' ? null : v }), { type: 'number', min: 1 }),
      ]),
      h('label', { style: fieldStyle }, [
        h('span', null, '最大输入口'),
        input('maxInputs', basic.value.maxInputs, (v) => patchBasic({ maxInputs: v === '' ? null : v }), { type: 'number', min: 1 }),
      ]),
      h('label', { style: fieldStyle }, [
        h('span', null, '内部名（只读）'),
        // 内部名创建后不可编辑：要换身份就另存新资产
        h('input', {
          'data-field': 'internalName',
          value: basic.value.internalName,
          readonly: true,
          disabled: true,
          style: inputStyle,
        }),
      ]),
    ])

    const parametersTab = () => h('div', { 'data-pane': 'parameters' }, [
      h('div', { style: { display: 'flex', gap: '8px', marginBottom: '8px', flexWrap: 'wrap' } }, [
        h('button', { type: 'button', 'data-action': 'add-param', onClick: addParam }, '新建参数'),
        input('promote-node-id', promoteNodeId.value, (v) => { promoteNodeId.value = v }, { placeholder: '内部节点 id', 'data-promote': 'nodeId' }),
        input('promote-widget-key', promoteWidgetKey.value, (v) => { promoteWidgetKey.value = v }, { placeholder: '控件键', 'data-promote': 'widgetKey' }),
        h('button', { type: 'button', 'data-action': 'promote-internal', onClick: promoteInternal }, '提升内部参数'),
      ]),
      params.value.length === 0
        ? h('div', { 'data-param-empty': 'true' }, '还没有参数接口条目 —— 从内部节点提升或新建一个')
        : h('ul', { style: { listStyle: 'none', margin: '0', padding: '0' } }, params.value.map((p, i) => {
          const src = p.promotedFrom.nodeId && p.promotedFrom.widgetKey
            ? `${p.promotedFrom.nodeId}.${p.promotedFrom.widgetKey}` : ''
          return h('li', { key: p.id, 'data-param-key': p.id, style: listItemStyle }, [
            h('div', { style: { fontWeight: 600, marginBottom: '4px' } }, [
              `参数 ${p.id}（${p.source === 'new' ? '新建参数' : '提升自 ' + src}）`,
              h('button', { type: 'button', 'data-param-action': 'up', disabled: i === 0, onClick: () => moveParam(p.id, -1) }, '上移'),
              h('button', { type: 'button', 'data-param-action': 'down', disabled: i === params.value.length - 1, onClick: () => moveParam(p.id, 1) }, '下移'),
              h('button', { type: 'button', 'data-param-action': 'remove', onClick: () => removeParam(p.id) }, '删除'),
            ]),
            h('label', { style: fieldStyle }, ['标签', input('param-label', p.name, (v) => patchParam(p.id, { label: v }), { 'data-param-field': 'label' })]),
            h('label', { style: fieldStyle }, ['类型', input('param-type', p.type, (v) => patchParam(p.id, { type: v }), { 'data-param-field': 'type' })]),
            h('label', { style: fieldStyle }, ['分组', input('param-group', p.group || '', (v) => patchParam(p.id, { group: v }), { 'data-param-field': 'group' })]),
            h('label', { style: fieldStyle }, ['隐藏条件', input('param-hiddenWhen', p.hiddenWhen || '', (v) => patchParam(p.id, { hiddenWhen: v }), { 'data-param-field': 'hiddenWhen' })]),
            h('label', { style: fieldStyle }, ['禁用条件', input('param-disabledWhen', p.disabledWhen || '', (v) => patchParam(p.id, { disabledWhen: v }), { 'data-param-field': 'disabledWhen' })]),
            h('label', { style: fieldStyle }, ['帮助', input('param-help', p.help || '', (v) => patchParam(p.id, { help: v }), { 'data-param-field': 'help' })]),
            h('label', { style: fieldStyle }, ['Import 来源', input('param-source', src, (v) => {
              const raw = v.trim()
              if (!raw) { patchParam(p.id, { importedFrom: null }); return }
              const dot = raw.indexOf('.')
              if (dot <= 0) { error.value = 'Import 来源写成「内部节点id.控件键」'; return }
              patchParam(p.id, { importedFrom: { nodeId: raw.slice(0, dot), widgetKey: raw.slice(dot + 1) } })
            }, { 'data-param-field': 'source', disabled: p.source === 'new' })]),
          ])
        })),
    ])

    return () => {
      if (!props.open) return null
      const overlay: Record<string, string | number> = {
        position: 'fixed', inset: '0', zIndex: 'var(--an-z-popover-nested, 10060)', background: 'rgba(0,0,0,.45)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }
      return h('div', { class: 'blueprint-type-properties', 'data-testid': 'blueprint-type-properties', style: overlay }, [
        h('div', {
          role: 'dialog', 'aria-label': 'Type Properties',
          style: {
            background: 'var(--an-card, #fff)', color: 'var(--an-text, #222)',
            borderRadius: '8px', padding: '16px', width: '560px', maxWidth: '92vw', maxHeight: '86vh', overflow: 'auto',
          },
        }, [
          h('div', { class: 'btp-title', style: { fontWeight: 700, marginBottom: '10px' } }, 'Type Properties（类型属性）'),
          h('div', { style: { display: 'flex', gap: '8px', marginBottom: '12px' } }, [
            h('button', { type: 'button', 'data-tab': 'basic', 'aria-pressed': activeTab.value === 'basic', onClick: () => { activeTab.value = 'basic' } }, 'Basic'),
            h('button', { type: 'button', 'data-tab': 'parameters', 'aria-pressed': activeTab.value === 'parameters', onClick: () => { activeTab.value = 'parameters' } }, 'Parameters'),
          ]),
          error.value ? h('div', { class: 'btp-error', 'data-error': 'true', style: { color: 'var(--destructive-background, #c00)', marginBottom: '8px' } }, error.value) : null,
          activeTab.value === 'basic' ? basicTab() : parametersTab(),
          h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '12px' } }, [
            h('button', { type: 'button', 'data-action': 'cancel', onClick: () => emit('close') }, 'Cancel'),
            h('button', { type: 'button', 'data-action': 'apply', onClick: () => apply(false) }, 'Apply'),
            h('button', { type: 'button', 'data-action': 'accept', onClick: () => apply(true) }, 'Accept'),
          ]),
        ]),
      ])
    }
  },
})
