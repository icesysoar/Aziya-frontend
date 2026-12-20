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
import { nodeChip } from './node-chip.ts';
import { nodeIconKey } from './node-icon-key.ts';
// 票04：Houdini merge 节点下方 multi-input 白框的数据源（单口收多线，白框按入线顺序列出）
import { mergeInputList, type MergeInputEntry } from './merge-input-list.ts';
// 合并节点外圈（Houdini 21 选中浮窗 GraphFlyout）：几何全在 merge-outer-ring.ts，这里只拼 SVG
import { RING_LAYERS, RING_SNOWFLAKE_PATH, ringCapPath, ringFlagColorVar, ringWedges } from './merge-outer-ring.ts';

/** 外圈扇区里的图标（单位 = 牌宽，中心在原点、正立不旋转）；颜色/线宽在 CSS 里按令牌取 */
function ringIcon(stateKey: string): VNode[] {
  switch (stateKey) {
    case 'bypass':
      // 忽略：粗黄下箭头（原版截图为圆头粗箭头）
      return [
        h('path', { class: 'alpha-node__ring-stroke alpha-node__ring-stroke--mid alpha-node__ring-ink--bypass', d: 'M0,-0.05V0.022M-0.042,0L0,0.042L0.042,0' }),
      ];
    case 'display':
      // 显示：蓝眼（杏仁外框 + 实心瞳）
      return [
        h('path', { class: 'alpha-node__ring-stroke alpha-node__ring-stroke--thin alpha-node__ring-ink--display', d: 'M-0.075,0Q0,-0.054 0.075,0Q0,0.054 -0.075,0Z' }),
        h('circle', { class: 'alpha-node__ring-solid alpha-node__ring-ink--display', cx: '0', cy: '0', r: '0.03' }),
      ];
    case 'info':
      // 信息：粗体衬线 i（圆点 + 旗形横 + 竖干 + 底座）
      return [
        h('circle', { class: 'alpha-node__ring-solid alpha-node__ring-ink--info', cx: '0', cy: '-0.05', r: '0.019' }),
        h('path', { class: 'alpha-node__ring-solid alpha-node__ring-ink--info', d: 'M-0.028,-0.028L0.022,-0.028L0.022,-0.012L0.006,-0.012L0.006,0.05L0.042,0.05L0.042,0.066L-0.032,0.066L-0.032,0.05L-0.008,0.05L-0.008,-0.012L-0.028,-0.012Z' }),
      ];
    case 'lock':
      // 锁：浅钢蓝雪花
      return [
        h('path', { class: 'alpha-node__ring-stroke alpha-node__ring-stroke--mid alpha-node__ring-ink--lock', d: RING_SNOWFLAKE_PATH }),
      ];
    case 'template':
      // 模板：淡紫 T 恤（领口 + 袖 + 身 + 中缝梯纹）
      return [
        h('path', { class: 'alpha-node__ring-solid alpha-node__ring-ink--template', d: 'M-0.02,-0.086Q0,-0.07 0.02,-0.086L0.058,-0.079L0.073,-0.041L0.05,-0.028L0.042,-0.038L0.042,0.086L-0.042,0.086L-0.042,-0.038L-0.05,-0.028L-0.073,-0.041L-0.058,-0.079Z' }),
        h('rect', { class: 'alpha-node__ring-solid alpha-node__ring-ink--template-spine', x: '-0.012', y: '-0.016', width: '0.024', height: '0.094', rx: '0.004' }),
        ...[0, 1, 2, 3, 4, 5].map((i) => h('rect', {
          class: 'alpha-node__ring-solid alpha-node__ring-ink--template',
          x: '-0.012', y: String(Number((-0.004 + i * 0.014).toFixed(3))), width: '0.024', height: '0.006',
        })),
      ];
    default:
      return [];
  }
}

/**
 * 合并节点外圈（Houdini 21 选中浮窗 GraphFlyout）：圆盘 + 紫芯 + 灰帽 + 灰点 + 五枚 40° 扇区。
 * 四旗扇区可点，走与切板同一套 onFlagClick(slot)；信息扇区只展示。几何全来自 merge-outer-ring.ts。
 */
