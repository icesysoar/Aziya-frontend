// @ts-nocheck
/* node-widget-renderers.ts — 节点端口/图标/widget 的 VNode 渲染助手；从 node-registry.ts 拆出（超行数文件治理，纯代码搬移不改行为）；只依赖叶子模块 (vue / @vue-flow/core Handle+Position / port-types / widgets)；不 import node-registry —— 保持注册表 → 渲染助手单向依赖, 杜绝 ESM 环；(本目录历史上因 rollup 环内 TDZ 两次白屏, 见 node-registry.ts L96 注) */

import { h } from 'vue';
import { Handle, Position } from '@vue-flow/core';
import { getPortShape } from './node-port-types.ts';
import { portShapeAttrs } from './node-port-shape.ts';
import { applySyntaxScheme } from './syntax-color-schemes.ts';
import { anchorHandleStyle, type PortAnchor } from './node-port-anchors.ts';

// 无障碍：端口按数据类型形状区分（色盲友好）的开关。本文件是纯叶子模块（不碰 store）；故由持有 store 的调用方（CanvasPanel）置一次：setColorBlindShapes(ui.colorBlindShapes)；缺省 false ⇒ createHandle/createWidgetHandle 不给 type-shape 类 ⇒ 端口点仍是圆（默认视图零变化）
let _colorBlindShapes = false
export function setColorBlindShapes(v: unknown) {
  _colorBlindShapes = v === true
  // 无障碍一次接通两条通道：端口形状（本文件 typeShapeClass）+ 语法配色方案（13 键表）。
  // 色盲开 → Color_Blind 方案；关 → Default。方案值写成 --an-syntax-*，参数框后续读它即可；
  // 当前无语法高亮消费点 ⇒ 纯变量落盘、零视觉变化（Houdini 三层换肤的第三层落地点）。
  applySyntaxScheme(_colorBlindShapes ? 'Color_Blind' : 'Default')
}
/** 给端口点叠数据类型形状类（gated _colorBlindShapes）；widget 口无独立类型时回落 rect。 */
function typeShapeClass(portType: unknown): string | null {
  if (!_colorBlindShapes) return null
  return 'alpha-node__handle--type-' + getPortShape(String(portType || 'STRING'))
}
import { logger } from './core-logger.ts';
// 三面板实时同步（2026-11-29 用户令）：widget 改值**必须**广播刷新信号；本文件是浮窗（alpha-node-page）/ 应用面板（DockNodePanel）/ 属性栏（RightPanel）；三处共用的唯一控件渲染器 —— 此前就地改 widgetValues 不 bump，另外两处面板；停在旧值上，要「点到别的地方」才刷新。node-data-rev 是零依赖叶子，无环风险
import { bumpNodeDataRev, nodeDataRev } from './node-data-rev.ts';
// 控件只从注册表取（分派 + 传参两张表都在 registry.ts 一处）
import { controlOf, planWidgetControl, controlProps } from './core-registry.ts';
import { isParamDisabled } from './node-param-plan.ts';

// 由 zone + 端口方向决定 Handle 在节点的哪条边
export function zonePosition(type, zone) {
  switch (zone) {
    case 'top': return Position.Top;
    case 'bottom': return Position.Bottom;
    case 'left': return Position.Left;
    case 'right': return Position.Right;
    case 'overlay':
    case 'main':
    default:
      // 保持现状: 输入在顶部, 输出在底部
      return type === 'target' ? Position.Top : Position.Bottom;
  }
}


