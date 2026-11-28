// ============================================================================
// node-tile-view.ts — 收起态瓦片（Houdini NodeShapes/rect.json 形制）的**共享渲染层**
// ============================================================================
// 为什么住 nodes/：两处要同一颗瓦片 —— node-registry 的 renderCompactBar（普通节点
// 收起条 / 编排折叠卡）与 BlueprintContainerNode（蓝图壳 v29 起「瓦片 + 下巴」）。
// 蓝图壳不能反回来 import node-registry：后者静态 import 蓝图壳（getContainerComponent），
// 反向就是添一组循环依赖（C-07 冻结账 = 1 组，只许减不许增）⇒ 抽成这份叶子模块，
// 「瓦片长什么样」只有这一份实现（两处各抄一份 = 第二真相源）。
// 只依赖叶子模块（lib/node-tile / node-bypass / execution-status / node-widget-renderers），
// 不 import 任何会回到 node-registry 的东西 —— 依赖图上它是被两处共享的汇点，不是环。
//
// 形状与旗标语义来自 Houdini 原文（lib/node-tile.ts 是判据，本文件只拼装）；
// 颜色在 CSS（alpha-node-layout-fix.css 的 .alpha-node__plate-* / __flag-*）。
// ============================================================================

import { h, type VNode } from 'vue';
import { nodeFlagsFor, polygonPoints, FLAG_SLOT_OF } from './node-tile.ts';
import { isNodeBypassed, isNodeMuted } from './node-bypass.ts';
// 形状注册表（Houdini NodeShapes/*.json 生成的 36 形状 + type->shape 查表）。
// 本笔先接 rect（与 lib/node-tile.ts 旧常量逐位一致，零视觉变化）；其余形状逐颗接 + 截图验收。
import { shapeForNodeType, plateGeometry, shapeOutline } from './node-shape-registry.ts';
import { nodeStatus, nodeErrorText } from './core-execution-status.ts';
import { nodeChip } from './node-chip.ts';
import { nodeIconKey } from './node-icon-key.ts';

/**
 * 读节点运行锁（真源 node.data.locked，缺省 false）。
 * 原 node-registry 里的 isNodeLockedInline 搬到这里：两处消费（renderCompactBar / 本文件）
 * 共读一份，不再各写一行。（node-form.ts 里没有同名的 —— 那句「与 node-form.isNodeLocked
 * 等价」的旧注说的是已经不存在的函数，别再引用。）
 */
export function isNodeLocked(nodeData: unknown): boolean {
  return !!(nodeData && (nodeData as { locked?: unknown }).locked);
}

/** 旗标提示文案（语义同 Houdini 的 bypass / lock / template / display 四槽 + 本仓运行态两支） */
const FLAG_TITLES: Record<string, string> = {
  bypass: '已忽略（执行时跳过这颗）',
  lock: '运行锁（参数与几何锁定）',
  template: '静音（在图上，不参与计算）',
  display: '正在运行',
  done: '已完成',
  error: '出错',
  frozen: '已冻结（不跟随上游，用定在节点上的结果）',
};

export interface TileOpts {
  displayTitle?: string;
  /** 挂在瓦片**双击**上（普通节点 = 开独立页；蓝图壳 = 进入子图） */
  onToggle?: (e: MouseEvent) => void;
  /** 双击**名字**（蓝图壳 = 改名；给了才接 —— 普通节点名字无可点动作） */
  onNameDblclick?: ((e: MouseEvent) => void) | null;
  /** 图标键覆盖（蓝图壳传 'blueprint' 立方体；普通节点走 nodeDef.icon） */
  iconOverride?: string | null;
  /** 旗标槽点击（Houdini 式：点牌上斜切块翻状态）。slot 0..3 = bypass/lock/template/display；
   *   display 是运行态不给用户翻（调用方按 slot 拒）。 */
  onFlagClick?: ((slot: number, e: MouseEvent) => void) | null;
}

