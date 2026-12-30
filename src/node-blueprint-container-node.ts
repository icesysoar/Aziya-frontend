/* blueprint-container-node.ts — vue-flow 子图蓝图容器节点（Batch Q - Q4）：在主画布上代表一个子图蓝图实例，是子图展开/折叠的入口；数据来源 (props.data)：blueprintId（蓝图 UUID，与节点 type 一致）· blueprintName（显示名）· locked（true=锁定，false=可编辑）·；inputs（[{ name, type, linkIds }]）· outputs（[{ name, type, links }]）；⚠ **v29（2026-10-30「瓦片 + 下巴」整卡重做）**：用户贴 Houdini filecache1 实拍定稿 ——；蓝图壳与普通节点**同一颗瓦片**（nodes/node-tile-view.ts 的共享件：5 块切板 + 图标 +；牌外名字 + 右缘旗标；双击瓦片 = 进入子图、双击名字 = 改名），底下多挂一条**下巴；（v29 旧物，票05 已撤；绝对定位挂在瓦片正下方、左右各收 6%）：里面放「蓝图可写的格子」（SubgraphShellRows —— 外部真连的数据格 + 参数提升格）+；引用作用域牌（蓝图·锁定 / 蓝图·写回）+ 内部节点计数 + 「进入」芯片；下巴**不占节点根的布局高度** ⇒ 节点 dimensions 仍是瓦片 —— v28 选中扇形菜单的；同心圆几何原样成立（圆心 = 选区盒中心，不会被下巴拉低）；输出把手仍落瓦片底缘；旧卡那套（标题栏 + body + 底栏 + 收起一行条 + 「−/+」收起钮 + resize 角）随本轮整块退役 ——；「剩下的就跟普通的节点一样」（用户原话）；data.collapsed 旧字段读取方为零，盘上遗留无害；⚠ **v29.1（同日二轮简化，红框实拍定稿）**：下巴不是「卡下面外挂的一片」，是**同一张卡；底部内侧的一条（Houdini filecache 红框：同卡、细线分隔、右端小图标）——v29 首版的；绝对定位外挂卡作废。元素全改**无文字图标**：可写格子（feather grid，有才显示）、；锁状态（闭锁/开锁 = 「可写 or 锁定」，唯一保留的状态信息）、进入（chevron 右）；格子清单（SubgraphShellRows）、「N 节点」计数、文字牌全部不再渲染（「多余的节点；不用写出来」）。下巴**参与节点高度**（不是绝对定位）⇒ 选区盒与 v28 扇形菜单；以整卡（瓦片 + 下巴）为中心，与 Houdini 一致；⚠ **v29.2（同日三轮，红框实拍定稿）**：下巴收成两颗**图标钮** ——；① 四格（feather grid）= **进入**：点击进子图，替代 chevron（Houdini 的格子图标；本来就在下巴右端；可写格子数降级进它的 title）；② 锁 = 点击**切换**锁定/解锁；（data.locked 一位翻转，与右键菜单同一份语义）。chevron 退役；交互沿用 v28 之前已接好的路：双击进子图（subgraphEnterDetail 一份构造）、壳上端口行与提升；参数行的名字与来源路径都读 subgraph-interface 那一份判据（portLabelOf / portNameFromSource）；—— 里面那块边界与外面这颗壳必须说同一个名字。：① 壳上那一屏**只列外部真连上的格；（判据在 buildShellRows 一处）；② 连上那一格渲染的控件与内部**同一份规格**并且 disabled；③（v29 改判）「进入」不再随收起态搬家 —— 它常驻下巴脚线；⚠ **票05（2026-12-26）**：整条下巴退役（DOM 与 CSS 零残留），节点根高度回到瓦片本身（--an-tile-h 33px，不再被下巴撑高）；锁/状态改由**名字下一行的小圆点徽标**（.alpha-node__bp-badge）表达 —— 实心=锁定只读 / 空心=可写 / 空心+蓝点=有未保存改动，点击切换锁定与右键 Allow Editing of Contents / 回锁走同一份语义（blueprint-lock-state.ts · toggleBlueprintLock）；进入仍 = 双击瓦片；选中黄框、旗标槽与普通节点外观不变 */
import { computed, defineComponent, h, onMounted, reactive, ref, watch } from 'vue';
import { Handle, Position, useVueFlow } from '@vue-flow/core';
import { getPortColor, portHandleId, handlePortNameOf, handlePortTypeOf } from './node-port-types.ts';
import { portShapeAttrs } from './node-port-shape.ts';
import { getPortShape } from './node-port-types.ts';
import { useUiStore } from './ui-store.ts';
import { portLeft } from './node-widget-renderers.ts';
import { drivenInputIds, drivenOutputIds, buildShellRows, portFaceType, portSourceOf, portDisplayName } from './node-subgraph-interface.ts';
import { readPromotedParams } from './node-promote.ts';
import type { EdgeLike } from './node-subgraph-interface.ts';
import { subgraphEnterDetail } from './node-subgraph-container.ts';
// 忽略态的判据共用引擎那一份（node-registry 三形态挂的就是这两个函数）；于是真实形状是「按下去它真的不跑了，而屏上一点变化没有」⇒ 用户读成「蓝图忽略不了」
import { isNodeBypassed, isNodeMuted } from './node-bypass.ts';
import type { ShellPort } from './node-subgraph-container.ts';
// v29：瓦片与普通节点**同一颗**（renderCompactBar 共读的共享件）——蓝图壳自己不再长第二份皮肤。
import { renderNodeTile } from './node-tile-view.ts';
import { h6ShellAppearanceOf } from './h6-preset-appearance.ts';
// H9：真壳 HDA 实例容器外观档接线（无外观档老实例零属性增加、零注入）
import { hdaShellAppearanceAttrsOf, hdaShellAppearanceBindingOf, mountHdaShellAppearance } from './ui-hda-appearance-shell.ts';
import { nodeDisplayNames } from './node-content.ts';
import { useNodeResize } from './composable-use-node-resize.ts';
import { nodeStatus } from './core-execution-status.ts';
// HDA 1:1 三态徽标（锁 / 开锁 / 开锁+未保存点）的唯一判据；点击圆点走 toggleBlueprintLock（与右键切锁同一语义）
import { blueprintBadgeOf, toggleBlueprintLock } from './blueprint-lock-state.ts';
// 牌面四槽旗标点击派发（与普通节点同一入口；显示旗点亮时就是板右端蓝条）
import { dispatchNodeFlagToggle } from './node-flag-family-wiring.ts';
import { logger } from './core-logger.ts';