/* portLeft — 端口在节点边缘的水平位置。**唯一口径 = 固定 px 等距**（对参考图逐像素量化后确认的 Houdini 同法），不准用百分比均分：那会让同一张图上的端口疏密随节点宽度漂移。也不准回退成「固定 18px + CSS 夹取」—— calc 无法对「±偏移」施加「绝对值不超过 K」的；夹取（min/max 只对单值单调），8 输入节点（LLM调用 w=107）实测左右各溢 9.2px，端口跑到板外；节点宽度是**内容驱动**（`minWidth` + CSS `width:auto`，渲染期未知），JS 侧拿不到像素宽度，故定位全部交给 CSS：left = calc(50% + PF * min(var(--an-port-gap), (100% - C) / (N - 1)))，PF = index - (N-1)/2 ⇒ 围绕**节点真实中心**对称；这里 `100%` 的基准 = handle 的包含块 padding box = 节点 clientWidth（不含节点自身 padding）；--an-port-gap 是**间距上限**（13.5px）：节点够宽就用满它、再宽也不放大；不够宽则等比压缩，且首末端口圆心距边缘恒为 --an-port-margin；C = 2 × max(R_O, M) 是「首末端口不越界」的约束跨度：R_O = 端口外半径（含光晕/命中区外扩 → 相邻端口不粘连），M = 最小边缘留距（不贴圆角）；index 是 0-based 端口序号，total 是端口总数；返回 CSS 定位值（calc 表达式），单端口（total<=1）回落 50% */
export function portLeft(index: number, total: number) {
  if (total <= 1) return '50%';
  // 围绕节点真实中心对称：第 index 个端口的倍数系数 (可正可负, 半整数)
  const factor = index - (total - 1) / 2;
  if (factor === 0) return '50%';
  // 约束跨度 C：端口外半径与边缘留距取大者的 2 倍（CSS 侧变量, 带 px 兜底）；兜底值必须与令牌真值逐字相同（真值 = alpha-node-layout-fix.css 的 --an-node-port-size: 7px）；这里原本写 9px，是一个「兜底与真值不等」的 R16 漂移：令牌没解析到的场合（页面模式等壳外；渲染）会按 9px 算跨度，而端口实际画 7px —— 间距与视觉差 2px，且没有任何一处会说出来
  const C = '2 * max(var(--an-node-port-size, 9.9px), var(--an-port-margin, 6px))';
  const span = `(100% - ${C}) / ${total - 1}`;
  // 唯一口径（用户 2026-10-01 第二轮口径，覆盖上一版的「宽卡片整宽均分」）：「从中间开始平均往外扩散；间距以 Houdini 那个宽度为**上限**，再宽也不放大；只有放不下才按比例压缩。」⇒ min(上限, 可用跨度) 就是这句话的直译；上一版给应用形态宽卡片另开过一档 'spread'（丢掉 min() 直接铺满整宽），实测那正是；「宽度不是这样的」的成因：铺满之后接口与接口之间空得没有边界，反而读不出「一组」
  return `calc(50% + ${factor} * min(var(--an-port-gap, 13.5px), ${span}))`;
}

