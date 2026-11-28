// ui/controls/vault-select.ts — 仓库选择 VaultSelect（2026-11-01，用户令「不要再让用户每次手输路径」）
// 这一型解决的是**路径格子**：`vault_dir` 这类「要一个目录绝对路径」的参数，从前是单行文本框，
// 用户得自己去资源管理器复制路径贴进来（原话「这是要填什么」）。现在候选来自应用自己的仓库清单，
// 选就行了；清单里没有的，末项「＋ 浏览文件夹…」调系统选目录框，选完**顺手登记进清单** ——
// 文件列表/知识库那边读的是同一份 `kb-vaults.json`，于是两边同时多出一枚，不是两个通道各记一份。
// 分工（§2.20 一型一件）：`select` 值必须来自静态名单；`model-select` 值可在名单外；
// 本型值必须来自**接口给的**名单，且允许「现挑一个目录并把它登记进名单」。
// 弹层 markup 不自己写：包一层 AnSelect，那一份（搜索行/键盘/上翻）全仓只有一处实现。
import { defineComponent, h, ref, computed, onMounted } from 'vue'
import { AnSelect } from '../../../src/node-select.ts'
import { buildConnectionConfig } from '../../../src/core-connection-config.ts'
import { kbVaults, kbVaultAdd } from './kb-knowledge.ts'
/**
 * 「浏览文件夹」那一项的值。用控制字符开头：真实绝对路径以盘符或 `/` 起头，
 * 永远不可能长成这样 ⇒ 不会与某个真仓库撞车（比 `__browse__` 这种"看着像文件名"的哨兵稳）。
 */
const BROWSE = '\u0000browse'

type Row = { value: string; label: string; hint: string }
/** 缓存里存的是**与模式无关**的那一份（id / 路径都留着），用的时候才折成当档要的 value */
type VaultRow = { id: string; name: string; path: string; readonly: boolean }

/** 换行分隔的多仓（执行器按 `/[\n,，;；]+/` 拆；换行最稳，Windows 路径里不会出现） */
function splitList(v: unknown): string[] {
  return String(v ?? '')
    .split(/[\n,，;；]+/)
    .map((x) => x.trim())
    .filter(Boolean)
}
function joinList(list: string[]): string {
  return Array.from(new Set(list.filter(Boolean))).join('\n')
}

/** 清单缓存：画布每次重渲染都拉一遍接口不现实（节点一多就是几十发）。
 *  与 model-select 同一口径（60 秒）；「浏览并登记」那条路会强制重拉，所以新加的库立刻可见。
 *  ⚠ 存原始那一格（id + 路径），**不要**在这一层就折成路径：两档模式共用一枚缓存，
 *  折早了就是谁先渲染谁的形状留下，另一头拿到错的那一格（表现成「我明明选了，它说清单里没有」）。 */
let cache: VaultRow[] | null = null
let cacheAt = 0

/** 当档要的 value：id 档交清单 id（请求只带 id，路径由服务端按清单解），path 档交绝对路径（执行器拿去 realpath） */
function rowOf(v: VaultRow, mode: string): Row {
  const value = mode === 'id' ? v.id : v.path
  return {
    value,
    label: v.name || v.path,
    hint: v.path + (v.readonly ? ' · 只读' : ''),
  }
}

async function fetchRows(force = false): Promise<VaultRow[]> {
  const now = Date.now()
  if (!force && cache && now - cacheAt < 60000) return cache
  try {
    const rows = await kbVaults(buildConnectionConfig())
    // `null` = 这份响应里没有清单那一格（读不到），不是"清单是空的" —— 空态与读不到要分开说
    if (!rows) return cache || []
    cache = rows.map((v) => ({
      id: String(v.id || ''),
      name: String(v.name || ''),
      path: String(v.path || ''),
      readonly: v.readonly === true,
    })).filter((r) => r.path || r.id)
    cacheAt = now
    return cache
  } catch {
    return cache || [] // 拉不到就沿用上一次的，绝不伪造候选
  }
}

