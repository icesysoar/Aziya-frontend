// node-tile-view.ts — 收起态瓦片（Houdini NodeShapes/rect.json 形制）的**共享渲染层；为什么住 nodes/：两处要同一颗瓦片 —— node-registry 的 renderCompactBar（普通节点；收起条 / 编排折叠卡）与 BlueprintContainerNode（蓝图壳 v29 起「瓦片 + 下巴」）；蓝图壳不能反回来 import node-registry：后者静态 import 蓝图壳（getContainerComponent）；反向就是添一组循环依赖（C-07 冻结账 = 1 组，只许减不许增）⇒ 抽成这份叶子模块；「瓦片长什么样」只有这一份实现（两处各抄一份 = 第二真相源）；只依赖叶子模块（lib/node-tile / node-bypass / execution-status / node-widget-renderers）；不 import 任何会回到 node-registry 的东西 —— 依赖图上它是被两处共享的汇点，不是环；形状与旗标语义来自 Houdini 原文（lib/node-tile.ts 是判据，本文件只拼装）；颜色在 CSS（alpha-node-layout-fix.css 的 .alpha-node__plate-* / __flag-*）

import { h, type VNode } from 'vue';
import { nodeFlagsFor, polygonPoints } from './node-tile.ts';
// 族旗标接线：显示令牌与点击派发同读一张族表（node-flag-family.ts），不再各写一份 sop 四槽
import { flagFamilyForType, flagMissingReason, flagSlotOverflow, plateSlotTokensForFamily } from './node-flag-family-wiring.ts';
import { flagFamilyOf } from './node-flag-family.ts';
import { isNodeBypassed, isNodeMuted } from './node-bypass.ts';
// 形状注册表（Houdini NodeShapes/*.json 生成的 36 形状 + type->shape 查表）；本笔先接 rect（与 lib/node-tile.ts 旧常量逐位一致，零视觉变化）；其余形状逐颗接 + 截图验收
import { shapeForNodeType, plateGeometry, shapeOutline } from './node-shape-registry.ts';
import { nodeStatus, nodeErrorText, nodeRuntime, badgeForRuntime } from './core-execution-status.ts';
import { resolveNodeGraphStatus } from './node-graph-status.ts';
import { nodeChip } from './node-chip.ts';
import { nodeIconKey } from './node-icon-key.ts';
import { renderNodeTileBadges, type HoudiniBadge } from './node-houdini-badges.ts';
import { nodeErrorDataOfNode, type NodeErrorData } from './node-error-view.ts';
import { renderErrorTriangleSvg } from './node-error-mark.ts';

/* 读节点运行锁（真源 node.data.locked，缺省 false）；原 node-registry 里的 isNodeLockedInline 搬到这里：两处消费（renderCompactBar / 本文件）；共读一份，不再各写一行。（node-form.ts 里没有同名的 —— 那句「与 node-form.isNodeLocked；等价」的旧注说的是已经不存在的函数，别再引用。） */
export function isNodeLocked(nodeData: unknown): boolean {
  return !!(nodeData && (nodeData as { locked?: unknown }).locked);
}