/* 创建 vue-flow Handle 元素 (定位在节点上/下边缘)；@param {string} type 'target' (输入) | 'source' (输出)；@param {string} name 端口名；@param {string} portType 端口类型 (Expression/SimID/...)；@param {number} index 端口序号 (用于水平分布定位)；@param {number} total 同侧端口总数 (用于水平分布定位)；@param {Object} [shape] { allowsMultiple, count } —— 椭圆胶囊的判据输入（port-shape.ts）；省略 = 一律按圆渲染（旧调用点零行为变化）；但四条渲染路径都**不该**省略；漏一条就是那一处的接口永远不会变椭圆；（上一版这里还有一个 layout 参数给宽卡片开「整宽均分」档，2026-10-01 第二轮；按用户口径撤掉：间距只能是上限，铺满不是均分。)；@returns {Object} VNode */
export function createHandle(type, name, portType, index, total, _color, zone, shape, anchor?: PortAnchor | null, opts?: { className?: string; style?: Record<string, string>; children?: any }) {
  // Handle id 格式: "type:端口名:端口类型" (唯一 ID, 供 isValidConnection 解析类型)；例: 输入 user_prompt → "type:user_prompt:STRING"; 输出 RESPONSE → "type:RESPONSE:STRING"；统一端口名约定后, 后端执行器 portOf() 取第二段=端口名, 种子边缘按此渲染
  const handleId = 'type:' + name + ':' + portType;
  // 2026-12-21 接口统一标准（用户令）：接口色 = Houdini GraphConnector（--an-connector：暗 #b3b3b3 / 浅 #cccccc），
  // 所有节点（单输入 / 多输入 / 输出）同一套外观，不再按数据类型或节点类型着色；形参 _color 仅为兼容调用点保留、不消费。
  const portColor = 'var(--an-connector, #b3b3b3)';
  // Z3.1: zone 决定 Handle 贴在节点的哪条边; 左右边时偏移轴从 left 改为 top
  const pos = zonePosition(type, zone);
  // 端口锚点：形状表带角度锚点命中时，按锚点 x/y（uniform 牌坐标，y=牌外）定位、angle 写入 CSS 变量。
  // 锚点坐标系只服务上下边（inputs 在牌上/上外，outputs 在牌下）；左右边 zone 的把手
  // 吃 left/top 双百分比会跟轴冲突 → 弃锚点回原 portLeft() 等距（2026-12-18 全形状启用）。
  const anchorOnTB = anchor && pos !== Position.Left && pos !== Position.Right ? anchor : null;
  const offsetStyle = anchorOnTB
    ? anchorHandleStyle(anchorOnTB)
    : (pos === Position.Left || pos === Position.Right)
      ? { top: portLeft(index, total) }
      : { left: portLeft(index, total) };
  const attrs = portShapeAttrs(
    !!(shape && shape.allowsMultiple),
    Number(shape && shape.count) || 0,
    !!(shape && (shape as { missing?: boolean }).missing),
  );
  // （2026-11-22 用户裁定：一颗端口恒为一颗点，多线汇同一颗点 —— 散点装饰退役；Houdini 原版没有那个样式；反向锁在 R12，复活 = 门禁当场红。）

  // ui-57: 端口名标注改为**悬停才显示**（用户口径: 鼠标指到接口才出现, Houdini 同款）；实现 = CSS ::after 读 data-label/data-porttype（见 alpha-node-layout-fix.css 末节）；因此这里不再写原生 `title`（否则浏览器原生 tooltip 会与自绘提示框叠两层）；⚠️ 回归修复: 此处原写成 `'aria-label': title` —— 本函数作用域**没有** title 参数；(删原生 title 时误留引用)，运行时 ReferenceError: title is not defined 会让；整个画布渲染崩溃 → 全局错误边界接管。改用 portType 自身构造无障碍标签
  return h(Handle, {
    type: type,  // 'target' | 'source'
    id: handleId,
    position: pos,
    'aria-label': name + ' (' + portType + ')' + (attrs.capsuleLabel || ''),
    'data-label': name,
    'data-porttype': portType,
    class: [
      'alpha-node__handle',
      'alpha-node__handle--' + type,
      ...attrs.cls,
      ...(opts && opts.className ? [opts.className] : []),
      typeShapeClass(portType),
    ],
    style: {
      background: portColor,
      borderColor: portColor,
      ...attrs.style,
      ...offsetStyle,
      ...(opts && opts.style ? opts.style : {}),
    },
  }, opts && opts.children ? opts.children : undefined);
}

