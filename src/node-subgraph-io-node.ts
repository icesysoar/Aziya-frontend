/**
 * subgraph-io-node.ts — 子图下钻视图里那两条「接口括号」（立，//定形状）。**派生件**：端口清单、每格状态、连线全由
 * subgraph-interface.ts 从容器的接口段（data.subgraph.inputs/outputs）现算，本组件只摆那份读数 —— **不写任何数据、也不进文档**（写回前由 stripInterfaceView 剥掉）。
 * 方位按本仓唯一规则 **上入下出**：连入块摆在内容之上、把手开在自己底边；连出块摆在内容之下、把手开在自己顶边（ComfyUI 那边是左右摆，这里刻意不照抄）。
 * 画法：**不画卡片壳**（标题行/说明段/每行一面底色块一概不留），只一条括号横线 + 每一格一颗点；行只摆「画得出线的那一格」（判据 BlockPort.visible，
 * 在 subgraph-interface 一处算；起**包含参数提升格** —— 它也有一根真线拉到内部插座）。名字用属性名、来源路径退到悬浮说明；点色跟着**这根线另一头
 * 那个端口**的真实类型（portFaceType），于是它就是一枚万能接口；尾部那颗空点永远挂着：把内部那一格拖到它上面 = 多长一格。
 * 宽与格数由派生口算好交下来（data.slots / data.width），块**横向居中**在内容包围盒上（那枚「连入」牌已退役）；点与名字对齐靠两边用**同一个**
 * portLeft(index, total)，间距上限只在 CSS 里给这一块覆盖一次（--an-port-gap）；双击改名走注入的 data.rename（判据 renameInterfacePort 一处，只写 alias、
 * 绝不动 id），**没有注进改名口时整块改名入口不出现**。必须是 .ts 函数式组件：经 node-registry 挂进后端可达的静态图，`.vue` 会让 npm run mock 当场起不动。
 */
import { defineComponent, h, ref } from 'vue'
import { Handle, Position } from '@vue-flow/core'
import { getPortColor } from './node-port-types.ts'
import { portLeft } from './node-widget-renderers.ts'
import {
  DRAG_START_PX, SGIO_SLOT_W, SGIO_TILE_W, dropBeforeId, interfaceHandleId, newSlotHandleId,
  portStateText, sgioBlockWidth, shortPortLabel, slotShiftFromDelta,
} from './node-subgraph-interface.ts'
import type { BlockPort, RenamePort, ReorderPort } from './node-subgraph-interface.ts'
/** 一行的形状由派生口定义（这里再写一遍字面量联合，就是加一个读数要改两个文件） */
type PortRow = BlockPort

/** 派生口注进来的改名函数（没注 = 这一屏不给改名入口） */
type RenameFn = RenamePort | null | undefined
/** 换序口。没注进来就**不给可拖的样子** —— 拖了没落点就是假控件（与改名入口同一条规矩） */
type ReorderFn = ReorderPort | null | undefined

interface BlockData {
  dir?: 'in' | 'out'
  label?: string
  title?: string
  ports?: PortRow[]
  /** 含尾部那颗空槽的把手位数（派生口算好，组件不再自己数） */
  slots?: number
  /** 这一块的宽度（同上；缺省时才按格数现算一次，用同一把 sgioBlockWidth） */
  width?: number
  /** Houdini 21 原版逐口伪节点：每外部输入/输出口一块 `Sub-Network Input/Output #N` */
  single?: boolean
  /** 1-based 端口序号，与 derive 时生成的 id 后缀一致 */
  index?: number
  rename?: RenameFn
  /** 换序口：注不进来就不给"可拖"的样子，与 rename 同一条规矩 */
  reorder?: ReorderFn
}

