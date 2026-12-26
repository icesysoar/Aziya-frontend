// ui-find-dialog.ts - Houdini 21 Find dialog and Quick Navigate overlay (view layer)
// Reference: help/find.txt. Pure matching logic lives in node-find.ts.
import { defineComponent, h, ref, computed, watch, nextTick } from 'vue'
import { quickNavigateCandidates, runFindQuery, type FindFilter } from './node-find.ts'
import { useOverlayDismiss } from './ui-overlay-manager.ts'

const overlayBase = 'position:absolute;z-index:var(--an-z-popover, 10050);background:var(--an-panel,#1e1e22);color:var(--an-foreground,#e6e6e6);border:1px solid var(--an-border,#3a3a40);border-radius:6px;box-shadow:0 8px 28px rgba(0,0,0,.45);font-size:12px;'
const inputBase = 'padding:3px 6px;background:var(--an-input-bg,#2a2a30);color:inherit;border:1px solid var(--an-border,#3a3a40);border-radius:3px;'

export const FindDialog = defineComponent({
  name: 'FindDialog',
  props: {
    open: { type: Boolean, default: false },
    nodes: { type: Array as () => any[], default: () => [] },
    initialText: { type: String, default: '' },
    stepSignal: { type: Number, default: 0 },
  },
  emits: ['close', 'pick', 'bulk-rename'],
  setup(props, { emit }) {
    const text = ref('')
    const replaceText = ref('')
    const usePattern = ref(true)
    const ignoreCase = ref(false)
    const filterType = ref('name')
    const filterKey = ref('')
    const filterOp = ref('=')
    const filterValue = ref('')
    const filterState = ref('hasExpression')
    const join = ref('all')
    const active = ref(0)
    const inputEl = ref<HTMLInputElement | null>(null)
    useOverlayDismiss({
      id: 'find-dialog',
      kind: 'popover',
      active: () => props.open,
      root: () => document.querySelector('.alpha-find-dialog'),
      onDismiss: () => emit('close'),
    })

    watch(() => props.open, (v) => {
      if (!v) return
      text.value = props.initialText || ''
      active.value = 0
      nextTick(() => { inputEl.value?.focus() })
    })

    const filters = computed<FindFilter[]>(() => {
      const out: FindFilter[] = []
      const t = filterType.value
      const val = filterValue.value.trim()
      const key = filterKey.value.trim()
      if (t === 'name' && val) out.push({ type: 'name', pattern: val })
      else if (t === 'type' && val) out.push({ type: 'type', pattern: val })
      else if (t === 'rawParameter' && key) out.push({ type: 'rawParameter', key, op: filterOp.value as any, value: filterValue.value })
      else if (t === 'evaluatedParameter' && key) out.push({ type: 'evaluatedParameter', key, op: filterOp.value as any, value: filterValue.value })
      else if (t === 'parameterState') out.push({ type: 'parameterState', state: filterState.value as any })
      else if (t === 'state' && filterState.value) out.push({ type: 'state', state: filterState.value, on: true })
      return out
    })

    const matches = computed(() => {
      const q = text.value.trim()
      if (!q && filters.value.length === 0) return []
      try {
        return runFindQuery(props.nodes, {
          text: q || undefined,
          ignoreCase: ignoreCase.value,
          filters: filters.value,
          join: join.value === 'any' ? 'any' : 'all',
        })
      } catch {
        return []
      }
    })

    let matchesSig = ''
    watch(matches, (list: any[]) => {
      const sig = (list || []).map((m: any) => m.id).join('|')
      if (sig === matchesSig) return
      matchesSig = sig
      active.value = 0
    }, { immediate: true })

    watch(() => props.stepSignal, (v: number, old: number) => {
      if (v === old) return
      if (props.open) step(v > old ? 1 : -1)
    })

    function pick(i: number) {
      const m = matches.value[i]
      if (!m) return
      active.value = i
      emit('pick', m.id)
    }
    function step(delta: number) {
      const n = matches.value.length
      if (!n) return
      active.value = ((active.value + delta) % n + n) % n
      emit('pick', matches.value[active.value].id)
    }
    function onKeydown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation(); emit('close'); return
      }
      if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 'g') {
        e.preventDefault(); e.stopPropagation(); step(e.shiftKey ? -1 : 1); return
      }
      if (e.key === 'Enter') {
        e.preventDefault(); e.stopPropagation()
        if (e.shiftKey) step(-1); else step(1)
      }
    }

    const stateOptions = ['bypass', 'template', 'display', 'render', 'hasExpression', 'offDefault', 'comment', 'warning', 'error', 'locked']
    const pstateOptions = ['hasExpression', 'offDefault', 'hasValue']
    const filterOptions: Array<[string, string]> = [
      ['name', 'Name'], ['type', 'Type'], ['rawParameter', 'Raw Parameter'],
      ['evaluatedParameter', 'Evaluated Parameter'], ['parameterState', 'Parameter State'], ['state', 'State'],
    ]

    return () => {
      if (!props.open) return null
      return h('div', {
        class: 'alpha-find-dialog',
        style: overlayBase + 'top:18px;right:24px;width:430px;padding:8px;',
        onClick: (e: MouseEvent) => e.stopPropagation(),
        onKeydown,
      }, [
        h('div', { style: 'display:flex;gap:6px;align-items:center;' }, [
          h('input', {
            ref: inputEl,
            class: 'an-input alpha-find-dialog__input',
            placeholder: "Find 节点（* ? [] ^ , key=value, +flag, 'type）",
            value: text.value,
            onInput: (e: any) => { text.value = e.target.value },
            style: 'flex:1;min-width:0;' + inputBase,
          }),
          h('button', { class: 'azb__btn an-control-btn alpha-find-dialog__prev', title: '上一个匹配', onClick: () => step(-1) }, '↑'),
          h('button', { class: 'azb__btn an-control-btn alpha-find-dialog__next', title: '下一个匹配', onClick: () => step(1) }, '↓'),
          h('button', { class: 'azb__btn an-control-btn alpha-find-dialog__close', title: '关闭', onClick: () => emit('close') }, '×'),
        ]),
        h('div', { style: 'display:flex;gap:8px;align-items:center;margin-top:6px;' }, [
          h('label', { style: 'display:flex;gap:4px;align-items:center;' }, [
            h('input', {
              type: 'checkbox', checked: ignoreCase.value,
              onChange: (e: any) => { ignoreCase.value = !!e.target.checked },
            }),
            'Ignore case',
          ]),
          h('select', {
            class: 'an-select alpha-find-dialog__filter',
            value: filterType.value,
            onChange: (e: any) => { filterType.value = e.target.value },
            style: 'background:var(--an-input-bg,#2a2a30);color:inherit;border:1px solid var(--an-border,#3a3a40);border-radius:3px;',
          }, filterOptions.map(([v, label]) => h('option', { value: v, selected: filterType.value === v }, label))),
          h('label', { style: 'display:flex;gap:4px;align-items:center;' }, [
            h('input', {
              type: 'checkbox', checked: join.value === 'any',
              onChange: (e: any) => { join.value = e.target.checked ? 'any' : 'all' },
            }),
            'Any',
          ]),
        ]),
        h('div', { style: 'display:flex;gap:4px;margin-top:6px;' }, [
          ...(filterType.value === 'state' || filterType.value === 'parameterState'
            ? [h('select', {
                class: 'an-select alpha-find-dialog__state',
                value: filterState.value,
                onChange: (e: any) => { filterState.value = e.target.value },
                style: 'flex:1;background:var(--an-input-bg,#2a2a30);color:inherit;',
              }, (filterType.value === 'state' ? stateOptions : pstateOptions).map((s) => h('option', { value: s, selected: filterState.value === s }, s)))]
            : [
                h('input', {
                  class: 'an-input alpha-find-dialog__key',
                  placeholder: filterType.value === 'name' || filterType.value === 'type' ? '' : '参数名',
                  value: filterKey.value,
                  onInput: (e: any) => { filterKey.value = e.target.value },
                  style: 'width:92px;' + inputBase,
                }),
                h('select', {
                  class: 'an-select alpha-find-dialog__op',
                  value: filterOp.value,
                  onChange: (e: any) => { filterOp.value = e.target.value },
                  style: 'background:var(--an-input-bg,#2a2a30);color:inherit;',
                }, ['=', '!=', '~=', '>', '>=', '<', '<='].map((op) => h('option', { value: op, selected: filterOp.value === op }, op))),
                h('input', {
                  class: 'an-input alpha-find-dialog__value',
                  placeholder: '值 / 模式',
                  value: filterValue.value,
                  onInput: (e: any) => { filterValue.value = e.target.value },
                  style: 'flex:1;min-width:0;' + inputBoxSafe(),
                }),
              ]),
        ]),
        h('div', { class: 'alpha-find-dialog__rename', style: 'display:flex;gap:4px;margin-top:6px;align-items:center;' }, [
          h('input', {
            class: 'an-input alpha-find-dialog__replace',
            placeholder: '替换为…（批量改名）',
            value: replaceText.value,
            onInput: (e: any) => { replaceText.value = e.target.value },
            style: 'flex:1;min-width:0;' + inputBase,
          }),
          h('label', { style: 'display:flex;gap:3px;align-items:center;' }, [
            h('input', {
              type: 'checkbox', checked: usePattern.value,
              onChange: (e: any) => { usePattern.value = !!e.target.checked },
            }),
            '模式',
          ]),
          h('button', {
            class: 'azb__btn an-control-btn alpha-find-dialog__rename-btn',
            title: '按搜索词/模式批量替换节点名',
            onClick: (e: MouseEvent) => {
              e.stopPropagation()
              emit('bulk-rename', { find: text.value.trim(), replace: replaceText.value, pattern: usePattern.value, ignoreCase: ignoreCase.value })
            },
          }, '批量改名'),
        ]),
        h('div', { class: 'alpha-find-dialog__results', style: 'margin-top:6px;max-height:190px;overflow:auto;' },
          matches.value.length === 0
            ? [h('div', { style: 'opacity:.65;padding:4px 2px;' }, text.value.trim() || filters.value.length ? '没有匹配的节点' : '输入搜索词')]
            : matches.value.map((m, i) => h('div', {
                class: 'alpha-find-dialog__row' + (i === active.value ? ' is-active' : ''),
                title: m.name + ' · ' + m.type,
                key: m.id,
                style: 'padding:3px 6px;cursor:pointer;' + (i === active.value ? 'background:var(--an-accent,#3b6ea5);' : ''),
                onClick: (e: MouseEvent) => { e.stopPropagation(); pick(i) },
              }, m.name + '  ·  ' + m.type)),
        ),
        h('div', { style: 'margin-top:4px;opacity:.6;font-size:11px;' }, `${matches.value.length} 个匹配 · Enter 下一个 / Shift+Enter 上一个 · Esc 关闭`),
      ])
    }
  },
})