/* 创建 widget input slot Handle（widget 与 slot 共存，对齐原版 ComfyUI）；原版行为（promotionUtils-Da2kvHUk.js L11896-11910）：默认隐藏；悬停对应 widget 显示；已连接永久显示并禁用控件（值来自外部）；拖线靠近显示；vue-flow 实现：Handle id = "widget:端口名"（主 input 是 "type:端口类型"）；CSS 默认 opacity=0、；.alpha-node__widget:hover 显示；已连接加 .connected 永久显示；@param name 端口名（与 widget name 一致） @param portType 端口类型；@param isConnected 是否已连接（控制永久显示+禁用 widget） @returns VNode */
export function createWidgetHandle(name, portType, isConnected, index, total, _color, shape) {
  // 2026-09-27 把手 id 统一：widget 行与纯端口行、与「应用形态壳」(renderAppFormShell 的；createHandle) 一律 'type:名:类型'。原为 'widget:' + name —— 同一端口在编排形态(widget:)；与应用形态(type:)下 id 不同源，而一条边只能存一种形态 ⇒ 混合形态画布上必有一态接不上；（用户「连线没有接到接口上」的一种成因）。'widget:' 前缀保留给历史文档兼容：execution-engine 的输入收集跳过、converter 的旧文档转换、normalizeEdgesForNodes 的归一；都仍认它，历史边会在渲染前被修成 type: 形态
  const handleId = 'type:' + name + ':' + portType;
  // 2026-12-21 统一接口色：与 createHandle 同一条 GraphConnector 令牌（--an-connector），不再按类型着色；_color 仅兼容保留
  const portColor = 'var(--an-connector, #b3b3b3)';
  // 连接数优先取调用方给的（它已经把 edges 扫过一遍了），没给才退回布尔 ——；布尔换算成 1 条，于是「已连接」永远只能画一个圆的：widget 口要变胶囊；必须拿到真实条数，而不是在渲染层用 true/false 猜一个
  const given = Number(shape && shape.count)
  const count = Number.isFinite(given) ? given : (isConnected ? 1 : 0)
  const attrs = portShapeAttrs(!!(shape && shape.allowsMultiple), count);
  // （2026-11-22 用户裁定：widget 口同样一颗口一颗点 —— 散点装饰退役。）；widget 口是配置项的输入槽，扇入语义与数据口不同 ⇒ 允许多连与否只由 shape 说；ui-57: 与 createHandle 同口径 —— 悬停提示走 CSS ::after(data-label/data-porttype)；不写原生 title (避免双层 tooltip)。widget 端口类型名无独立类型时回落 STRING
  return h(Handle, {
    type: 'target',
    id: handleId,
    position: Position.Top,
    'aria-label': name + ' (配置项 widget)' + attrs.capsuleLabel,
    'data-label': name,
    'data-porttype': portType || 'STRING',
    class: [
      'alpha-node__handle',
      'alpha-node__handle--target',
      'alpha-node__handle--widget',
      ...attrs.cls,
      typeShapeClass(portType),
    ],
    style: {
      background: portColor,
      borderColor: portColor,
      ...attrs.style,
      left: portLeft(index, total),
    },
  });
}