export default defineComponent({
  name: 'NodeSubgraphIO',
  props: ['id', 'data', 'selected'],
  setup(props: any) {
    /** 正在改名的那一格（本地状态：它不属于接口段，写出去才算） */
    const editing = ref<{ id: string; value: string } | null>(null)
    /**
     * 拖拽与选中的本地态必须住在 **setup** 这一层，和 `editing` 同一个位置（修的真缺陷）。
     * 我第一版把 `drag / dropAt / selectedId` 写进了 render 函数体里 —— 那里每次重渲染都会
     * 重新执行，于是每渲染一次就换一个新的 ref：handler 写进的是**上一个** ref，下一次渲染读的是
     * 新那个（永远 null）。表现就是"我点了没反应、拖起来也没反馈"，而代码看着全对。
     * 锁：⑰-2（单击后那一枚要带上 is-selected）—— 放在 render 体里它必红。
     */
    const drag = ref<{ id: string; from: number; pointerId: number; x0: number; dx: number; live: boolean } | null>(null)
    /** 这一拍落在谁前面（只为本屏那根插入线服务，落序本身在 pointerup 那一刻才写） */
    const dropAt = ref<string | null>(null)
    /** 单击选中那一格（，用户点名的顺序：「选中胶囊再双击，就可以修改输入的命名」）—— 滑块跟着它走 */
    const selectedId = ref<string | null>(null)
    return () => {
      const data = (props.data || {}) as BlockData
      const dir = data.dir === 'out' ? 'out' : 'in'
      const all: PortRow[] = Array.isArray(data.ports) ? data.ports : []
      // 只摆画得出线的那一格（② + ）。判据不在这里算，也不在外壳那一屏再算一遍。
      const ports = all.filter((p) => p.visible !== false)
      const handleType = dir === 'in' ? 'source' : 'target'
      const handlePos = dir === 'in' ? Position.Bottom : Position.Top
      // 位数与宽度优先吃派生口那份（同一把算式在两处各跑一遍，迟早一个说 5 一个说 4）
      // 第四轮：这一处只数**摆着名字的那几格**，尾部那颗空点不再占一格（见 sgioBlockWidth 那段）。
      const cellCount = Number(data.slots) > 0 ? Number(data.slots) : ports.length
      const width = Number(data.width) > 0 ? Number(data.width) : sgioBlockWidth(cellCount, !ports.length)
      // portLeft 的除数是 (total-1)，0 格时会算出 NaN ⇒ 空块按一格铺（那一块只有一颗空点与一句话）
      const total = Math.max(1, cellCount)
      const rename: RenameFn = typeof data.rename === 'function' ? data.rename : null
      /**
       * 空态说明分两句（2026-10-29 重做 UI）：一句上屏、一句进读屏。
       * 原来只有那一句 30 字的操作指令（「把内部那一格拖到这颗点上：多长一格输入」），
       * 既上屏又当悬停胶囊（`data-label` → CSS `::after`）—— 块一窄就换行或溢出，
       * 而且「先说动作再说结果」的语序要读到第三个分句才知道这是干什么的。
       * 屏上与悬停胶囊只留「拖入内部端口」六个字；完整说明交给 aria-label。
       */
      const emptyTitle = dir === 'in' ? '拖入内部端口' : '拖出内部端口'
      const emptyAria = dir === 'in'
        ? '把内部那一格拖到这颗点上，就多长一格输入'
        : '把内部那个出口拖到这颗点上，就多长一格输出'

      const handles = ports.map((p, idx) => h(Handle, {
        id: interfaceHandleId(dir === 'in' ? 'out' : 'in', p.id),
        type: handleType,
        position: handlePos,
        'data-label': p.label,
        'data-porttype': p.type,
        class: ['alpha-node__handle', `alpha-node__handle--${handleType}`, 'alpha-sgio__handle'],
        style: {
          // 万能接口那一句：颜色 = 这根线另一头那个端口的类型（portFaceType 已按落点算好）
          background: getPortColor(p.type),
          borderColor: getPortColor(p.type),
          left: portLeft(idx, total),
        },
      }))
      handles.push(h(Handle, {
        id: newSlotHandleId(dir),
        type: handleType,
        position: handlePos,
        'data-label': emptyTitle,
        'aria-label': emptyAria,
        class: ['alpha-node__handle', `alpha-node__handle--${handleType}`, 'alpha-sgio__handle', 'alpha-sgio__handle--new'],
        /**
         * 这一颗**不占布局位**（第四轮）：钉在轨道右端外，形状对齐顶部那排标签尾巴上那颗「+」。
         * 以前它吃一格 `portLeft(ports.length, total)`，于是十二格的边界右边永远挂着一整格 88px 的
         * 空档 —— 用户实拍图1 那支红箭头指的就是那里。
         * 这不违背「点与名字吃同一个算式」：那条说的是**有名字的每一格**，而这一颗没有名字，
         * 它说的是"往这儿加"。写 inline 而不是写进 CSS：`.node-editor-shell .vue-flow__handle-*`
         * 那一族的存在意味着同一条 left 在样式表里要赢两次才算数（本文件 ⑮-3 那把锁说的就是这类事）。
         */
        style: { left: 'calc(100% + 4px)' },
      }))

      /** 收一次改名：交回注入的改名口，结果那句话由导航出声（组件不留第二份文案） */
      const commit = (p: PortRow) => {
        const cur = editing.value
        if (!cur || cur.id !== p.id) return
        editing.value = null
        rename?.(dir, p.id, cur.value)
      }
      const nameCell = (p: PortRow) => {
        const cur = editing.value
        if (rename && cur && cur.id === p.id) {
          // 输入框里的拖字不该被画布抢走（否则改名改一半把整块拖走了）
          return h('input', {
            class: 'alpha-sgio__input',
            value: cur.value,
            'aria-label': `重命名接口 ${p.label}`,
            onMousedown: (e: Event) => e.stopPropagation(),
            onClick: (e: Event) => e.stopPropagation(),
            onDblclick: (e: Event) => e.stopPropagation(),
            onInput: (e: Event) => { editing.value = { id: p.id, value: (e.target as HTMLInputElement).value } },
            onKeydown: (e: KeyboardEvent) => {
              if (e.key === 'Enter') { e.preventDefault(); commit(p) }
              else if (e.key === 'Escape') { e.preventDefault(); editing.value = null }
            },
            onBlur: () => commit(p),
          })
        }
        return h('span', {
          class: ['alpha-sgio__name', rename ? 'alpha-sgio__name--editable' : null, p.custom ? 'alpha-sgio__name--renamed' : null],
          // 屏上只放 4 个字（他裁的），**全称与状态话都交给胶囊那一层的一处 title**：
          // 名字自己再挂一条 title 就是同一格两层浮窗，而里面那层信息更少（悬停到字上反而看不全）。
        }, shortPortLabel(p.label))
      }

      /**
       * Houdini 21 原版逐口伪节点（`Sub-Network Input #N` / `Sub-Network Output #N`）。
       * 2026-12-25 按用户截图重做：瓦片内只放编号（1/2/3/4），名字 `Sub-Network Input #N`
       * 写在瓦片右侧外面（和普通节点名同一位置），不再把类型名 + 编号 + 端口名堆两行。
       * 端口名/来源/状态收进悬停说明；双击瓦片或标签改名（P 仍走注入的 data.rename 一处）。
       */
      if (data.single === true) {
        const p = ports[0]
        // data.label 本身就是 `Sub-Network Input #N`（buildInterfaceView 已带编号）；缺省时才自己拼，避免出现 `#1 #1`
        const rawLabel = String(data.label || '').trim()
        const tileTitle = rawLabel || `${dir === 'in' ? 'Sub-Network Input' : 'Sub-Network Output'} #${data.index ?? 1}`
        // 用户改过名（alias）时必须看得见，否则改名没反馈：原名后追加「· 自定义名」
        const shownLabel = p?.custom && p.label ? `${tileTitle} · ${p.label}` : tileTitle
        const cur = editing.value
        const editingThis = !!(rename && p && cur && cur.id === p.id)
        /** 牌外名字：编辑中变输入框，其余时候就是一行 `Sub-Network Input #N` */
        const labelNode = editingThis && cur && p
          ? h('input', {
            class: 'alpha-sgio__input alpha-sgio-tile__input',
            value: cur.value,
            'aria-label': `重命名接口 ${p.label}`,
            onMousedown: (e: Event) => e.stopPropagation(),
            onClick: (e: Event) => e.stopPropagation(),
            onDblclick: (e: Event) => e.stopPropagation(),
            onInput: (e: Event) => { editing.value = { id: p.id, value: (e.target as HTMLInputElement).value } },
            onKeydown: (e: KeyboardEvent) => {
              if (e.key === 'Enter') { e.preventDefault(); commit(p) }
              else if (e.key === 'Escape') { e.preventDefault(); editing.value = null }
            },
            onBlur: () => commit(p),
          })
          : h('span', {
            class: ['alpha-sgio-tile__label', rename ? 'is-editable' : null, p?.custom ? 'is-renamed' : null],
          }, shownLabel)
        const openRename = rename && p
          ? (e: MouseEvent) => { e.stopPropagation(); editing.value = { id: p.id, value: p.label } }
          : undefined
        return h('div', {
          class: [
            'alpha-node',
            'alpha-node--subgraph-io',
            'alpha-node--sgio-tile',
            `alpha-node--subgraph-io--${dir}`,
            { 'alpha-node--selected': props.selected },
          ],
          style: { width: `${Number(data.width) > 0 ? Number(data.width) : SGIO_TILE_W}px`, '--node-color': 'var(--an-type-blueprint)' },
          'aria-label': tileTitle + (p?.label ? ' · ' + p.label : ''),
          title: [tileTitle, p?.label, p?.src, p ? portStateText(dir, p.state) : '', rename ? '双击改名' : ''].filter(Boolean).join(' · '),
          onDblclick: openRename,
        }, [
          h('div', { class: 'alpha-sgio-tile__plate' }, [
            h('span', { class: 'alpha-sgio-tile__num' }, String(data.index ?? 1)),
          ]),
          labelNode,
          p ? h(Handle, {
            id: interfaceHandleId(dir === 'in' ? 'out' : 'in', p.id),
            type: handleType,
            position: handlePos,
            'data-label': p.label,
            'data-porttype': p.type,
            class: ['alpha-node__handle', `alpha-node__handle--${handleType}`, 'alpha-sgio-tile__handle'],
            style: { background: getPortColor(p.type), borderColor: getPortColor(p.type) },
          }) : null,
        ])
      }

      const reorder: ReorderFn = typeof data.reorder === 'function' ? data.reorder : null
      /**
       * 拖一格换序（立，第四轮**从 HTML5 拖拽换成 pointer 事件**）。
       *
       * 为什么不能照抄顶部那排标签的 HTML5 拖拽：它在画布里**根本起不来**。vue-flow 自己的
       * 样式表把 `.vue-flow__node` 设成 `user-select: none`（实测读数
       * `node_modules/@vue-flow/core/dist/style.css:142`），而 Blink 对这样的子树不启动原生拖拽
       * —— 标签条不在任何节点里，一拖就走；我们这一格在节点里，按住不动。
       * 上一轮补的 `nodrag` 解的是 d3-drag 抢手势（那一条真的修好了双击），但原生拖拽的开关不在它那儿。
       * 换成 pointer 之后，这两件事都不再依赖库的默认值，也都测得到（⑱-5 走真 DOM）。
       *
       * 与标签条仍然**刻意不同**的一处：标签是 dragover 当场 splice（那片 DOM 稳定），
       * 而这里一落序就 `refreshInterfaceView()` 重铺整批节点 —— 拖到一半重铺会把正跟手的那个元素换掉。
       * 所以途中只画"落在谁前面"那根线，**写是在 pointerup 那一刻**。
       */
      // 一格在屏上多宽：吃 rect（**含画布缩放**），量不到时退回布局值（1:1 时两者本来相等，不是猜）
      const stepOf = (el: HTMLElement | null) => el?.getBoundingClientRect().width || SGIO_SLOT_W
      const ids = ports.map((p) => p.id)
      const slots = ports.map((p, idx) => h('div', {
        key: p.id,
        class: [
          'alpha-sgio__slot', `alpha-sgio__slot--${p.state}`,
          /**
           * `nodrag` 是 vue-flow **自己的拖拽过滤器**认的类名（库里默认 `noDragClassName: 'nodrag'`，
           * 实测读数在 vue-flow-core.mjs:6220，过滤器在 :5070 从事件目标往上走到节点元素找它）。
           * 加上它，d3-drag 在过滤器那一步就放行这一格，手势完整交回我们：click / dblclick 能派发，
           * pointer 事件也不会一路被节点拖拽消费掉。下面那两条 stopPropagation 是各拦一段路径的兜底。
           */
          'nodrag',
          // 没有换序口就不给"能拖"的样子（假控件这条，本仓量过好几轮）
          reorder ? 'alpha-sgio__slot--sortable' : null,
          // 选中态**不在这一格上画底**：底是那一枚滑过来的滑块（`.alpha-sgio__slider`）的事，他第 4、5 条点名的就是这条
          selectedId.value === p.id ? 'is-selected' : null,
          drag.value?.live && drag.value.id === p.id ? 'is-dragging' : null,
          dropAt.value === p.id && drag.value?.id !== p.id ? 'is-drop-before' : null,
        ],
        // 与把手同一把算式 ⇒ 名字永远正对着它那一颗点
        style: {
          left: portLeft(idx, total),
          // 拖动途中这一格跟着手走；CSS 那条 transform 吃它（与居中那半个身位合成一次）
          '--an-sgio-dx': drag.value?.live && drag.value.id === p.id ? `${drag.value.dx}px` : '0px',
        },
        // 不掐住 mousedown，vue-flow 会把"拖一格"读成"拖这一块节点"
        // （改名那颗输入框早就这么防了，同一个原因）
        onMousedown: (e: MouseEvent) => e.stopPropagation(),
        /**
         * 也要掐住 **pointerdown**：d3-drag 听的是 pointer 事件（不是只有 mousedown）。
         * 只停 mousedown 的话，第二次按下的手势仍被拖拽接管，浏览器就不再派发 dblclick。
         */
        onPointerdown: (e: PointerEvent) => {
          e.stopPropagation()
          if (!reorder || e.button !== 0) return
          drag.value = { id: p.id, from: idx, pointerId: e.pointerId, x0: e.clientX, dx: 0, live: false }
        },
        onPointermove: (e: PointerEvent) => {
          const d = drag.value
          if (!d || d.pointerId !== e.pointerId) return
          const dx = e.clientX - d.x0
          if (!d.live) {
            // 越过阈值才算"在拖"。没越过就还是一次普通单击 —— 选中与双击改名那条路不能被拖吃掉
            if (Math.abs(dx) < DRAG_START_PX) return
            d.live = true
            // 抓住指针：后面一路 move/up 都回到这一格，不必往 window 上挂监听
            ;(e.currentTarget as HTMLElement | null)?.setPointerCapture?.(e.pointerId)
          }
          d.dx = dx
          const to = Math.max(0, Math.min(ports.length - 1, d.from + slotShiftFromDelta(dx, stepOf(e.currentTarget as HTMLElement | null))))
          dropAt.value = ports[to]?.id ?? null
        },
        onPointerup: (e: PointerEvent) => {
          const d = drag.value
          drag.value = null
          dropAt.value = null
          if (!d || d.pointerId !== e.pointerId) return
          if (!d.live) return // 没真拖过 = 一次单击，让 click / dblclick 正常走
          e.preventDefault()
          e.stopPropagation()
          const before = dropBeforeId(ids, d.from, slotShiftFromDelta(e.clientX - d.x0, stepOf(e.currentTarget as HTMLElement | null)))
          if (before === null) return // 回到原位：不写、也不报"挪好了"
          reorder?.(dir, d.id, before)
        },
        onPointercancel: () => { drag.value = null; dropAt.value = null },
        /**
         * 单击 = 选中这一格（滑块滑过来，不弹输入框）；双击才进改名 —— 用户点名的那两步顺序
         * （：「选中胶囊再双击，就可以修改输入的命名」）。
         *
         * ⚠ ：这里**不许** `stopPropagation`。这一屏上有两个"选中"，不是同一个东西：
         * ① 格内滑块（`selectedId`）= "我在改这一格"；② 节点选中（vue-flow 在
         * `.vue-flow__node` 的 **click** 上做，见 `onSelectNode`）= "这一块被选中了"，
         * 而左右那条浮窗菜单**只认这一份**。以前掐掉 click ⇒ 只有滑块滑过来、菜单一次不弹。
         * 防拖整块的手势在 pointerdown / mousedown 上已经掐过，click 不必再掐。
         */
        onClick: () => { selectedId.value = p.id },
        onDblclick: rename ? (e: MouseEvent) => {
          e.stopPropagation()
          selectedId.value = p.id
          editing.value = { id: p.id, value: p.label }
        } : undefined,
        // 这一格**唯一**的浮窗：全称（屏上只放 4 字）+ 来源路径 + 状态话 + 两个动作怎么说。
        // 路径与全称都只进这里：行上要说的是「这是哪一格」，而两颗内部节点有同名端口时那句路径还得读得到。
        title: [p.label, p.src, portStateText(dir, p.state),
          rename ? '双击改名' : null, reorder ? '按住拖动换序' : null].filter(Boolean).join(' · '),
      }, [
        nameCell(p),
        // 「里面那一格已经不在了」必须与「还没接」分开说（两种下一步动作相反），
        // 而它是**状态**不是名字 ⇒ 只跟着名字占一枚小角标，不另起一行（另起一行就没有一格高给滑块了）。
        p.state === 'missing' ? h('span', { class: 'alpha-sgio__flag' }, '断了') : null,
      ]))

      /**
       * 选中那一枚 = **轨道里唯一的一枚胶囊**，切换时平移过去（第四轮他第 4、5 条：
       * 「不需要每个接口都有胶囊，要跟顶部那样」「选中那个胶囊滑动过来」）。
       * 形状逐条照抄 `.wf-tabs__slider`（AppTopShell.vue:688），只把"量 offsetLeft"换成
       * 我们本来就有的 `portLeft`：顶部那排是内容宽的 tab，这里是等宽格子，而**格子中心与那颗点
       * 必须同源** —— 多一套几何就多一处会漂。
       */
      const selIdx = ports.findIndex((p) => p.id === selectedId.value)
      const slider = selIdx >= 0
        ? h('div', { class: 'alpha-sgio__slider', 'aria-hidden': 'true', style: { left: portLeft(selIdx, total) } })
        : null

      return h('div', {
        class: [
          'alpha-node',
          'alpha-node--subgraph-io',
          `alpha-node--subgraph-io--${dir}`,
          { 'alpha-node--selected': props.selected, 'alpha-sgio--empty': !ports.length },
        ],
        // 方向不再用一枚牌铺在块角上（它会咬住第一格的名字）：这件事对读屏与悬浮说明仍然要说。
        // 「连入 / 连出」这个词由组件自己带，不吃调用方给的 title —— 那句说的是"这一头干什么"，
        // 而方向是结构事实，换个调用方传了别的说法也不该丢。
        'aria-label': (dir === 'in' ? '连入' : '连出') + (data.title ? ' · ' + data.title : ''),
        // 类型色沿用蓝图容器那一档：这两块是同一颗容器的内外两面，换一种颜色就读不出「它属于谁」
        style: {
          '--node-color': 'var(--an-type-blueprint)',
          // 宽与格数由派生口给 ⇒ 块摆在哪与它画多宽永远是同一份读数（名字不被压成竖条，也不虚占屏）
          width: `${width}px`,
        },
      }, [
        // 无头悬空胶囊是实拍图1 那句「突兀」的主因：看不清这块是什么、属于谁。
        // 位置永远在**背对内容**的那一侧（连入块头在上、连出块头在下）：
        // 朝内容那一侧留给把手与滑块，头部不跟它们抢一行。
        h('div', { class: 'alpha-sgio__head' }, [
          h('span', { class: 'alpha-sgio__head-word' }, dir === 'in' ? '连入' : '连出'),
          h('span', { class: 'alpha-sgio__head-count' }, ports.length ? `${ports.length} 格` : '空'),
        ]),
        // 括号本身：一条横线 + 两端向内容那一侧的折角（用户点名要的那个「大型括号」形状）
        h('div', { class: 'alpha-sgio__bracket' }),
        ...handles,
        slider,
        ...slots,
        // 一块上一格都没有时，那颗空点旁边还得有一句「怎么让它不空」——
        !ports.length ? h('span', { class: 'alpha-sgio__empty' }, emptyTitle) : null,
      ])
    }
  },
})