function renderMergeOuterRing(
  slotTokens: readonly (string | null)[],
  onFlagClick: ((slot: number, e: MouseEvent) => void) | null,
  family: string,
): VNode {
  const L = RING_LAYERS;
  const wedges = ringWedges().map((w) => {
    if (w.kind === 'info') {
      return h('g', {
        class: 'alpha-node__ring-wedge alpha-node__ring-info',
        'data-role': 'info',
        'data-angle': String(w.angleDeg),
      }, [
        h('path', { class: 'alpha-node__ring-fill', d: w.fill.path }),
        h('g', { class: 'alpha-node__ring-icon alpha-node__ring-icon--info', transform: `translate(${w.cx} ${w.cy})` }, ringIcon('info')),
        h('title', '信息（Houdini 浮窗信息区）'),
      ]);
    }
    const slot = w.slot as number;
    const clickable = typeof onFlagClick === 'function';
    const token = slotTokens[slot] || null;
    return h('g', {
      class: 'alpha-node__ring-wedge alpha-node__ring-flag' + (clickable ? ' alpha-node__ring-flag--clickable' : ''),
      'data-slot': String(slot),
      'data-on': token || undefined,
      'data-angle': String(w.angleDeg),
      style: { '--ring-flag-color': ringFlagColorVar(w.stateKey as 'display' | 'bypass' | 'lock' | 'template', token) },
      ...(clickable ? {
        onMousedown: (e: MouseEvent) => e.stopPropagation(),
        onClick: (e: MouseEvent) => { e.stopPropagation(); onFlagClick!(slot, e); },
      } : {}),
    }, [
      h('path', { class: 'alpha-node__ring-fill', d: w.fill.path }),
      h('path', { class: 'alpha-node__ring-strip', d: w.strip!.path }),
      h('g', { class: `alpha-node__ring-icon alpha-node__ring-icon--${w.stateKey}`, transform: `translate(${w.cx} ${w.cy})` }, ringIcon(w.stateKey)),
      h('title', slotTitle(slot, token, clickable, family)),
    ]);
  });
  return h('svg', {
    class: 'alpha-node__ring',
    viewBox: '-1 -1 2 2',
    'data-merge-ring': '1',
    'aria-hidden': 'true',
  }, [
    h('circle', { class: 'alpha-node__ring-disc', cx: '0', cy: '0', r: String(L.discRadius) }),
    h('circle', { class: 'alpha-node__ring-core', cx: '0', cy: '0', r: String(L.coreRadius) }),
    h('path', {
      class: 'alpha-node__ring-cap',
      d: ringCapPath(),
      'stroke-width': String(L.cap.strokeWidth),
      'stroke-linecap': 'round',
    }),
    h('circle', { class: 'alpha-node__ring-dot', cx: String(L.dot.cx), cy: String(L.dot.cy), r: String(L.dot.r) }),
    ...wedges,
  ]);
}

/* 读节点运行锁（真源 node.data.locked，缺省 false）；原 node-registry 里的 isNodeLockedInline 搬到这里：两处消费（renderCompactBar / 本文件）；共读一份，不再各写一行。（node-form.ts 里没有同名的 —— 那句「与 node-form.isNodeLocked；等价」的旧注说的是已经不存在的函数，别再引用。） */
export function isNodeLocked(nodeData: unknown): boolean {
  return !!(nodeData && (nodeData as { locked?: unknown }).locked);
}

/** 旗标提示文案（语义同 Houdini 的 bypass / lock / template / display 四槽 + 槽 1 的软锁第二旗） */
const FLAG_TITLES: Record<string, string> = {
  bypass: '已忽略（执行时跳过这颗）',
  lock: '运行锁（参数与几何锁定）',
  'softlock': '已冻结（软锁：不跟随上游，用定在节点上的结果）',
  template: '静音（在图上，不参与计算）',
  display: '输出节点（显示旗：跑图跑到它为止）',
};

// Houdini 旗字母 → 本仓状态键（与 node-flag-family-wiring 同一套语义）；提示文案按字母取，**不按槽号** —— vop 族的槽 3 是 bypass，写死「槽 3 = 输出节点」就会骗人
const STATE_BY_LETTER: Readonly<Record<string, string>> = { b: 'bypass', l: 'lock', K: 'softlock', t: 'template', d: 'display' };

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
  /** 挂在瓦片**双击**上（普通节点 = 开独立页；蓝图壳 = 进入子图） */
  onToggle?: (e: MouseEvent) => void;
  /** 双击**名字**（蓝图壳 = 改名；给了才接 —— 普通节点名字无可点动作） */
  onNameDblclick?: ((e: MouseEvent) => void) | null;
  /** 图标键覆盖（蓝图壳传 'blueprint' 立方体；普通节点走 nodeDef.icon） */
  iconOverride?: string | null;
  /** 旗标槽点击（Houdini 式：点牌上斜切块）。slot 0..3 = bypass/lock/template/display；
   *   四槽全可点，且都落到**可保存的数据位**上（bypass/locked/muted/display）。 */
  onFlagClick?: ((slot: number, e: MouseEvent) => void) | null;
  /** 票04：合并节点下方 multi-input 白框的行数据（Houdini Sop/merge 原样）；非合并节点不传。 */
  mergeInputs?: MergeInputEntry[];
}