function inputBoxSafe(): string {
  return inputBase
}

export const QuickNavigate = defineComponent({
  name: 'QuickNavigate',
  props: {
    open: { type: Boolean, default: false },
    nodes: { type: Array as () => any[], default: () => [] },
  },
  emits: ['close', 'pick'],
  setup(props, { emit }) {
    const typed = ref('')
    const active = ref(0)
    const inputEl = ref<HTMLInputElement | null>(null)
    useOverlayDismiss({
      id: 'quick-navigate',
      kind: 'popover',
      active: () => props.open,
      root: () => document.querySelector('.alpha-quicknav'),
      onDismiss: () => emit('close'),
    })

    watch(() => props.open, (v) => {
      if (!v) return
      typed.value = ''
      active.value = 0
      nextTick(() => { inputEl.value?.focus() })
    })

    const list = computed(() => {
      try {
        return quickNavigateCandidates(props.nodes, typed.value, { ignoreCase: true, limit: 30 })
      } catch {
        return []
      }
    })
    let listSig = ''
    watch(list, (l: any[]) => {
      const sig = (l || []).map((c: any) => c.id).join('|')
      if (sig === listSig) return
      listSig = sig
      active.value = 0
    }, { immediate: true })

    function choose(i: number) {
      const c = list.value[i]
      if (!c) return
      active.value = i
      emit('pick', c.id)
    }
    function onKeydown(e: KeyboardEvent) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); emit('close'); return }
      if (e.key === 'ArrowDown') { e.preventDefault(); const n = list.value.length; if (n) active.value = (active.value + 1) % n; return }
      if (e.key === 'ArrowUp') { e.preventDefault(); const n = list.value.length; if (n) active.value = (active.value - 1 + n) % n; return }
      if (e.key === 'Enter') {
        e.preventDefault(); e.stopPropagation()
        choose(active.value)
      }
    }

    return () => {
      if (!props.open) return null
      return h('div', {
        class: 'alpha-quicknav',
        style: overlayBase + 'top:60px;left:50%;transform:translateX(-50%);width:380px;padding:6px;',
        onClick: (e: MouseEvent) => e.stopPropagation(),
        onKeydown,
      }, [
        h('input', {
          ref: inputEl,
          class: 'an-input alpha-quicknav__input',
          placeholder: 'Quick Navigate：输入名字/类型/路径（/ 开头绝对路径）',
          value: typed.value,
          onInput: (e: any) => { typed.value = e.target.value },
          style: 'width:100%;box-sizing:border-box;' + inputBase,
        }),
        h('div', { class: 'alpha-quicknav__list', style: 'margin-top:4px;max-height:220px;overflow:auto;' },
          list.value.length === 0
            ? [h('div', { style: 'opacity:.6;padding:4px;' }, typed.value ? '没有匹配的节点' : '输入名字定位节点')]
            : list.value.map((c, i) => h('div', {
                class: 'alpha-quicknav__row' + (i === active.value ? ' is-active' : '') + (c.container ? ' is-container' : ''),
                key: c.id,
                title: c.path + (c.container ? '（容器，Enter 进入）' : ''),
                style: 'padding:3px 6px;cursor:pointer;' + (i === active.value ? 'background:var(--an-accent,#3b6ea5);' : ''),
                onClick: (e: MouseEvent) => { e.stopPropagation(); choose(i) },
              }, c.name + (c.type && c.type !== c.name ? '  ·  ' + c.type : '') + (c.container ? '  ▸' : ''))),
        ),
      ])
    }
  },
})