/* 创建 widget 控件（元数据来自 /object_info；widget_type 与 node_defs/*.json 的 "widget" 字段一致）；选择策略：Array<string>/combo → AnSelect（修原生 select 点击冲突）；slider/int/float/number →；AnNumberStepper（2026-10-16 统一令）；bool/toggle → AnToggle；其他保持原生控件；COMFY_AUTOGROW_V3 只显示端口不渲染控件；locked=true 时控件 disabled 只读（nodes-15 V3c/V3f） */
export function createWidget(inp, widgetValues, nodeId, isWidgetConnected, nodeColor, locked = false, takeover: { portId?: string; label?: string; driven?: boolean } | null = null) {
  const widget = inp.widget;
  if (!Array.isArray(widget) || widget.length < 1) {
    return h('span', { class: 'alpha-node__widget-placeholder' }, '?');
  }

  const widgetType = widget[0];
  const meta = widget[1] || {};
  const wtype = meta.widget_type || 'auto';
  const name = inp.name;
  const val = widgetValues[name];

  // 判断 widget 是否已连接外部输入 (连接后禁用控件) 或处于运行锁态 (nodes-15 V3c/V3f 只读)；第三种「这一格不再由我说了算」= 子图里被壳端口接管（外部真在供值）；两条来源在这里**合并成一个布尔**，不是两处各判一遍 —— 接管关系由；subgraph-interface 的 widgetTakeover 算（它只认接口段），连线由调用方那条；isWidgetConnected 算（它只认真存在的边），谁也不许把自己那份判据抄进对方
  const takenOver = !!(takeover && takeover.driven);
  const connected = locked || takenOver || (nodeId && isWidgetConnected
    ? isWidgetConnected(nodeId, name)
    : false);
  // M2-c（契约 §13.2）：hint 落悬浮提示（help 优先不覆盖）；disablewhen 与连线/锁态叠加任一命中即禁用（同节点 widget 严格相等、多条件 AND）；group/bind 不进控件 props
  const hintText = typeof meta.help === 'string' && meta.help
    ? meta.help
    : (typeof meta.hint === 'string' ? meta.hint : '');
  const disabled = connected || isParamDisabled(meta.disablewhen, widgetValues);
  const group = typeof meta.group === 'string' && meta.group ? meta.group : '';

  // COMFY_AUTOGROW_V3 多输入: 不渲染 widget, 只显示端口
  if (widgetType === 'COMFY_AUTOGROW_V3') {
    return h('span', { class: 'alpha-node__autogrow-hint' }, '(多输入)');
  }

  // 分派只此一处（registry.planWidgetControl）：画布与属性栏读同一张表，控件本体也同一件；2026-10-21 用户裁定「所有节点的参数样式全部规范化」= 这里不再按 widget_type 自己 switch
  const plan = planWidgetControl(widgetType, meta);
  if (!plan) return null;
  // 数值缺省值旧口径：有声明边界取 min，否则 0（'' 视作未填）
  const value = plan.type === 'number'
    ? (val !== undefined && val !== '' ? val : (plan.min !== undefined ? plan.min : 0))
    : (plan.type === 'select' && (val === undefined || val === '')
      ? (() => {
          const first = plan.options?.[0]
          return first && typeof first === 'object' && 'value' in first ? (first as { value: unknown }).value : first
        })() ?? ''
      : val);
  const props = controlProps(plan, {
    value,
    disabled,
    // 包侧 widget meta 的 label 常是 LiteGraph 惯例默认值 'value'，不是给人看的参数名；
    // 标题内嵌档（2026-12-09）里它会被画进胶囊，顶掉真名 —— 默认值时回退参数名
    label: meta.label && String(meta.label).toLowerCase() !== 'value' ? meta.label : name,
    nodeColor,
    fallback: '#2D9089',
    placeholder: meta.placeholder,
    rows: meta.rows,
  });
  return h(plan.component || controlOf(plan.type), {
    ...props,
    ...(hintText && plan.type !== 'directory' && plan.type !== 'separator' ? { title: hintText } : {}),
    ...(group ? { 'data-group': group } : {}),
    // C01 button：纯动作参数不写值 —— 点击广播 aziya:node-widget-button（带 nodeId/key/action）并 bump 刷新号
    ...(plan.type === 'button' ? {
      onClick: (payload?: { action?: string }) => {
        bumpNodeDataRev(nodeId);
        nodeDataRev.value++;
        try {
          const g = globalThis as any;
          if (typeof g?.dispatchEvent === 'function' && typeof g?.CustomEvent === 'function') {
            g.dispatchEvent(new g.CustomEvent('aziya:node-widget-button', { detail: { nodeId, key: name, action: String(payload?.action ?? meta.action ?? '') } }));
          }
        } catch { /* 非 DOM 环境忽略 */ }
      },
    } : {}),
    // 三面板同一份数据、同一个渲染器 ⇒ 写入方广播刷新信号，读方（画布卡 / NodeContent；RightPanel）订阅同一对 rev —— 一处改，另两处同帧跟上（2026-11-29 实时同步令）
    'onUpdate:modelValue': (v) => {
      widgetValues[name] = v;
      bumpNodeDataRev(nodeId);
      nodeDataRev.value++;
    },
  });
}