/** 名字下方的被调用数据摘要按 Houdini 类型分色：数值/几何/组 → 蓝，字符串/文件路径 → 黄 */
function summaryValueSpans(summary: string): VNode[] {
  const NUMERIC = /^-?\d+(\.\d+)?$|^(true|false|null|none)$|^\d+(\.\d+)?\s*([a-z%]+)?$|^\d+(\.\d+)?\s*[-xX×]\s*\d+/i;
  const FILE_EXT = /\.(fbx|obj|glb|gltf|png|jpe?g|webp|svg|json|ya?ml|txt|csv|mp4|wav|geo|hip|usd[a]?|abc|exr|hdr|mp3)$/i;
  return summary.split(/,\s*/).map((raw) => {
    const part = raw.trim();
    if (!part) return null;
    const m = part.match(/^([^:=]+)[:=]\s*(.+)$/);
    const val = (m ? m[2] : part).trim();
    const isText = FILE_EXT.test(val) || /^["'].*["']$/.test(val) || (!!m && !NUMERIC.test(val));
    return h('span', {
      class: isText ? 'alpha-node__tile-summary--type' : 'alpha-node__tile-summary--value',
    }, part);
  }).filter(Boolean) as VNode[];
}

/** 旗标提示文案（语义同 Houdini 的 bypass / lock / template / display 四槽 + 槽 1 的软锁第二旗） */
const FLAG_TITLES: Record<string, string> = {
  bypass: '已忽略（执行时跳过这颗）',
  lock: '运行锁（参数与几何锁定）',
  'softlock': '已冻结（软锁：不跟随上游，用定在节点上的结果）',
  template: '静音（在图上，不参与计算）',
  display: '输出节点（显示旗：跑图跑到它为止）',
  render: '渲染旗（Render，可独立于显示旗）',
  selectableTemplate: '可选模板旗（Selectable Template）',
};

// Houdini 旗字母 → 本仓状态键（与 node-flag-family-wiring 同一套语义）；提示文案按字母取，**不按槽号** —— vop 族的槽 3 是 bypass，写死「槽 3 = 输出节点」就会骗人
const STATE_BY_LETTER: Readonly<Record<string, string>> = { b: 'bypass', l: 'lock', K: 'softlock', t: 'template', d: 'display', r: 'render', f: 'selectableTemplate' };

/* 一块旗标槽的悬停说明：**说自己是谁**，再补「这一下会怎样」；四槽都给（含素板），因为用户只能靠颜色认按钮 —— 没有文字时，点粉块亮黄旗会被读成「按钮错乱」 */
function slotTitle(slot: number, token: string | null, clickable: boolean, family: string): string {
  const at = flagFamilyOf(family)?.slots.find((s) => s.slot === slot);
  const gap = flagMissingReason(family, slot);
  // 族里这槽是本仓没实现的旗：标题点名报出，不静默留一块素板让人猜
  if (gap) return `${gap} · 暂不可点`;
  const stateKey = token === 'softlock' ? 'softlock' : at ? STATE_BY_LETTER[at.flag] : undefined;
  const base = (stateKey && FLAG_TITLES[stateKey]) || '';
  const prefix = at ? `[${family}/${at.flag}] ` : '';
  if (!clickable) return `${prefix}${base} · 由执行状态驱动，不能手动切换`;
  // display 是**可保存的开关**（data.display，同类只留一颗）；不是「跑一下」那类瞬时动作 —— 跑一下屏上什么都不留，用户读起来就是「按了没反应」
  if (stateKey === 'display') return `${prefix}${base} · ${token ? '再点一次取消输出标记' : '点击标记为输出节点（跑图停在这颗）'}`;
  // 槽 1 是 Houdini 的「一槽双旗」：本仓把第二旗（软锁 K）接到 Shift 上 —— 不写进提示；就等于这功能不存在（原文 sop.json 靠右键菜单切换，我们这层没有菜单）
  const softHint = at?.secondaryFlag && STATE_BY_LETTER[at.secondaryFlag] ? '（Shift+点击 = 冻结/解冻）' : '';
  return `${prefix}${base} · ${token ? '再点一次关闭' : '点击开启'}${softHint}`;
}

export interface TileOpts {
  displayTitle?: string;
  /** 宿主已解析好的牌形状名（含规范预设外观）；缺省才从 props.data.shape 读 */
  shapeName?: string | null;
  /** 挂在瓦片**双击**上（普通节点 = 开独立页；蓝图壳 = 进入子图） */
  onToggle?: (e: MouseEvent) => void;
  /** 双击**名字**（蓝图壳 = 改名；给了才接 —— 普通节点名字无可点动作） */
  onNameDblclick?: ((e: MouseEvent) => void) | null;
  /** 图标键覆盖（蓝图壳传 'blueprint' 立方体；普通节点走 nodeDef.icon） */
  iconOverride?: string | null;
  /** 图标芯片底色覆盖（蓝图壳传 Houdini subnet 橙；不给走节点类型色） */
  chipColor?: string | null;
  /** 改名后第二行灰显的原名（Houdini 双名：改名不动原名；不给则从 nodeDef.display_name 取） */
  origName?: string | null;
  /** 旗标槽点击（Houdini 式：点牌上斜切块）。slot 0..3 = bypass/lock/template/display；
   *   四槽全可点，且都落到**可保存的数据位**上（bypass/locked/muted/display）。 */
  onFlagClick?: ((slot: number, e: MouseEvent) => void) | null;
  /** Houdini 徽标层：名字下方一行 badges（错误/警告/消息…）。缺省 undefined = 不画。 */
  badges?: HoudiniBadge[] | null;
  /** 报错视图数据（缺节点等由调用方给定；不给时从共享运行态推导）。 */
  error?: NodeErrorData | null;
  /** 名字下方蓝色参数摘要（Houdini GraphDescriptiveNameText，如 `Depth: 1`） */
  summary?: string;
}

/* 收起态瓦片（Houdini 外观蓝图）。只画「脸」：切板 + 图标 + 右缘旗标；节点名在**牌外**右缘（Houdini 原样，用户 2026-10-30「文字和 houdini 一样在外面哦」）；端口由宿主渲染在节点根上（放进瓦片会改掉 handle 的包含块，百分比定位就换了基准） */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function renderNodeTile(nodeName: string, nodeDef: { display_name?: string; icon?: string } | null | undefined, props: any, opts: TileOpts = {}): VNode {
  const o = opts || {};
  const displayTitle = o.displayTitle || nodeName;
  const onToggle = typeof o.onToggle === 'function' ? o.onToggle : () => {};
  const onFlagClick = typeof o.onFlagClick === 'function' ? o.onFlagClick : null;
  const bypassed = isNodeBypassed(props);
  const muted = isNodeMuted(props);
  const flags = nodeFlagsFor({
    // ⚠ 2026-11-29 修：这里曾写成 `isNodeBypassed(props) || isNodeMuted(props)` —— 于是点槽 2；（template 粉块）翻 data.muted 之后，**槽 0 的黄旗一起亮**，屏上读起来就是「按了粉块却成了忽略」；Houdini 原文里 bypass(b) 与 template(t) 是两颗互不相干的旗（sop.json 槽 0 / 槽 2）；静音只是「不参与计算」，不把节点标成被忽略 —— 两个判据必须分开，各亮各的槽
    bypassed,
    muted,
    locked: isNodeLocked(props.data),
    // Houdini 式冻结（2026-11-18）：结果已定在节点上 ⇒ 走**槽 1 的软锁第二旗；（sop.json `secondaryflag: K` / GraphSoftLockFlag），不再另挂右缘小块
    frozen: !!(props.data && (props.data as Record<string, unknown>).frozen),
    // 槽 3（display）：可保存的输出节点标记，或「正在跑这一颗」；两者同格同色（sop.json 槽 3），前者跑完仍在（用户要的「看得到使用后的结果」）
    display: !!(props.data && (props.data as Record<string, unknown>).display),
    render: !!(props.data && (props.data as Record<string, unknown>).render),
    selectableTemplate: !!(props.data && (props.data as Record<string, unknown>).selectableTemplate),
    status: nodeStatus.value.get(props.id),
  });
  // 出错那一颗要说得出「为什么」。原宿主是那面 error 旗（已退役，Houdini 无此旗）；现在错因只留在下面瓦片的 title 上 —— 悬停瓦片即见（2026-11-29）
  const errWhy = String(nodeErrorText.value.get(String(props.id)) || '').slice(0, 160);
  // 第二行（类型名）只在它与标题不同时才有信息量，相同就不重复印一遍
  const typeName = o.origName
    ? (o.origName !== displayTitle ? String(o.origName) : '')
    : (nodeDef && nodeDef.display_name && nodeDef.display_name !== displayTitle
      ? nodeDef.display_name
      : '');
  // ── 5 块切板（Houdini rect.json）──────────────────────────────────────────；左右各两块斜切旗标块 + 中间身份区 = 5 块。轮廓与圆角由卡片自己承担；（`tileRadiusPx(--an-tile-h)` 就是 rect.json 那颗圆角），这里只补**斜切分隔；与**四块旗标区的着色** —— 重复画一遍轮廓只会得到两条对不齐的边；viewBox 用 0..1 单位 + preserveAspectRatio:none ⇒ 多边形比例直接是原文比例；描边一律 `vector-effect: non-scaling-stroke`，否则非等比缩放会把分隔线拉成一片；四槽着色令牌（Houdini sop.json 的 0..3）：槽 1 一槽双旗 —— lock 压软锁（原文 bothcolor）；运行结果态（done / error）**不在牌上**：原文没有这两支旗，改由板缘环表达（CSS `--done/--error`）
  // 族按节点类型取（显示令牌与此后点击派发同读一张表）；几何仍由形状注册表给，换肤不动结构
  const family = flagFamilyForType(nodeName);
  const slotTokens = plateSlotTokensForFamily(flags, family);
  // 牌几何从形状注册表取：data.shape 覆写优先，否则按 type id 查表；display_name 只给人看，不参与形状判据。
  const plateGeo = plateGeometry(shapeForNodeType(nodeName, o.shapeName || (props.data as { shape?: unknown } | undefined)?.shape));
  const overflow = flagSlotOverflow(family, plateGeo.polygons.length);
  if (overflow.length) console.warn(`[节点旗标] ${overflow.join('；')}；请回抄对应 NodeShapeFlags 或扩瓦片几何。`);
  // 所有形状（含 rect）都用注册表真 outline 画牌面本体与投影（2026-12-24 用户实拍纠偏）：
  // rect.json 的 outline 是切角多边形，CSS 圆角矩形与它对不齐，四角会露出「后面还加着一个框」。
  const bodyPts = polygonPoints(shapeOutline(plateGeo.name));
  const plate = h('svg', {
    class: 'alpha-node__plate',
    // Houdini 原生 uniform 坐标：x∈0..1 相对板宽，y∈0..0.3 同尺度（0=顶）。
    // 旧版 viewBox 0 0 1 1 + preserveAspectRatio:none 把 3:1 牌非等比压扁 → 曲线锯齿、尖角越界被裁。
    viewBox: '0 0 1 0.3',
    'aria-hidden': 'true',
  }, [
    // 底色本体（取代根节点 background）：形状由 Houdini 真 outline 画出，投影也按真轮廓
    h('polygon', { class: 'alpha-node__plate-body', points: bodyPts }),
    // 染色层：用户选的 --node-bg 按真轮廓铺
    h('polygon', { class: 'alpha-node__plate-tint', points: bodyPts }),
    // 旗标按钮切分线：由每个旗标按钮多边形的内边界现算（plateGeo.cuts，见 node-plate-cuts.ts），
    // 不是手画装饰线；线落点正好是按钮与中央身份区/相邻按钮的分界。
    ...(plateGeo.cuts.length ? [h('path', {
      class: 'alpha-node__plate-cut', fill: 'none',
      d: plateGeo.cuts.map(([a, b]) => `M${a[0]} ${a[1]}L${b[0]} ${b[1]}`).join(''),
    })] : []),
    // 忽略罩跟真轮廓走（2026-12-18 用户实拍「忽略那个框还是长方形」）
    ...(bypassed && plateGeo.name !== 'rect'
      ? [h('polygon', { class: 'alpha-node__plate-bypass', points: bodyPts })]
      : []),
    // 轮廓描边：所有形状（含 rect 与 tabbed_left 的顶部凸耳）统一按真 outline 画，
    // 颜色/宽度走 Houdini GraphBorderWidth；不再由 CSS 圆角矩形代画（会露出对不齐的第二道框）
    h('polygon', {
      class: 'alpha-node__plate-outline',
      'data-shape': plateGeo.name,
      points: bodyPts,
    }),
    // 形状环（选中/旗标环）：非 rect 时矩形 outline 已撤销，环改画在真轮廓上（颜色继承 --an-node-flag-ring）
    ...(plateGeo.name !== 'rect'
      ? [h('polygon', { class: 'alpha-node__plate-ring', points: bodyPts })]
      : []),
  ]);
  // ── 旗标层：**独立一层**，压在忽略/静音那层灰罩之上 ──────────────────────；2026-11-29 实测：旗标和切板同住一个 SVG 时，`.alpha-node--bypassed::before` 那层灰罩；（z-index 1，挂在根元素上）会把「被忽略那颗的黄旗」一起蒙掉 —— 而 Houdini 里正相反：牌面退到背景里，黄旗是全牌最亮的东西（GraphBypassFlag 实色 + GraphBypassColorBlend 只混牌面）；瓦片自己 `overflow: visible` 且 tile 是 z-index:0 的层叠上下文 ⇒ 在 tile 里抬 z-index 无效；只能把旗标搬到根元素下的第二层（z-index 2）。几何两处同源（同一份 plateGeo），不会错位
  // M4-c：四槽 click/mousedown 与悬停 title 全部事件委托到旗标 SVG，只留一枚 <title> 按鼠标所在槽实时换文案 —— 四槽提示与点击语义逐字不变，1000 节点省 3000 个元素 + 6000 个闭包
  const flagSlotOf = (e: Event): number => {
    const poly = (e.target as Element | null)?.closest?.('polygon[data-slot]');
    const slot = Number(poly?.getAttribute('data-slot'));
    return poly && Number.isInteger(slot) && slot >= 0 && slot < plateGeo.polygons.length ? slot : -1;
  };
  const flagLayer = h('svg', {
    class: 'alpha-node__plate-flags',
    // 与切板层同一套原生坐标（x∈0..1、y∈0..0.3），否则旗标块与切板错位
    viewBox: '0 0 1 0.3',
    'aria-hidden': 'true',
    onMouseover: (e: MouseEvent) => {
      const slot = flagSlotOf(e);
      if (slot < 0) return;
      const clickable = slot <= 3 && typeof onFlagClick === 'function';
      const text = slotTitle(slot, slotTokens[slot], clickable, family);
      const title = (e.currentTarget as SVGSVGElement | null)?.querySelector('title');
      if (title && title.textContent !== text) title.textContent = text;
    },
    onMousedown: (e: MouseEvent) => { if (flagSlotOf(e) >= 0) e.stopPropagation(); },
    onClick: (e: MouseEvent) => {
      const slot = flagSlotOf(e);
      if (slot < 0 || slot > 3 || typeof onFlagClick !== 'function') return;
      e.stopPropagation();
      onFlagClick(slot, e);
    },
  }, [
    // 悬停说明住在 SVG 里（原先挂在那枚已退役的右缘小方块上）：牌上没有文字层，而「这块是哪个旗、现在开没开」得说得出话
    h('title', slotTitle(0, slotTokens[0], typeof onFlagClick === 'function', family)),
    ...plateGeo.polygons.map((poly, slot) => {
      const clickable = slot <= 3 && typeof onFlagClick === 'function';
      const token = slotTokens[slot];
      return h('polygon', {
        class: 'alpha-node__plate-flag' + (clickable ? ' alpha-node__plate-flag--clickable' : ''),
        'data-slot': String(slot),
        'data-on': token || undefined,
        points: polygonPoints(poly),
      });
    }),
  ]);
  // 徽章与描边同源：一处推导，节点只显示一种状态（票 03）
  const rt = nodeRuntime.value.get(String(props.id))
  const badge = badgeForRuntime(rt)
  // Houdini 报错读法（badges.txt Large 档「behind the node」+ GraphLargeBadge*）：
  // 错误大徽标是节点后方独立的一颗红色三角感叹号，从牌左缘探出；与中间原有图标无关，
  // 图标 chip 恒渲染不动。点三角开 Node Info；不再用红描边、文字牌（err）或名字下红点。
  const isRtError = rt?.status === 'error' || nodeStatus.value.get(String(props.id)) === 'error'
  const tileBadges: HoudiniBadge[] = [...(o.badges || [])]
  const dataRec = (props.data || {}) as Record<string, any>
  if (!tileBadges.some((b) => b.kind === 'warning') && (dataRec.warning || dataRec.status === 'warning' || (Array.isArray(dataRec.warnings) && dataRec.warnings.length > 0))) {
    tileBadges.push({ kind: 'warning', title: String(dataRec.warning || (Array.isArray(dataRec.warnings) ? dataRec.warnings[0] : '') || '节点警告') })
  }
  if (!tileBadges.some((b) => b.kind === 'message') && (dataRec.message || dataRec.status === 'message')) {
    tileBadges.push({ kind: 'message', title: String(dataRec.message || '节点消息') })
  }
  if (!tileBadges.some((b) => b.kind === 'comment') && typeof dataRec.comment === 'string' && dataRec.comment.trim()) {
    tileBadges.push({ kind: 'comment', title: String(dataRec.comment) })
  }
  if (!tileBadges.some((b) => b.kind === 'locked') && (dataRec.assetLocked || dataRec.bpLocked || (dataRec.locked && (dataRec.blueprintId || dataRec.assetVersion)))) {
    tileBadges.push({ kind: 'locked', title: '节点已锁定' })
  }
  if (isRtError && !tileBadges.some((b) => b.kind === 'error')) {
    tileBadges.push({
      kind: 'error',
      title: errWhy ? `节点执行出错：${errWhy}` : (badge?.title || '出错了：执行失败，展开看日志里的原因'),
    })
  }
  const errorBadge = tileBadges.find((b) => b.kind === 'error')
  const hasError = !!errorBadge
  const visibleBadges = tileBadges.filter((b) => b.kind !== 'error')
  // B01 固定 8 状态（等待/运行/完成/错误/停止/缓存/冻结/绕过）：与运行条、自动化 inspect 共用一份判据
  const graphStatus = resolveNodeGraphStatus({
    data: props.data,
    runStatus: nodeStatus.value.get(String(props.id)),
    runtime: nodeRuntime.value.get(String(props.id)),
    errorText: nodeErrorText.value.get(String(props.id)),
  })
  // 报错视图数据：走壳标准错误模型（缺节点/执行失败/无详情），节点页与应用面板共用同一份。
  const errorData = hasError
    ? (o.error || nodeErrorDataOfNode({ id: props.id, type: nodeName, data: props.data }, displayTitle, false))
    : null
  const summary = String(o.summary || (props.data as { summary?: unknown } | undefined)?.summary || '')
  return h('div', {
    class: 'alpha-node__tile',
    'data-shape': plateGeo.name,
    'data-runtime-danger': badge?.danger && !isRtError ? '1' : undefined,
    'data-graph-status': graphStatus,
    title: (typeName ? `${displayTitle} · ${typeName}` : displayTitle) + ` · 状态：${graphStatus}` + (errWhy ? ` · 出错：${errWhy}` : ''),
    // 报错节点 MMB（2026-12-24 用户裁定）：报错详情不弹浮窗，统一进节点应用面板（NodePagePanel / DockNodePanel 同源）。
    // 非报错节点（含蓝图壳）按 Houdini info.txt：MMB 临时看 Node Info（松手关），Ctrl+MMB 固定；
    // 瓦片是叶子渲染层（拿不到画布 ref / 蓝图定义表），带 nodeId + 锚点走 window 事件桥，由画布面板算数据并弹窗。
    onMousedown: (e: MouseEvent) => {
      if (e.button !== 1) return
      e.preventDefault()
      e.stopPropagation()
      if (hasError) {
        window.dispatchEvent(new CustomEvent('alpha-node-page-open', { detail: { nodeId: String(props.id), info: errorData } }))
        return
      }
      const anchor = (e.currentTarget || e.target) as Element | null
      window.dispatchEvent(new CustomEvent('alpha-node-info-open', {
        detail: { nodeId: String(props.id), anchor, pinned: e.ctrlKey === true },
      }))
    },
    onAuxclick: (e: MouseEvent) => { if (e.button === 1) e.preventDefault() },
    // 2026-10-30 用户令（红叉实拍）：瓦片上的 ? 与 +/∨ 两颗圆钮**删掉** —— 内容入口；为**双击瓦片**（stopPropagation 防止冒泡到画布双击缩放）。恒瓦片后双击 = 打开；独立页（onToggle 实参由 renderCompactBar 递 openNodePageFromTile）
    onDblclick: (e: MouseEvent) => { e.stopPropagation(); onToggle(e); },
  }, [
    plate,
    flagLayer,
    // 错误大徽标：节点最底层左侧独立三角（不挡中间图标），点它打开节点应用面板看报错。
    hasError ? h('span', {
      class: 'alpha-node__tile-error',
      role: 'button',
      'aria-label': errorBadge?.title || 'Error Badge',
      title: errorBadge?.title || 'Error Badge',
      onClick: (e: MouseEvent) => {
        e.stopPropagation()
        e.preventDefault()
        window.dispatchEvent(new CustomEvent('alpha-node-page-open', { detail: { nodeId: String(props.id), info: errorData } }))
      },
    }, [renderErrorTriangleSvg()]) : [],
    // 名字在**牌外**（Houdini 原样：牌里只有图标 + 五块切板，节点名画在牌右侧）；onNameDblclick 只由蓝图壳递（双击名字 = 改名）：必须 stopPropagation；否则冒泡到瓦片的 onToggle —— 改个名把人带进子图就是事故
    // 名字在**牌外**（Houdini 原样：牌里只有图标 + 五块切板，节点名画在牌右侧）；onNameDblclick 只由蓝图壳递（双击名字 = 改名）：必须 stopPropagation；否则冒泡到瓦片的 onToggle —— 改个名把人带进子图就是事故。
    // 改名双名（2026-12-18 用户口述原版样式）：新名强对比主行 + 原类型名灰显小字（主题轴 --an-muted-foreground，不硬编码 hex）
    h('span', {
      class: ['alpha-node__tile-name', typeName ? 'has-orig' : ''],
      title: typeName ? `${displayTitle} · ${typeName}` : displayTitle,
      'data-node-id': String(props.id),
      // 单击名字 = Houdini 式改名（2026-12-27）：只报锚点矩形，行内输入框由 CanvasPanel 唯一渲染
      onClick: (e: MouseEvent) => {
        e.stopPropagation();
        e.preventDefault();
        const root = e.currentTarget as HTMLElement | null;
        if (!root) return;
        // 行内框只盖自定义名那一行（Houdini：按原文字高度、横向拉长），不盖灰色绝对名
        const anchor = (root.querySelector('.alpha-node__tile-name-main') as HTMLElement | null) || root;
        const r = anchor.getBoundingClientRect();
        window.dispatchEvent(new CustomEvent('alpha-node-name-edit', { detail: { nodeId: String(props.id), title: displayTitle, rect: { left: r.left, top: r.top, width: r.width, height: r.height } } }));
      },
    }, typeName
      ? [h('span', { class: 'alpha-node__tile-name-orig' }, typeName), h('span', { class: 'alpha-node__tile-name-main' }, displayTitle)]
      : displayTitle),
    // Houdini 名字下方参数摘要：被调用数据按数据类型分色 —— 数值/几何/组走蓝，字符串/文件路径走黄
    ...(summary ? [h('span', { class: 'alpha-node__tile-summary' }, summaryValueSpans(summary))] : []),
    // 非错误徽标层（warning/message 等后续沿用）；error 已由独立大徽标表达
    renderNodeTileBadges(visibleBadges) || [],
    // 其余非错误的运行态读数仍走原 runtime-badge（票 03）；error 已统一进独立大徽标
    badge && !isRtError ? [h('span', {
      class: 'alpha-node__runtime-badge',
      title: badge.title,
      style: {
        fontSize: '10px',
        color: '#fff',
        background: 'rgba(0,0,0,0.35)',
        borderRadius: '3px',
        marginLeft: '4px',
        lineHeight: '1',
        pointerEvents: 'none',
      },
    }, badge.icon)] : [],
    h('div', { class: 'alpha-node__tile-face' }, [
      // 中间原图标恒渲染，错误大徽标不替换也不占用这一格（2026-12-24 用户纠偏）
      // 芯片（圆底 + 字形 + 运行进度环）只有一枚组件，几处消费点共用 —— 见 node-chip.ts 头注；键由 nodeIconKey 一处解析：绕过它自己递 null 给工厂，就会「画布念一枚、页签念另一枚」
      nodeChip({
        type: nodeName,
        iconKey: o.iconOverride || nodeIconKey({ type: nodeName, title: displayTitle, defIcon: nodeDef && nodeDef.icon }),
        color: o.chipColor || null,
        node: { id: props.id, data: props.data },
        surface: 'tile',
      }),
    ]),
  ]);
}