/**
 * 票04：Houdini Sop/merge 底部 multi-input 白框的 VNode（单口收多线、按入线顺序列出）。
 * 抽成纯函数是为了渲染级可测：不必挂 VueFlow provider（端口 Handle 需要 node.dimensions），
 * 直接验 vnode 的 data-merge-inputs 与每行顺序即可。
 */
export function renderMergeInputBox(entries: MergeInputEntry[] | undefined): VNode | null {
  if (!Array.isArray(entries) || !entries.length) return null
  return h('div', {
    class: 'alpha-node__merge-inputs',
    'data-merge-inputs': String(entries.length),
    'aria-label': '合并节点输入列表',
  }, entries.map((entry) => h('div', {
    class: 'alpha-node__merge-input-row',
    'data-order': String(entry.order),
    title: `${entry.order}. ${entry.label}`,
  }, [
    h('span', { class: 'alpha-node__merge-input-order' }, `${entry.order}.`),
    h('span', { class: 'alpha-node__merge-input-label' }, entry.label),
  ])))
}

/* 收起态瓦片（Houdini 外观蓝图）。只画「脸」：切板 + 图标 + 右缘旗标；节点名在**牌外**右缘（Houdini 原样，用户 2026-10-30「文字和 houdini 一样在外面哦」）；端口由宿主渲染在节点根上（放进瓦片会改掉 handle 的包含块，百分比定位就换了基准） */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function renderNodeTile(nodeName: string, nodeDef: { display_name?: string; icon?: string } | null | undefined, props: any, opts: TileOpts = {}): VNode {
  const o = opts || {};
  const displayTitle = o.displayTitle || nodeName;
  const onToggle = typeof o.onToggle === 'function' ? o.onToggle : () => {};
  const onNameDblclick = typeof o.onNameDblclick === 'function' ? o.onNameDblclick : null;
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
    status: nodeStatus.value.get(props.id),
  });
  // 出错那一颗要说得出「为什么」。原宿主是那面 error 旗（已退役，Houdini 无此旗）；现在错因只留在下面瓦片的 title 上 —— 悬停瓦片即见（2026-11-29）
  const errWhy = String(nodeErrorText.value.get(String(props.id)) || '').slice(0, 160);
  // 第二行（类型名）只在它与标题不同时才有信息量，相同就不重复印一遍
  const typeName = nodeDef && nodeDef.display_name && nodeDef.display_name !== displayTitle
    ? nodeDef.display_name
    : '';
  // ── 5 块切板（Houdini rect.json）──────────────────────────────────────────；左右各两块斜切旗标块 + 中间身份区 = 5 块。轮廓与圆角由卡片自己承担；（`tileRadiusPx(--an-tile-h)` 就是 rect.json 那颗圆角），这里只补**斜切分隔；与**四块旗标区的着色** —— 重复画一遍轮廓只会得到两条对不齐的边；viewBox 用 0..1 单位 + preserveAspectRatio:none ⇒ 多边形比例直接是原文比例；描边一律 `vector-effect: non-scaling-stroke`，否则非等比缩放会把分隔线拉成一片；四槽着色令牌（Houdini sop.json 的 0..3）：槽 1 一槽双旗 —— lock 压软锁（原文 bothcolor）；运行结果态（done / error）**不在牌上**：原文没有这两支旗，改由板缘环表达（CSS `--done/--error`）
  // 族按节点类型取（显示令牌与此后点击派发同读一张表）；几何仍由形状注册表给，换肤不动结构
  const family = flagFamilyForType(nodeName);
  const slotTokens = plateSlotTokensForFamily(flags, family);
  // 牌几何从形状注册表取：data.shape 覆写优先，否则按 type id 查表；display_name 只给人看，不参与形状判据。
  const plateGeo = plateGeometry(shapeForNodeType(nodeName, (props.data as { shape?: unknown } | undefined)?.shape));
  const overflow = flagSlotOverflow(family, plateGeo.polygons.length);
  if (overflow.length) console.warn(`[节点旗标] ${overflow.join('；')}；请回抄对应 NodeShapeFlags 或扩瓦片几何。`);
  // 非 rect 形状的真轮廓点：rect 走卡片自己的圆角（不重复画），其余形状用注册表那颗 Houdini outline 造**本体**
  // （2026-12-18 用户实拍「选了形状外形还是方的」根因：此前只在 SVG 画 fill:none 描边，矩形底板没裁）
  const bodyPts = plateGeo.name !== 'rect' ? polygonPoints(shapeOutline(plateGeo.name)) : '';
  const plate = h('svg', {
    class: 'alpha-node__plate',
    // Houdini 原生 uniform 坐标：x∈0..1 相对板宽，y∈0..0.3 同尺度（0=顶）。
    // 旧版 viewBox 0 0 1 1 + preserveAspectRatio:none 把 3:1 牌非等比压扁 → 曲线锯齿、尖角越界被裁。
    viewBox: '0 0 1 0.3',
    'aria-hidden': 'true',
  }, [
    ...(plateGeo.name !== 'rect'
      ? [
          // 底色本体（取代根节点 background）：形状由 Houdini 真 outline 画出
          h('polygon', { class: 'alpha-node__plate-body', points: bodyPts }),
          // 染色层（取代 ::before 的矩形铺色）：用户选的 --node-bg 按真轮廓铺
          h('polygon', { class: 'alpha-node__plate-tint', points: bodyPts }),
          // 忽略罩跟真轮廓走（2026-12-18 用户实拍「忽略那个框还是长方形」）：非 rect 时
          // 矩形 ::after 罩已退役（CSS），由这颗真 outline polygon 蒙灰；rect 仍走 CSS 圆角罩
          ...(bypassed ? [h('polygon', { class: 'alpha-node__plate-bypass', points: bodyPts })] : []),
        ]
      : []),
    // 分割线（Houdini 原版算法，2026-12-18 定案）：旗标多边形不落在外轮廓上的边界边，
    // 由 plateGeometry.cuts 现算（端点去重）。circle 的径向边界是折线 → 多条小段连成；
    // tilted 4 条 / shop 3 条 / null 4 条 —— 与官方截图逐形状吻合。
    // 旧「无显式 edge 旗标整条闭合描边补位」随邻接启发式一并退役。
    ...plateGeo.cuts.map(([a, b], i) => h('line', {
      class: 'alpha-node__plate-cut', 'data-cut': String(i),
      x1: String(a[0]), y1: String(a[1]), x2: String(b[0]), y2: String(b[1]),
    })),
    // 轮廓描边：rect 不画（卡片自带圆角边框）；非 rect 画真轮廓边
    ...(plateGeo.name !== 'rect'
      ? [h('polygon', {
          class: 'alpha-node__plate-outline',
          'data-shape': plateGeo.name,
          points: bodyPts,
        })]
      : []),
    // 形状环（选中/旗标环）：非 rect 时矩形 outline 已撤销，环改画在真轮廓上（颜色继承 --an-node-flag-ring）
    ...(plateGeo.name !== 'rect'
      ? [h('polygon', { class: 'alpha-node__plate-ring', points: bodyPts })]
      : []),
  ]);
  // ── 旗标层：**独立一层**，压在忽略/静音那层灰罩之上 ──────────────────────；2026-11-29 实测：旗标和切板同住一个 SVG 时，`.alpha-node--bypassed::before` 那层灰罩；（z-index 1，挂在根元素上）会把「被忽略那颗的黄旗」一起蒙掉 —— 而 Houdini 里正相反：牌面退到背景里，黄旗是全牌最亮的东西（GraphBypassFlag 实色 + GraphBypassColorBlend 只混牌面）；瓦片自己 `overflow: visible` 且 tile 是 z-index:0 的层叠上下文 ⇒ 在 tile 里抬 z-index 无效；只能把旗标搬到根元素下的第二层（z-index 2）。几何两处同源（同一份 plateGeo），不会错位
  const flagLayer = h('svg', {
    class: 'alpha-node__plate-flags',
    // 与切板层同一套原生坐标（x∈0..1、y∈0..0.3），否则旗标块与切板错位
    viewBox: '0 0 1 0.3',
    'aria-hidden': 'true',
  }, plateGeo.polygons.map((poly, slot) => {
    // Houdini 式旗标槽点击：**四槽全可点**（0 bypass / 1 lock / 2 template / 3 display）；槽 3 = display（输出节点）——2026-11-29 起落成**可保存的 data.display**（同页只留一颗）；点完槽 3 常亮蓝色，用户要的是「按下去看得到结果」；先前那版落成 onRun，跑完什么都不留；用户读作「最右边那个按钮按不下去」；pointer-events 由 CSS 放行（.alpha-node__plate-flag--clickable），事件 stopPropagation；免得触发画布拖动/框选
    const clickable = slot <= 3 && typeof onFlagClick === 'function';
    const token = slotTokens[slot];
    return h('polygon', {
      class: 'alpha-node__plate-flag' + (clickable ? ' alpha-node__plate-flag--clickable' : ''),
      'data-slot': String(slot),
      'data-on': token || undefined,
      points: polygonPoints(poly),
      ...(clickable ? {
        onMousedown: (e: MouseEvent) => e.stopPropagation(),
        onClick: (e: MouseEvent) => { e.stopPropagation(); onFlagClick!(slot, e); },
      } : {}),
    },
    // 悬停说明住在 SVG 里（原先挂在那枚已退役的右缘小方块上）：牌上没有文字层，而；「这块是哪个旗、现在开没开」得说得出话。**四槽一律给**（2026-11-29 用户实拍反馈；「按了粉块成了忽略」—— 素板块没有任何提示时，人只能靠颜色猜，猜错就以为按钮错乱）；文案顺序与 sop.json 槽位一致；slot 1 亮了软锁时改说「冻结」
    [h('title', slotTitle(slot, token, clickable, family))]);
  }));
  // 徽章与描边同源：一处推导，节点只显示一种状态（票 03）
  const badge = badgeForRuntime(nodeRuntime.value.get(String(props.id)))
  return h('div', {
    class: 'alpha-node__tile',
    'data-shape': plateGeo.name,
    'data-runtime-danger': badge?.danger ? '1' : undefined,
    title: (typeName ? `${displayTitle} · ${typeName}` : displayTitle) + (errWhy ? ` · 出错：${errWhy}` : ''),
    // 2026-10-30 用户令（红叉实拍）：瓦片上的 ? 与 +/∨ 两颗圆钮**删掉** —— 内容入口；为**双击瓦片**（stopPropagation 防止冒泡到画布双击缩放）。恒瓦片后双击 = 打开；独立页（onToggle 实参由 renderCompactBar 递 openNodePageFromTile）
    onDblclick: (e: MouseEvent) => { e.stopPropagation(); onToggle(e); },
  }, [
    // 合并节点外圈（Houdini 21 选中浮窗 GraphFlyout）：只在选中时出现（原版机制），压在切板之下
    ...(nodeName === '合并' && props && props.selected ? [renderMergeOuterRing(slotTokens, onFlagClick, family)] : []),
    plate,
    flagLayer,
    // 名字在**牌外**（Houdini 原样：牌里只有图标 + 五块切板，节点名画在牌右侧）；onNameDblclick 只由蓝图壳递（双击名字 = 改名）：必须 stopPropagation；否则冒泡到瓦片的 onToggle —— 改个名把人带进子图就是事故
    // 名字在**牌外**（Houdini 原样：牌里只有图标 + 五块切板，节点名画在牌右侧）；onNameDblclick 只由蓝图壳递（双击名字 = 改名）：必须 stopPropagation；否则冒泡到瓦片的 onToggle —— 改个名把人带进子图就是事故。
    // 改名双名（2026-12-18 用户口述原版样式）：新名强对比主行 + 原类型名灰显小字（主题轴 --an-muted-foreground，不硬编码 hex）
    h('span', {
      class: 'alpha-node__tile-name',
      onDblclick: onNameDblclick
        ? (e: MouseEvent) => { e.stopPropagation(); onNameDblclick(e); }
        : undefined,
    }, typeName
      ? [displayTitle, h('span', { class: 'alpha-node__tile-name-orig' }, typeName)]
      : displayTitle),
    // 运行时徽章：八态图标与文案都来自状态真源的映射表（票 03），本文件只画不判
    badge ? [h('span', {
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
      // 芯片（圆底 + 字形 + 运行进度环）只有一枚组件，几处消费点共用 —— 见 node-chip.ts 头注；键由 nodeIconKey 一处解析：绕过它自己递 null 给工厂，就会「画布念一枚、页签念另一枚」
      nodeChip({
        type: nodeName,
        iconKey: o.iconOverride || nodeIconKey({ type: nodeName, title: displayTitle, defIcon: nodeDef && nodeDef.icon }),
        node: { id: props.id, data: props.data },
        surface: 'tile',
      }),
    ]),
    // 票04：Houdini Sop/merge「multi input 白框」—— 单口收多线，框按入线顺序列出输入。
    // 只画在牌体下方（不进 tile-face / 不进 handle 包含块），行数随入线变化；颜色走主题 token。
    ...([renderMergeInputBox(o.mergeInputs)].filter(Boolean) as VNode[]),
  ]);
}