export const VaultSelect = defineComponent({
  name: 'VaultSelect',
  props: {
    modelValue: { type: String, default: '' },
    disabled: { type: Boolean, default: false },
    /** 系统选目录框的标题（各宿主场景不一样：「选择仓库文件夹」/「选择要吸收的仓库」） */
    pickTitle: { type: String, default: '选择文件夹' },
    /**
     * 选了几个：true = 多仓（widgetValues 里仍是**一个字符串**，换行分隔）。
     * 为什么不做成数组：这一格在契约里是 `STRING`，端口类型/连线/序列化全按字符串走，
     * 为一格控件改契约形状等于让画布那一头跟着变形 —— 多值就在这一层收成串。
     */
    multiple: { type: Boolean, default: true },
    /**
     * 交回什么：`'path'`（缺省）= 绝对路径，给 `vault_dir` 那类按路径 realpath 的执行器；
     * `'id'` = 清单里那一条的 id，给「读数按库位走」的那一格（`/api/knowledge/vault/*` 只认 id，
     * 路径由服务端按清单解 —— 让前端带路径就等于把「读任意目录」开成一条口）。
     * id 档**恒单选**：一枚图挂一枚库，多选折成的 `"idA\nidB"` 经 `pickValue` 会变成没人读得出的东西。
     */
    mode: { type: String, default: 'path' },
  },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    const list = ref<VaultRow[]>([])
    const note = ref('')
    const rows = computed(() => list.value.map((v) => rowOf(v, props.mode)))
    /** 当档到底让不让选好几种（id 档不让，见上面 mode 的注） */
    const isMulti = computed(() => props.multiple && props.mode !== 'id')
    const current = computed(() => splitList(props.modelValue))

    async function load(force = false): Promise<void> {
      list.value = await fetchRows(force)
    }
    onMounted(() => void load())

    const options = computed(() => [
      ...rows.value,
      { value: BROWSE, label: '＋ 浏览文件夹…', hint: '挑一个清单里还没有的目录，选完自动加进仓库清单' },
    ])

    /** 系统选目录框 → 登记进清单 → 回填。取消 = 什么都不动（值保持原样，不把手输当兜底）。 */
    async function browse(): Promise<void> {
      note.value = ''
      const bridge = (window as unknown as { electron?: { pickDirectory?: (p?: { title?: string }) => Promise<unknown> } }).electron
      if (!bridge?.pickDirectory) {
        // 浏览器预览里没有系统框：说清楚，别让人对着一个点了没反应的按钮
        note.value = '这个环境没有系统选择框，请从上面的仓库里选'
        return
      }
      let picked = ''
      try {
        const r = await bridge.pickDirectory({ title: props.pickTitle })
        picked = typeof r === 'string' ? r.trim() : ''
      } catch {
        note.value = '系统选择框没打开（壳可能没重启）'
        return
      }
      if (!picked) return // 用户取消
      // 登记失败**不挡路**：值照样回填，只是知识库那边暂时看不见这一枚（不用一句"失败"把人卡住）
      try {
        const resp = await kbVaultAdd(buildConnectionConfig(), { name: picked.split(/[\\/]/).filter(Boolean).pop() || picked, path: picked })
        if (resp && (resp as { ok?: boolean }).ok === false && !/已经在列表里/.test(String((resp as { error?: string }).error || ''))) {
          note.value = String((resp as { error?: string }).error || '这个目录没登记进仓库清单')
        }
      } catch {
        note.value = '没登记进仓库清单（后端连不上？）'
      }
      await load(true)
      // id 档交清单里那一条的 id：登记成功就查得到。登记没成（note 那句已经说出去了）退回路径 ——
      // 至少这一格仍指向用户刚挑的那个目录，不把他选的东西吞掉
      const value = props.mode === 'id'
        ? (list.value.find((v) => v.path === picked)?.id || picked)
        : picked
      const next = isMulti.value ? [...current.value.filter((p) => p !== value), value] : [value]
      emit('update:modelValue', joinList(next))
    }

    function onPick(v: unknown): void {
      const chosen = (Array.isArray(v) ? v : [v]).map((x) => String(x ?? ''))
      if (chosen.includes(BROWSE)) {
        // 先把这个哨兵从值里剔掉再开框：它一旦留在 widgetValues 里，执行器会拿它当路径去 realpath
        const rest = chosen.filter((x) => x !== BROWSE && x)
        if (isMulti.value) emit('update:modelValue', joinList(rest))
        else if (rest.length) emit('update:modelValue', rest[rest.length - 1])
        void browse()
        return
      }
      emit('update:modelValue', isMulti.value ? joinList(chosen) : (chosen[chosen.length - 1] || ''))
    }

    return () => {
      const picked = current.value
      const missing = picked.filter((p) => rows.value.length > 0 && !rows.value.some((r) => r.value === p))
      return h('div', { class: 'vault-select' }, [
        h(AnSelect, {
          modelValue: isMulti.value ? picked : (picked[0] || ''),
          options: options.value,
          disabled: props.disabled,
          multiple: isMulti.value,
          placeholder: rows.value.length
            ? (isMulti.value ? '选一个仓库（可多选）' : '选一个仓库')
            : '仓库清单读不到 · 点这里浏览文件夹',
          searchPlaceholder: '搜索仓库…',
          // 展开那一刻去拉一次：别处刚加过库，这里也该立刻看得到
          onOpen: () => void load(),
          'onUpdate:modelValue': onPick,
        }),
        // 值里那一格不在清单里（图上存的老值、或那边把库移除了）⇒ 照原样留着但要说得出来，
        // 悄悄吞掉等于让人以为"我明明选过"。两档的**后果**不同所以要分别说：路径档还会拿它去 realpath，
        // id 档的读数会直接拒（不回一份空集冒充「这个库里没有」）。
        missing.length
          ? h('div', { class: 'vault-select__note' }, props.mode === 'id'
            ? `清单里没有 id：${missing.join('、')}（读数会直接报「清单里没有这一枚」，不会回一份空结果）`
            : `清单里没有：${missing.join('、')}（仍会按这个路径去读）`)
          : null,
        note.value ? h('div', { class: 'vault-select__note' }, note.value) : null,
      ])
    }
  },
})