// 蓝图容器节点类型色 (对齐设计规范 --an-type-blueprint)
const BLUEPRINT_COLOR = 'var(--an-type-blueprint)';

// 只在第一次「拿不到 VueFlow 上下文」时出声一次（每次挂载都喊就是噪音，不出声就是静默吞）
let warnedNoVueFlow = false;

// 端口水平分布定位 —— **共用**编排壳那一份（本文件此前有一份 10%–90% 的旧算式；是 ui-57 重写 portLeft 时漏跟的第二实现：同一节点上两侧端口间距与别的节点不一样；而没有任何一处会说「这个容器的接口为什么排得不一样」）；形状判据同样共用（port-shape.ts），容器不再自己决定圆还是胶囊

export default defineComponent({
  name: 'NodeBlueprintContainer',
  props: ['id', 'data', 'selected'],
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  setup(props: any) {
    const nodeRef = ref(null);
    const { sizeStyle } = useNodeResize(props, nodeRef);

    const hdaNode = computed(() => ({ id: props.id, type: (props.data as Record<string, unknown> | undefined)?.nodeType ?? '', data: props.data }));
    const hdaAppearanceBinding = computed(() => hdaShellAppearanceBindingOf(hdaNode.value));
    const hdaAppearanceAttrs = computed(() => hdaShellAppearanceAttrsOf(hdaNode.value));
    function injectHdaContainerAppearance() {
      const host = nodeRef.value as Element | null;
      if (!hdaAppearanceBinding.value || !host) return;
      void mountHdaShellAppearance({ node: hdaNode.value, host, document: host.ownerDocument });
    }
    onMounted(injectHdaContainerAppearance);
    watch(hdaAppearanceBinding, () => injectHdaContainerAppearance());

    // 容器也要知道「这个接口接了几条线」—— 与编排壳同一力学：在渲染函数里读；`flow.edges.value` 即注册依赖，接上/断开都会让这个节点重渲染；不在 vue-flow 上下文（单测直挂、页面模式）时退成「一条都没有」= 圆点，不抛；形状必须写出来：`(): [] => ...` 不写返回类型，TS 会把空数组字面量推成 never[]；于是下面每一条 e.source/e.targetHandle 都报「属性不存在」（本仓那句老话：不显式写形状，类型就替你猜）
    type EdgeLike = { source?: string; target?: string; sourceHandle?: string | null; targetHandle?: string | null };
    let getEdges: () => EdgeLike[] = () => [];
    // 无障碍：端口按数据类型形状区分（色盲友好）。缺省关 ⇒ 不给 type-shape 类 ⇒ 端口点仍是圆。
    // 必须在 try 外：createHandle（块外）也读它，放在 try 内会让块外作用域看不到 ui。
    const ui = useUiStore();
    try {
      const flow = useVueFlow();
      getEdges = () => flow.edges.value as EdgeLike[];
    } catch {
      // 不在 VueFlow 作用域内（单测直挂、页面模式）：形状退回默认「一条都没有」= 圆点，连线功能不受影响；必须出一行声而不是拿注释填空 —— 静默 catch 是本仓 ⑧ 那条只许减的账，涨一笔就连坐别人下一次提交
      if (!warnedNoVueFlow) {
        warnedNoVueFlow = true;
        logger.info('BlueprintContainer', '不在 VueFlow 上下文内，接口形状按「无连线」渲染（圆点）');
      }
    }

    /** 一个把手上的连线条数：整串 id 相等 **或** 端口名解析相等（两种 id 方案都认） */
    function countHandleEdges(handleId: unknown, portName: string, dir: 'target' | 'source'): number {
      const byId = String(handleId ?? '');
      let n = 0;
      for (const e of getEdges() || []) {
        const h = dir === 'source' ? e?.sourceHandle : e?.targetHandle;
        const node = dir === 'source' ? e?.source : e?.target;
        if (node !== props.id) continue;
        if (String(h ?? '') === byId) { n++; continue; }
        if (portName && handlePortNameOf(h) === portName) n++;
      }
      return n;
    }

    // 初始化 data
    if (!props.data) props.data = {};
    if (props.data.locked === undefined) props.data.locked = false;
    if (!props.data.inputs) props.data.inputs = [];
    if (!props.data.outputs) props.data.outputs = [];
    if (!props.data.widgetValues) props.data.widgetValues = reactive({});

    // 双击进入子图 (PB3: 通过 window CustomEvent 通知 CanvasPanel 加载, 避免响应式 watch 链自递归)；双模式: 蓝图型传 blueprintId(uuid), 实例型传 subgraph 副本 (data.subgraph 深拷贝, 与契约层 loadContainerView 一致)；入口：双击**瓦片**（与普通节点双击开独立页同一手势位；原下巴的「进入」芯片随票05 退役）
    function onDoubleClick(e: MouseEvent) {
      e.stopPropagation();
      const bpName = props.data.blueprintName || props.data.label || '子图';
      // 蓝图引用也带内容了 —— 载图那一步由 blueprint-ref 把定义水合成一份**只在屏上**的；data.subgraph（落盘前剥回 blueprintId），所以这里不再需要第二条「去后端取定义」的路：一条下钻路、一份内容形状，实例与引用只在"退出时写回哪里"这一步分开；nodeId 必须带着：写回定义时要认得出是哪一颗引用发起的（同名蓝图可能有几页在用）
      if (props.data.subgraph && typeof props.data.subgraph === 'object') {
        // 参数由契约层那一份给（subgraphEnterDetail）：右键那条路共读同一个构造；两处各拼一份 detail 迟早一份带 blueprintId 一份不带 —— 而带不带决定改动写回哪里
        const detail = subgraphEnterDetail({ id: props.id, data: props.data });
        if (!detail) return;
        window.dispatchEvent(new CustomEvent('alpha-enter-subgraph', { detail }));
        logger.info('BlueprintContainer', props.data.blueprintId ? '双击进入蓝图引用:' : '双击进入实例子图:', bpName, 'node=', props.id);
        return;
      }
      // 没有内容也没有引用 ⇒ 没东西可进；这一句必须出声而不是安静地什么都不做；（用户按了双击而界面一个字不说，读起来就是「这个功能没做」—— 本卡今天第四次撞同一族）
      if (props.data.blueprintId) {
        logger.info('BlueprintContainer', '这份蓝图的内容还没水合上来:', String(props.data.blueprintId));
        return;
      }
      logger.info('BlueprintContainer', '这颗节点既没有子图内容也没有 blueprintId，双击没有可去的地方');
    }

    // 创建端口 Handle。位置有两种（甲之后）：· 边那一列 —— 落在节点上/下边缘、按 `portLeft(index,total)` 水平分布（没接线的数据插座）；· 行内 —— 同一颗 <Handle>，只是画在自己那一行里（CSS 把它钉在该行的上/下边缘）；两种**共用这一个创建函数**：id、颜色、扇出形状、悬浮说明的措辞都不许有第二份算法；那正是「界面上看到的点与它所属的那一格各说一套」的来源（用户实拍那两句）；设计稿 type-encoding.html: 端口颜色 = 节点类型色 (蓝图=#2d9089), 非数据类型色；id 参数: 实例容器传端口 id (供参数提升连线精确匹配); 蓝图容器传三段格式 (nodes-27:；旧两段 'type:TYPE' 与全仓 "type:名:TYPE" 约定不一致, vue-flow 找不到把手时；连线端点回退节点中心 —— 用户反馈「连线乱接穿节点中心」的容器侧根因)；collapseCenter: 折叠态视觉合并 (left 50%), 但仍逐端口渲染保留各自 id —— 边数据不失配；（v29：收起态已随「跟普通节点一样」退役，collapseCenter 不再有 true 的调用点；参数留着 —— createHandle 的形状契约不动。）
    function createHandle(type: 'target' | 'source', id: any, portName: string, portType: string, index: number, total: number, color: string, promoted: boolean, collapseCenter = false) {
      const handleId = id;
      // 形状判据共读 port-shape.ts（输出可扇出 ⇒ 可多连；容器输入没有基数声明 ⇒ 单连）；计数按「整串 handle id 相等」**或**「端口名解析相等」两种都认 —— 实例容器的把手 id 是；端口 id 原值（不是三段格式），只按名字数会把它的线数成 0 条
      const count = countHandleEdges(handleId, portName, type);
      const attrs = portShapeAttrs(type === 'source', count);
      return h(Handle, {
        type: type,
        id: handleId,
        position: type === 'target' ? Position.Top : Position.Bottom,
        'aria-label': (portName || '') + ' (' + portType + ')' + attrs.capsuleLabel,
        /* ：那颗悬停胶囊是 **CSS `::after` 读 `data-label` / `data-porttype`** 拼出来的；（`alpha-node-layout-fix.css:1311`：`content: attr(data-label) ' (' attr(data-porttype) ')'`）；普通节点那一份把手（`node-widget-renderers.ts:418`）一直带着这两个属性；而容器这颗以前只写了 `aria-label` ⇒ 两个 attr 都是空 ⇒ 用户实拍那句；「鼠标经过的时候只有显示括号，而不是显示内部连接后显示的名称」—— 屏幕上就是一个空括号「 ( )」；名字走调用方传进来的那一份（= 行上显示的同一个词，判据在 `portDisplayName` 一处）；所以"行写的"与"点说的"从此是同一句话，不再一处解析一处现拼 */
        'data-label': portName || '',
        'data-porttype': portType || 'STRING',
        class: [
          'alpha-node__handle',
          'alpha-node__handle--' + type,
          promoted ? 'alpha-node__handle--promoted' : null,
          ...attrs.cls,
          // 无障碍（opt-in）：开着按数据类型给端口点形状（rect 方/circle 圆/diamond 菱）；给颜色之外第二条通道。缺省关 ⇒ 不加这类 ⇒ 端口点仍是圆（默认视图零变化）
          ui.colorBlindShapes ? 'alpha-node__handle--type-' + getPortShape(portType) : null,
        ],
        style: {
          background: color,
          borderColor: color,
          ...attrs.style,
          // 位置只这一条 —— 顶/底边那一列按 `portLeft(index,total)` 均分；连没连上都不改（"点跟着行走"那一版把用户那句「位置不对」读反了，已被驳回，见上面那段）
          left: collapseCenter ? '50%' : portLeft(index, total),
        },
        title: promoted ? (props.data.label || '') + ' (参数提升: 连线值覆盖内部默认值)' : undefined,
      });
    }

    return () => {
      const locked = props.data.locked;
      const badge = blueprintBadgeOf(props.data);
      // 「引用」与「实例」的判据不写在这里 —— 调 blueprint-ref 那一份（引擎、后端、；右键菜单三处问的是同一件事，两处各写一遍就是两份答案）；注意 hydrated 的引用**也**带 data.subgraph（那份只在屏上），所以不能再用；「有没有 subgraph」来分这两件事，否则引用会被说成实例
      const isRef = !!props.data.blueprintId;
      // 把手 id 方案与「这一颗现在有没有内容」绑，不与「它是引用还是实例」绑：引用被水合之后同样带着内容段，它的壳端口用的是接口段里的端口 id（与外部边的重连同源）；只有那种「type 就是蓝图 UUID、端口靠类型名拼」的旧 LiteGraph 引用才走三段格式
      const hasContent = !!(props.data.subgraph && typeof props.data.subgraph === 'object');
      // 显示名与属性栏同一条链：属性栏改名写 data.title，节点必须念同一个名字（曾经各念各的）
      const shellView = h6ShellAppearanceOf(String(props.data?.nodeType || props.data?.h6Canonical || ''), props.data);
      const tileShape = shellView?.shape || (props.data?.shape ? String(props.data.shape) : null);
      const nodeKind = String(props.data?.nodeType || props.data?.h6Canonical || 'canonical::blueprint::1');
      const names = nodeDisplayNames({ id: String(props.id), type: nodeKind, data: props.data } as any);
      const name = names.title || String(props.data.title || props.data.blueprintName || shellView?.label || '子图蓝图');
      let inputs = props.data.inputs || [];
      let outputs = props.data.outputs || [];
      // 定义里的提升参数接口（名字/类型/默认值/顺序）驱动实例端口与可写格子渲染。
      const subForRows = (props.data as { subgraph?: { nodes?: Array<Record<string, any>> } } | undefined)?.subgraph;
      const promotedParams = readPromotedParams(subForRows || props.data);
      const promotedOfPort = (port: any) => {
        const pf = port?.promotedFrom;
        if (!pf) return undefined;
        return promotedParams.find((x) => x.promotedFrom.nodeId === String(pf.nodeId) && x.promotedFrom.widgetKey === String(pf.widgetKey));
      };
      // 设计稿: 端口色=节点类型色 (蓝图色, 支持用户自定义颜色覆盖)
      const nodeColor = props.data?.color || BLUEPRINT_COLOR;

      // （用户：「接口连上的那个地方，它会变成对应的属性…」）：壳上这几颗点的**颜色**跟着；这根线另一头那个端口走（`portFaceType` 与边界块共读同一份）。只改颜色与悬浮说明里的；类型字样，不改把手 id —— id 是边数据里的身份，拿现读类型去拼 id 就是「端点穿节点中心」；那一族（/都记过）
      const faceOf = (port: any) => {
        const face = promotedOfPort(port)?.type || portFaceType(portSourceOf(port), port)
        return { type: face, color: getPortColor(face) }
      }
      /* 顶边那一排 = **接口段的每一格都给一颗把手**（，无条件）；（用户第二次实拍驳回「点骑在自己那一行」）：**接口那排点全部留在整个节点的；顶边 / 底边，连没连上都不动位置。** 行只负责名字、来源与那一格的值 */
      const shellEdges = getEdges() as EdgeLike[];
      // 派生补齐：图上已连到这颗壳的把手都给圆点承接，避免线落回节点中心乱绕
      const wiredOf = (dir: 'target' | 'source') => {
        const out: Array<Record<string, unknown>> = [];
        for (const e of shellEdges) {
          const id = String(dir === 'target' ? (e.target === props.id ? e.targetHandle : '') : (e.source === props.id ? e.sourceHandle : '') || '');
          if (!id) continue;
          out.push({ id, name: handlePortNameOf(id), type: handlePortTypeOf(id) });
        }
        return out;
      };
      const hasPort = (list: unknown[], p: Record<string, unknown>) => list.some((x: any) => (x?.id || x?.name) === (p.id || p.name) || portHandleId(x?.name || x?.id, x?.type || 'STRING') === (p.id || p.name));
      inputs = [...inputs];
      outputs = [...outputs];
      for (const p of wiredOf('target')) if (!hasPort(inputs, p)) (inputs as unknown[]).push(p);
      for (const p of wiredOf('source')) if (!hasPort(outputs, p)) (outputs as unknown[]).push(p);
      const drivenIn = drivenInputIds(inputs as ShellPort[], shellEdges, props.id);
      /** 把手 id 的取法只这一处（两种容器两套 id 方案的事实在这里汇合） */
      const handleIdOf = (p: any) => (hasContent ? (p.id || p.name) : portHandleId(p.name || p.id, p.type || 'STRING'));
      /** 点要说的那个名字 = 行上显示的那个名字，**同一份判据**（`portDisplayName` 一处） */
      const nameOfPort = (p: any) => {
        const alias = typeof p?.alias === 'string' ? p.alias.trim() : '';
        if (alias) return alias;
        return promotedOfPort(p)?.name || portDisplayName(p, portSourceOf(p)) || String(p?.name || p?.id || '');
      };
      const inputHandles = (inputs || []).map((inp: any, idx: number) =>
        createHandle('target',
          handleIdOf(inp),
          nameOfPort(inp),
          faceOf(inp).type, idx, (inputs || []).length, faceOf(inp).color, !!(inp.promotedFrom), false));
      const outputHandles = (outputs || []).map((out: any, idx: number) =>
        createHandle('source',
          handleIdOf(out),
          nameOfPort(out),
          faceOf(out).type, idx, (outputs || []).length, faceOf(out).color, false, false));

      /* 端口名牌（2026-10-29 用户裁定，对齐 ComfyUI 的子图节点）：每颗把手旁**常驻**一枚名字；名字读 `nameOfPort`（与行上、与悬停胶囊同一份判据），水平位置与它的点**同一把；`portLeft` ⇒ 名字永远正对着自己的点。间距上限沿用容器根上的 --an-port-gap: 44px */
      const portLabel = (name: string, portType: string, dir: 'in' | 'out', idx: number, total: number) =>
        h('span', {
          class: ['alpha-node__port-label', 'alpha-node__port-label--' + dir],
          style: { left: portLeft(idx, total) },
          title: name + ' (' + portType + ')',
          'aria-hidden': 'true',
        }, name);
      const inputLabels = (inputs || []).map((inp: any, idx: number) =>
        portLabel(nameOfPort(inp), faceOf(inp).type, 'in', idx, (inputs || []).length));
      const outputLabels = (outputs || []).map((out: any, idx: number) =>
        portLabel(nameOfPort(out), faceOf(out).type, 'out', idx, (outputs || []).length));

      /* 壳上可写格子（票05 不再渲染清单，只用来数个数进徽标 title）；判据不在本文件里：`buildShellRows` 那一处收「外部真在这格上供值」的数据端口，加上；「没接线但真读得出控件规格」的参数提升格。行与点的关系：把手每格都给、全在边那一列；行只管名字与值 */
      const shellRows = buildShellRows(
        {
          inputs: inputs as ShellPort[],
          outputs: outputs as ShellPort[],
          nodes: Array.isArray(subForRows?.nodes) ? subForRows!.nodes! : [],
          promotedParams,
        },
        {
          drivenIn,
          drivenOut: drivenOutputIds(outputs as ShellPort[], shellEdges, props.id),
        },
      );

      // shellRows 只用来数「有几个可写格子」，当图标提示的 title。
      const writableCount = shellRows.length;

      const bpStatus = nodeStatus.value.get(props.id);
      /* 「这一颗到底是什么」—— 六种说法各一句（§1.6）。票05 起挂在小圆点徽标的 title 上；（旧底栏 HelpTip 已随 v29 整卡重做退役） */
      function hintText(): string {
        const bpName = String(props.data.blueprintName || props.data.label || '子图');
        if (isRef) {
          if (props.data.bpCycle) {
            // 蓝图套娃带来的第四档：A 里面又引用 A（或 A→B→A）。水合到这一层就停手。
            return `这份蓝图「${bpName}」在里面又引用了自己 —— 循环那一层没有展开（要改它请先断开里面那层自引用）`;
          }
          if (props.data.bpMissing) {
            const why = String(props.data.bpDefsFailed || '');
            return why
              ? `蓝图清单没读到（${why}）—— 这一颗现在没有内容，不是这张蓝图是空的`
              : `找不到这份蓝图「${bpName}」—— 可能被删了或改了名，右键 Match Current Definition 再问一次`;
          }
          if (locked) {
            return `蓝图「${bpName}」的引用 · 双击只看看内容（锁定：这里填的值只归这一页的这颗引用，存盘也在这一页，不会写回共享蓝图）· 右键 Allow Editing of Contents 或解包成本页实例`;
          }
          return badge.state === 'dirty'
            ? `蓝图「${bpName}」的引用 · 已解锁 · 有未保存改动（改在会话内存里）· Save Node Type 写入蓝图库 / Match Current Definition 丢弃并回锁`
            : `蓝图「${bpName}」的引用 · 已解锁（无未保存改动）· 双击进去编辑，改动记入会话内存定义，Save Node Type 才落库`
        }
        if (!hasContent) return '这颗容器里还没有内容 —— 既不是蓝图引用也没有子图，没有可进的地方';
        return '双击进入子图 · 里面的改动会写回这颗容器';
      }

      // ── 名字下一行的小圆点徽标（票05，取代 v29 下巴）─────────────────────
      // Houdini 原版 Badges 在节点名下方一行（node-houdini-badges.ts 同一位）：这里只有一枚小圆点 =
      // 锁/状态（实心=锁定只读 / 空心=可写 / 空心+蓝点=有未保存改动）。点击 = 切换锁定，与右键
      // Allow Editing of Contents / 回锁同一语义（dirty 时不静默丢改动）。DOM 不再是下巴条：不占节点高度。
      const badgeButton = h('button', {
        type: 'button',
        // nodrag：徽标上按下去是点按，不是拖卡（与改名输入框同一手势约定）
        class: ['alpha-node__bp-badge', 'alpha-node__bp-badge--' + badge.state, names.original ? 'alpha-node__bp-badge--below-orig' : null, 'nodrag'],
        title: badge.title + ' · ' + hintText() + (writableCount > 0 ? ' · ' + writableCount + ' 个可写格子' : ''),
        'aria-label': badge.aria,
        'data-badge-state': badge.state,
        'aria-disabled': badge.toggle ? undefined : 'true',
        onClick: (e: MouseEvent) => {
          e.stopPropagation();
          toggleBlueprintLock(props.data);
        },
        // 双击徽标 = 连点两下切锁，不能冒到根上触发「双击进入子图」
        onDblclick: (e: MouseEvent) => { e.stopPropagation(); },
      }, [
        h('span', { class: 'alpha-node__bp-badge-dot', 'aria-hidden': 'true' }),
        // 第三态：未保存点（dirty 才有）
        ...(badge.state === 'dirty' ? [h('span', { class: 'alpha-node__bp-dirty-dot', 'aria-hidden': 'true' })] : []),
      ]);

      return h('div', {
        ref: nodeRef,
        class: [
          'alpha-node',
          'alpha-node--blueprint',
          // v29：加入普通节点收起条那一条瓦片形制（同一节 CSS，同一颗圆角/描边/素板）
          'alpha-node--bp-tile',
          {
            'alpha-node--selected': props.selected,
            // 与三形态同一枚类、同一条 CSS（压暗 + 灰罩 + 那枚「忽略」牌都挂在根元素上）。
            'alpha-node--bypassed': isNodeBypassed(props),
            'alpha-node--muted': isNodeMuted(props),
            // 冻结（软锁）环：与普通瓦片同一颗令牌，见 node-alpha-node-layout-fix.css 的「旗标环」段
            'alpha-node--frozen': !!(props.data && (props.data as Record<string, unknown>).frozen),
            'alpha-node--running': bpStatus === 'running',
            'alpha-node--done': bpStatus === 'done',
            'alpha-node--error': bpStatus === 'error',
          },
        ],
        // --node-bg（双层颜色菜单第二排）：节点整体色只在用户真给过才落变量。
        style: [
          {
            '--node-color': nodeColor,
            ...(props.data?.bgColor ? { '--node-bg': String(props.data.bgColor) } : {}),
            '--an-port-gap': '44px',
          },
          { 'data-bg': props.data?.bgColor ? '1' : null },
          sizeStyle.value,
        ],
        // H9：仅带外观档标签的 HDA 实例容器带作用域属性；老实例为空对象，零属性增加。
        ...hdaAppearanceAttrs.value,
        'data-shape': tileShape,
        // 双击空白处 = 进入（瓦片自己的双击在 renderNodeTile 里 stopPropagation 后调 onToggle）。
        onDblclick: onDoubleClick,
      }, [
        // ─── 输入端口: 节点顶部边缘, 水平分布 ───
        ...inputHandles,

        // ─── 输出端口: 节点底部边缘（= 瓦片底缘；票05 起根高度就是瓦片本身，无下巴撑高）───
        ...outputHandles,

        // ─── 端口名牌: 与各点同一把算式, 常驻 ───
        ...inputLabels,
        ...outputLabels,

        // ─── 瓦片 = 普通节点同一颗（共享件）；双击 = 进入子图，双击名字 = 改名 ───
        // 图标用 Houdini subnet 的橙色文件夹（原版截图 18:53），不再是通用立方体
        renderNodeTile(name, null, props, {
          displayTitle: name,
          shapeName: tileShape,
          // 原名灰显在上一行（Houdini 双名）：仅手动改名后出现
          origName: names.original,
          onToggle: onDoubleClick,
          // 四槽旗标按钮与普通节点同一派发口（显示旗 = 蓝条、锁/忽略/模板各亮各槽）
          onFlagClick: (slot: number, e: MouseEvent) => {
            dispatchNodeFlagToggle(props.id, name, slot, !!(e && e.shiftKey));
          },
          // 双击名字也进子图（Houdini 双击节点任意处 = 进入）；改名走属性栏（与节点显示同一条链）
          iconOverride: (props.data && props.data.bpIcon) ? String(props.data.bpIcon) : 'subnet',
          chipColor: 'var(--an-subnet-folder)',
        }),

        // ─── 名字下一行的小圆点徽标（票05：锁/状态，点击切换锁定；下巴与两枚图标钮随票05退役）───
        // 进入 = 双击瓦片（Houdini 双击节点任意处 = 进入）
        badgeButton,
      ]);
    };
  },
});