/**
 * 收起态瓦片（Houdini 外观蓝图）。只画「脸」：切板 + 图标 + 右缘旗标；
 * 节点名在**牌外**右缘（Houdini 原样，用户 2026-10-30「文字和 houdini 一样在外面哦」）。
 * 端口由宿主渲染在节点根上（放进瓦片会改掉 handle 的包含块，百分比定位就换了基准）。
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function renderNodeTile(nodeName: string, nodeDef: { display_name?: string; icon?: string } | null | undefined, props: any, opts: TileOpts = {}): VNode {
  const o = opts || {};
  const displayTitle = o.displayTitle || nodeName;
  const onToggle = typeof o.onToggle === 'function' ? o.onToggle : () => {};
  const onNameDblclick = typeof o.onNameDblclick === 'function' ? o.onNameDblclick : null;
  const onFlagClick = typeof o.onFlagClick === 'function' ? o.onFlagClick : null;
  const flags = nodeFlagsFor({
    bypassed: isNodeBypassed(props) || isNodeMuted(props),
    muted: isNodeMuted(props),
    locked: isNodeLocked(props.data),
    // Houdini 式冻结（2026-11-18）：结果已定在节点上 ⇒ 右缘挂 frozen 旗（无牌上槽，走 edgeFlags）
    frozen: !!(props.data && (props.data as Record<string, unknown>).frozen),
    status: nodeStatus.value.get(props.id),
  });
  // 出错那一颗要说得出「为什么」。恒瓦片换代把老卡片那枚悬浮错因连同标题一起摘掉了
  // （2026-10-29 那条修复从此没有宿主 —— 屏上只剩一个红点），错因现在挂在这面 error 旗上。
  const errWhy = String(nodeErrorText.value.get(String(props.id)) || '').slice(0, 160);
  // 第二行（类型名）只在它与标题不同时才有信息量，相同就不重复印一遍
  const typeName = nodeDef && nodeDef.display_name && nodeDef.display_name !== displayTitle
    ? nodeDef.display_name
    : '';
  // ── 5 块切板（Houdini rect.json）──────────────────────────────────────────
  // 左右各两块斜切旗标块 + 中间身份区 = 5 块。轮廓与圆角由卡片自己承担
  // （`tileRadiusPx(--an-tile-h)` 就是 rect.json 那颗圆角），这里只补**斜切分隔**
  // 与**四块旗标区的着色** —— 重复画一遍轮廓只会得到两条对不齐的边。
  // viewBox 用 0..1 单位 + preserveAspectRatio:none ⇒ 多边形比例直接是原文比例；
  // 描边一律 `vector-effect: non-scaling-stroke`，否则非等比缩放会把分隔线拉成一片。
  const slotFlag = [0, 1, 2, 3].map((slot) => flags.find((f) => FLAG_SLOT_OF[f] === slot) || null);
  // 牌几何从形状注册表取（本笔 shapeForNodeType 缺省 rect）。四块旗标 poly + 四条斜切线 edge
  // 都是该形状自己的（rect 与旧 NODE_FLAG_POLYGONS/EDGES 逐位一致；换形状时这里自动跟上）。
  // 每节点形状覆写（data.shape='tilted' 等）优先，否则按类型查表（缺省 rect）。
  const plateGeo = plateGeometry(shapeForNodeType(typeName, (props.data as { shape?: unknown } | undefined)?.shape));
  // Houdini 对齐（2026-11-18 用户反馈「最右边奇怪小长方形」）：4 个主状态（bypass/lock/
  // template/display）只点亮**牌上的斜切块**，不再在右缘另挂小长方块（那块与牌上斜切重复、
  // 显得奇怪）。右缘 __tile-flags 只留给**没有牌上槽**的运行结果态 done/error。
  const plateSet = new Set(slotFlag.filter(Boolean).map((f) => f!))
  const edgeFlags = flags.filter((id) => !plateSet.has(id))
  const plate = h('svg', {
    class: 'alpha-node__plate',
    viewBox: '0 0 1 1',
    preserveAspectRatio: 'none',
    'aria-hidden': 'true',
  }, [
    // 真轮廓：rect 走卡片自己的圆角（不重复描），非 rect 形状（data.shape='tilted' 等）在这里
    // 画注册表里那颗真轮廓 —— 否则换了形状牌身仍是圆角矩形、旗标块飘在方框上对不上。
    // 描边用中性色（与斜切线同族），不填色（填色会盖住卡片染色层 --node-bg）。
    ...(plateGeo.name !== 'rect'
      ? [h('polygon', {
          class: 'alpha-node__plate-outline',
          'data-shape': plateGeo.name,
          points: polygonPoints(shapeOutline(plateGeo.name)),
        })]
      : []),
    ...plateGeo.polygons.map((poly, slot) => {
      // Houdini 式旗标槽点击：bypass(0)/lock(1)/template(2) 可点，display(3) 是运行态不给翻。
      // pointer-events 由 CSS 放行（.alpha-node__plate-flag--clickable），事件 stopPropagation
      // 免得触发画布拖动/框选。
      const clickable = slot <= 2 && typeof onFlagClick === 'function';
      return h('polygon', {
        class: 'alpha-node__plate-flag' + (clickable ? ' alpha-node__plate-flag--clickable' : ''),
        'data-slot': String(slot),
        'data-on': slotFlag[slot] || undefined,
        points: polygonPoints(poly),
        ...(clickable ? {
          onMousedown: (e: MouseEvent) => e.stopPropagation(),
          onClick: (e: MouseEvent) => { e.stopPropagation(); onFlagClick!(slot, e); },
        } : {}),
      });
    }),
    // 四条斜切分隔线（= rect.json 每块自带的 `edge`）：5 块 ⇒ 4 条线，
    // 少画中间那对就只剩 3 段，牌看起来不像 Houdini 的切板。
    ...plateGeo.edges.map(([a, b], i) => h('line', {
      class: 'alpha-node__plate-cut', 'data-cut': String(i),
      x1: String(a[0]), y1: String(a[1]), x2: String(b[0]), y2: String(b[1]),
    })),
  ]);
  return h('div', {
    class: 'alpha-node__tile',
    'data-shape': plateGeo.name,
    title: (typeName ? `${displayTitle} · ${typeName}` : displayTitle) + (errWhy ? ` · 出错：${errWhy}` : ''),
    // 2026-10-30 用户令（红叉实拍）：瓦片上的 ? 与 +/∨ 两颗圆钮**删掉** —— 内容入口
    // 为**双击瓦片**（stopPropagation 防止冒泡到画布双击缩放）。恒瓦片后双击 = 打开
    // 独立页（onToggle 实参由 renderCompactBar 递 openNodePageFromTile）。
    onDblclick: (e: MouseEvent) => { e.stopPropagation(); onToggle(e); },
  }, [
    plate,
    // 名字在**牌外**（Houdini 原样：牌里只有图标 + 五块切板，节点名画在牌右侧）。
    // onNameDblclick 只由蓝图壳递（双击名字 = 改名）：必须 stopPropagation，
    // 否则冒泡到瓦片的 onToggle —— 改个名把人带进子图就是事故。
    h('span', {
      class: 'alpha-node__tile-name',
      onDblclick: onNameDblclick
        ? (e: MouseEvent) => { e.stopPropagation(); onNameDblclick(e); }
        : undefined,
    }, displayTitle),
    h('div', { class: 'alpha-node__tile-face' }, [
      // 芯片（圆底 + 字形 + 运行进度环）只有一枚组件，几处消费点共用 —— 见 node-chip.ts 头注。
      // 键由 nodeIconKey 一处解析：绕过它自己递 null 给工厂，就会「画布念一枚、页签念另一枚」。
      nodeChip({
        type: nodeName,
        iconKey: o.iconOverride || nodeIconKey({ type: nodeName, title: displayTitle, defIcon: nodeDef && nodeDef.icon }),
        node: { id: props.id, data: props.data },
        surface: 'tile',
      }),
    ]),
    edgeFlags.length
      ? h('div', { class: 'alpha-node__tile-flags' }, edgeFlags.map((id) =>
          h('i', {
            class: 'alpha-node__flag alpha-node__flag--' + id,
            title: id === 'error' && errWhy ? `出错：${errWhy}` : FLAG_TITLES[id],
          })
        ))
      : null,
  ]);
}
