// @ts-nocheck
// houdini-edge — 边的几何 =「皮带绕轮」：每个端口挂一个半径 r 的圆（圆**过端口点**且在该点与线相切）；整条线 = 源端圆弧 →
// 两圆的**内公切线**（直线，可以是斜的）→ 目标端圆弧，两圆必须等半径（这是内公切线成立的条件）。
// r 由 wireRadius() 按源码公式从两端几何算出：clamp 到 [GraphWireMinCurveRadius 0.15, GraphWireMaxCurveRadius 0.3]（×110px），
// 并被两端法线投影与距离×0.25 收紧；不随节点高度变化。
// 四形态由同一几何自动产生、不硬编码：正对接 → 公切线恰好过两端口点 → 弧长 0 = 纯直线｜错位 → 两端弧 ~90°｜目标在端口背后 → 两端 ~180° 半圆（掉头）。
// 两圆相交（圆心距 < 2r ⇒ 无内公切线）⇒ 迭代收敛 rr = 圆心距 / 2 ——「空间不足」是两端圆弧对称缩小，不是退化成三次贝塞尔。
// Houdini 权威参数（本机 $HFS/houdini/config/NodeGraphCommon.inc:73-88）：StubLength 0.20 ≈ 15.6px｜RoundedCurveRadius 0.3 ≈ 20.5px｜Min/MaxCurveRadius 0.15/0.3｜
// ItemCornerRadius 0.1（连线圆角 : 节点圆角 = 3 : 1）｜ConnectorRadius 0.045｜官方样式名 rounded。20.5 由逐像素圆弧拟合定（RMS 0.19px 的精确 90° 圆弧）。
// ⚠ 勿回退（每一种都被实测否定过）：① 处处弯曲的贝塞尔 / 连续曲率；② 正交 Z 形 —— 出不来「直线可以是斜的」；③ 把半径改小（8px 视觉「拐得不够」）；④ 让 stub 长过圆角半径 —— 端口处重新长出笔直尾巴；⑤ 把「空间不足」写成贝塞尔退化。
// 旧几何（stub 导引段 + 折线圆角 + 共线短路）已废弃：routePoints / roundPath / isCollinear / pointAt 在本文件无调用者，只作对照 —— 改形状请动 beltPath。
import { h, useAttrs } from 'vue';
import { BaseEdge, Position, useVueFlow } from '@vue-flow/core';
import { getNodeDef } from './node-registry.ts';
import { isEdgeTypeMismatch } from './node-port-types.ts';
import { EDGE, PORT } from './node-plate-tokens.ts';
import { wireEdgeValues } from './core-wire-values.ts';
import { useUiStore } from './ui-store.ts';
import { resolveWireStyle, wireStyleVar } from './wire-style-table.ts';
import { wireNormalForHandle } from './node-wire-angle.ts';
import { dotsForEdge } from './node-wire-dots.ts';
import { railSlotNormal, railTargetForEdge } from './node-multi-input-rail.ts';

/** 端口朝向 → 单位法线向量 */
export function normalOf(position) {
    switch (position) {
        case Position.Top: return { x: 0, y: -1 };
        case Position.Bottom: return { x: 0, y: 1 };
        case Position.Left: return { x: -1, y: 0 };
        case Position.Right: return { x: 1, y: 0 };
        default: return { x: 0, y: 1 };
    }
}

/**
 * 端口**圆心**修正（Houdini：连线从接口圆点中心出发/进入，原版截图实测线从圆点中心穿过）。
 * Vue Flow 的 getHandlePosition(center=false) 按 handle.position 取的是 handle 盒的**边**：
 *   Bottom → (cx, top+height)；Top → (cx, top)；Left → (left, cy)；Right → (left+width, cy)。
 * 接口圆点直径 = PORT.size（--an-node-port-size 9.9px，所有节点统一），圆心 = 边点 − 法线 × 半径。
 * 调用方拿到的 x/y 是 Vue Flow 注入的边点，传进来即得圆心；无 handle 信息的测试入参原样返回圆心语义不变。
 */
export function handleCenter(x: number, y: number, position, size = PORT.size) {
    const n = normalOf(position);
    const half = size / 2;
    return { x: x - n.x * half, y: y - n.y * half };
}

const f = (n) => (Math.round(n * 100) / 100);
const dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
const unit = (a, b) => {
    const L = dist(a, b) || 1;
    return { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
};

// ── 矢量工具 (皮带模型用) ────────────────────────────────────────────────────
const TAU = Math.PI * 2;
const rot90 = (v) => ({ x: -v.y, y: v.x });
const cross = (a, b) => a.x * b.y - a.y * b.x;
const dotp = (a, b) => a.x * b.x + a.y * b.y;
const vadd = (a, b) => ({ x: a.x + b.x, y: a.y + b.y });
const vsub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
const vmul = (v, k) => ({ x: v.x * k, y: v.y * k });
const vnorm = (v) => { const L = Math.hypot(v.x, v.y) || 1; return { x: v.x / L, y: v.y / L }; };
const vang = (v) => Math.atan2(v.y, v.x);
const norm2pi = (a) => { let x = a % TAU; if (x < 0) x += TAU; return x; };

// routePoints — 生成折线顶点序列（**不含圆角**）。旧几何：十九次修正后本文件无调用者（几何已并入 beltPath），留着只作对照。
// 形状 =「端口法线导引段 + 中间任意角度直线 + 两端圆角」：P0 --沿 n0 走 stub--> A --直线--> B --沿 -n1 走 stub--> P3。
// 中间段**可以是斜线** —— 正交 Z 形（竖-横-竖 / 横-竖-横）永远出不来斜线，那是最早被否定掉的形状（对比参考图红线：
// 一条 ~50° 的对角线直线 与 一条水平直线，都得由同一种几何画出来，不能靠特判）。
// A / B 两处按「法线方向 ↔ 中间直线方向」的夹角插圆角：90° = 典型的直角圆角，40° = 缓角的斜线过渡。
// 三种形态由该模型自动产生：两端口等高同侧 → A、B 等高 → 中间段水平｜两端口错位 → 中间段斜｜x 对齐 → A、B 共线 → 退化为一条直线。
// 约束：stub 取 min(stub, 总距离/3)（两端导引段会交叉，短边时自动缩短）；A ≈ B（中间段退化）时直接返回两点线、不插圆角。
// @param p0/p3 两端端口点   @param n0/n1 两端外法线（单位）   @param stub 端口沿法线的直导引段长度 (px)
function routePoints(p0, p3, n0, n1, stub) {
    const L = dist(p0, p3);
    if (L < 1) return [p0, p3];
    // stub 不超过总距离的 1/3, 避免两端导引段交叉 (短边时自动缩短)
    const s = Math.min(stub, L / 3);
    const a = { x: p0.x + n0.x * s, y: p0.y + n0.y * s };
    const b = { x: p3.x + n1.x * s, y: p3.y + n1.y * s };
    // 中间段退化为一点 (A≈B) → 直接两点线, 不插圆角
    if (dist(a, b) < 0.5) return [p0, p3];
    return [p0, a, b, p3];
}

// roundPath — 折线 → 带精确圆弧圆角的 SVG path（旧几何，本文件无调用者，留着只作对照）。
// 每个中间顶点 V 沿前后方向各退 r 得切点 T1/T2，用 SVG `A` 指令画**精确圆弧**（不用二次贝塞尔 —— 它拟合等半径圆弧有 4px 量级残差）。
// ⚠ **r 恒等于 R、不缩水** —— 这是「所有连线圆角统一」的前提；空间不够时不该进到这里，而该走「平滑曲线退化」那一支
//   （旧文档要求调用方先用 `canFitRoundCorners()` 判空间，而那函数在本仓并不存在 —— 十九次修正后随旧几何一起没了调用者，别照着它找）。
// ⚠ 切点 clamp：端口侧导引段 stub(16px) < R(20.5px) 时，入/出向切点越过端口 → 直接 clamp 到端口 ⇒ 圆弧**从端口起弯**、
//   不再有笔直导引段（Houdini 的 StubLength 0.20 < RoundedCurveRadius 0.3 就是这个几何），半径仍是统一的 R。
// 绕行方向 = d1→d2 叉积的符号（即 SVG 的 sweep-flag）；零长度段与「尾段已 clamp 到端口」时不补冗余的 `L`（视觉无影响，纯字符串干净）。
function roundPath(pts, R) {
    if (pts.length <= 2) {
        return `M${f(pts[0].x)},${f(pts[0].y)}L${f(pts[pts.length - 1].x)},${f(pts[pts.length - 1].y)}`;
    }
    let d = `M${f(pts[0].x)},${f(pts[0].y)}`;
    let prev = pts[0];
    for (let i = 1; i < pts.length - 1; i++) {
        const A = pts[i - 1], V = pts[i], C = pts[i + 1];
        const segIn = dist(A, V);
        const segOut = dist(V, C);
        const d1 = unit(A, V), d2 = unit(V, C);
        // 切点距拐角 r; 入/出向段不足 r 时 clamp 到段端点(端口) —— 圆弧从端口起弯。
        // (中间段由 canFitRoundCorners 保证 ≥ 2r, 故切点不会在中间段上重叠)
        const T1 = segIn >= R ? { x: V.x - d1.x * R, y: V.y - d1.y * R } : { ...A };
        const T2 = segOut >= R ? { x: V.x + d2.x * R, y: V.y + d2.y * R } : { ...C };
        // 圆弧绕行方向: d1→d2 的叉积符号 → SVG `A` 的 sweep-flag
        const cross = d1.x * d2.y - d1.y * d2.x;
        const sweep = cross > 0 ? 1 : 0;
        // 跳过零长度段 (端口侧 clamp 后 T1 与起点重合时, `M p0 L p0` 里的 L 无意义)
        if (dist(prev, T1) > 0.01) d += `L${f(T1.x)},${f(T1.y)}`;
        if (R > 0.01 && (Math.abs(T1.x - T2.x) > 0.01 || Math.abs(T1.y - T2.y) > 0.01)) {
            d += `A${f(R)},${f(R)} 0 0 ${sweep} ${f(T2.x)},${f(T2.y)}`;
            prev = T2;
        } else {
            prev = T1;
        }
    }
    const last = pts[pts.length - 1];
    // 尾段被 clamp 到端口时上一次已画到 last, 避免冗余的 `L last` (视觉无影响, 纯字符串干净)
    if (dist(prev, last) > 0.01) d += `L${f(last.x)},${f(last.y)}`;
    return d;
}

/** 折线上按累计长度的参数 t (0..1) 取点 —— 用于 label 定位 */
function pointAt(pts, t) {
    const segs = [];
    let total = 0;
    for (let i = 1; i < pts.length; i++) { const L = dist(pts[i - 1], pts[i]); segs.push(L); total += L; }
    if (total === 0) return { ...pts[0] };
    let target = total * t;
    for (let i = 0; i < segs.length; i++) {
        if (target <= segs[i] || i === segs.length - 1) {
            const k = segs[i] === 0 ? 0 : target / segs[i];
            return {
                x: pts[i].x + (pts[i + 1].x - pts[i].x) * k,
                y: pts[i].y + (pts[i + 1].y - pts[i].y) * k,
            };
        }
        target -= segs[i];
    }
    return { ...pts[pts.length - 1] };
}

// 全局直线容差：端口法线导引段 与 中间直线段 的段间夹角容差。夹角 ≤ 此值 → 视为「近乎对齐」→ 直接画 p0→p3 斜直线（歪一点点不画弧度）；
// 夹角 > 此值 → 保留 stub + 圆角 + 中间直线（歪到一定程度才需要圆角过渡）。
// 参照：0.999 ≈ 2.6° 过严、20° 嫌少 → 定 60°（cos60° = 0.5）。旧几何常量，isCollinear 已无调用者。
// ⚠ 只认**同向**（cos ≥ tolCos）：反向折返（cos ≈ -1，目标在端口法线的反侧）不算共线，要交给圆弧用 **180° 半圆**绕行。


// isCollinear — 折线是否**近似同向共线**：所有相邻段方向两两夹角 ≤ 容差（只限同向，**不含反向**）。旧几何，本文件无调用者。
// 近似共线 = 路径几乎是一条直线（端口沿法线近乎对齐，允许少量偏斜）⇒ stub + 圆角那个「弯」不必要，调用方直接退化为斜直线。
// 反向（夹角明显 > 90°，端口法线背离目标）→ 返回 false → 走 180° 半圆绕行分支。
// 判据里**不许取 abs**：反向的 cos 显著为负，取了 abs 就把掉头误判成共线 ⇒ 直线直接穿过节点。
// @param pts 折线顶点   @param tolCos 夹角余弦容差（默认 STRAIGHT_COS）
function isCollinear(pts, tolCos = EDGE.STRAIGHT_COS) {
    if (pts.length <= 2) return true;
    const d0 = unit(pts[0], pts[1]);
    for (let i = 1; i < pts.length - 1; i++) {
        const di = unit(pts[i], pts[i + 1]);
        // 不取 abs: 反向(cos 显著负)须判非共线, 否则目标在上方时被错误画成直线穿过节点
        if ((d0.x * di.x + d0.y * di.y) < tolCos) return false;
    }
    return true;
}

// beltPath —「皮带绕轮」= 本文件**现行**几何（取代旧的 stub + 圆角折线），规格由 SVG 逐坐标验证过：
//   · 每个端口各挂一个**半径 r 的圆**：圆经过端口点，且在端口处与线相切（线出/入端口时的方向 = 该圆在端口点的切线）。
//   · 中间直线 = 两圆的**内公切线**；整条线 = 源端圆弧 → 公切直线 → 目标端圆弧。两圆必须等半径（内公切线才成立）。
// 四形态由同一几何自动产生、无需硬编码：① 正对接（法线相对且对齐）→ 内公切线恰好过两端口点 → 弧长 0 → **纯直线**；
// ② 错位 → 两端弧 ~90° + 中间斜/水平直线；③④ 目标在源的背后 → 两端弧 ~180°（掉头半圆）+ 中间直线。
// 圆心 = 端口 + σ·r·rot90(行进方向) —— 这一句同时保证「圆过端口」与「端口处切线 = 行进方向」；σ = 弯曲侧 = 朝目标横向偏移的那侧（cross = 0 正对接取 +1）。
// 两圆相交（圆心距 L < 2r ⇒ 不存在内公切线）不许硬画：迭代收敛 rr = L / 2（至多 6 次）；L ≈ 0 退化成 p0→p3 直线。
// 内公切线 T0 = c0 + r·w、T3 = c3 − r·w 且 w·D = 2r —— 两个解，取「行进方向正确」的那个（σ·dot(D, rot90(w)) > 0），取反就绕外圈。
// 圆弧：σ > 0 → 极角递增 → SVG sweep = 1；弧角 > 180° → largeArc = 1；零长度的弧/段跳过（省掉冗余的 `L`）。
// @param p0/n0 源端口点与外法线(单位)  @param p3/n1 目标端口点与外法线(单位)  @param r 圆半径  @returns { d, mid }（mid = 标签锚点）
function beltPath(p0, n0, p3, n1, r) {
    // 目标端的行进方向 = 沿目标法线反向进入端口
    const tt = vmul(n1, -1);
    const off = vsub(p3, p0);
    // 弯曲侧: 朝目标横向偏移的一侧弯 (cross=0 即正对接, 取 +1)
    const sigma = cross(n0, off) >= 0 ? 1 : -1;
    const s3 = -sigma;

    // 圆心 = 端口 + σ·r·rot90(行进方向) —— 保证圆过端口且在端口处切线 = 行进方向
    let rr = r, c0, c3, D, L;
    for (let i = 0; i < 6; i++) {
        c0 = vadd(p0, vmul(rot90(n0), sigma * rr));
        c3 = vadd(p3, vmul(rot90(tt), s3 * rr));
        D = vsub(c3, c0);
        L = Math.hypot(D.x, D.y);
        if (L >= 2 * rr || L < 1e-6) break;
        rr = L / 2;               // 两圆相交(无内公切线) → 收敛地缩小半径
    }

    const mid0 = { x: (p0.x + p3.x) / 2, y: (p0.y + p3.y) / 2 };
    const straight = `M${f(p0.x)},${f(p0.y)}L${f(p3.x)},${f(p3.y)}`;
    if (L < 1e-6) return { d: straight, mid: mid0 };

    // 内公切线: T0 = c0 + r·w, T3 = c3 − r·w, 且 w·D = 2r (两解取行进方向正确的那个)
    const ratio = (2 * rr) / L;
    const u = vmul(D, 1 / L);
    const ph = rot90(u);
    const k = Math.sqrt(Math.max(0, 1 - ratio * ratio));
    const base = vmul(u, ratio);
    let w = null;
    for (const cand of [vadd(base, vmul(ph, k)), vadd(base, vmul(ph, -k))]) {
        if (sigma * dotp(D, rot90(cand)) > 0) { w = cand; break; }
    }
    if (!w) w = vadd(base, vmul(ph, k));

    const T0 = vadd(c0, vmul(w, rr));
    const T3 = vsub(c3, vmul(w, rr));

    // 圆弧: σ>0 → 极角递增 → SVG sweep=1; 弧角 >180° → largeArc=1
    const arcTo = (center, from, to, sg) => {
        const rs = vnorm(vsub(from, center));
        const re = vnorm(vsub(to, center));
        const delta = sg > 0 ? norm2pi(vang(re) - vang(rs)) : norm2pi(vang(rs) - vang(re));
        return `A${f(rr)},${f(rr)} 0 ${delta > Math.PI ? 1 : 0} ${sg > 0 ? 1 : 0} ${f(to.x)},${f(to.y)}`;
    };

    let d = `M${f(p0.x)},${f(p0.y)}`;
    if (dist(p0, T0) > 0.01) d += arcTo(c0, p0, T0, sigma);
    if (dist(T0, T3) > 0.01) d += `L${f(T3.x)},${f(T3.y)}`;
    if (dist(T3, p3) > 0.01) d += arcTo(c3, T3, p3, s3);

    return { d, mid: { x: (T0.x + T3.x) / 2, y: (T0.y + T3.y) / 2 } };
}

/**
 * Houdini 默认线型的圆弧半径（libOPUI.dll OPUI_GraphLooks::paintWire 默认档 0x14606e 段原文）：
 *   r = min(MaxCurveRadius, 距离 × 0.5)
 *   r = min(r, |dot(delta, n0)| × 0.5, |dot(delta, n1)| × 0.5)
 *   r = max(r, MinCurveRadius)
 *   r = min(r, 距离 × 0.25)
 * 常量换算：1 牌宽 = 1 Houdini 单位 = 110px（GraphConnectorRadius 0.045 → 直径 9.9px 同口径）。
 * 两端共用同一半径（皮带模型内公切线成立条件）；不再随节点高度变化（源码无此联动）。
 */
export function wireRadius(p0, p3, n0, n1: { x: number; y: number } | null = null) {
    const off = vsub(p3, p0);
    const L = Math.hypot(off.x, off.y);
    if (L < 1e-6) return EDGE.R_MIN;
    let r = Math.min(EDGE.R_MAX, L * 0.5);
    r = Math.min(r, Math.abs(dotp(off, n0)) * 0.5);
    // 拖拽预览（终点是光标、无目标法线）：只受起点法线约束；连好后两端法线都参与（paintWire 原文）。
    if (n1) r = Math.min(r, Math.abs(dotp(off, n1)) * 0.5);
    r = Math.max(r, EDGE.R_MIN);
    r = Math.min(r, L * 0.25);
    return r;
}

/**
 * 拖拽预览（终点自由、光标处无方向约束）的曲线：Houdini 原版截图（box1 拖出）实测形态 =
 * 从端口圆心沿出线法线出发 → 单段圆弧转向 → 一条直线直接指向光标（不是两端约束的 S 形）。
 * 圆仍过端口点且在该点与法线相切；直线 = 从光标向圆引的切线；弧长/转向由切线点自动决定。
 * 光标在圆内 → 半径收敛到圆心距的一半（与 beltPath 同一套「空间不足缩半径」处理）。
 * @returns { d, mid }
 */
export function freeEndPath(p0, n0, p3, r) {
    const off = vsub(p3, p0);
    const L = Math.hypot(off.x, off.y);
    const straight = `M${f(p0.x)},${f(p0.y)}L${f(p3.x)},${f(p3.y)}`;
    const mid0 = { x: (p0.x + p3.x) / 2, y: (p0.y + p3.y) / 2 };
    if (L < 1e-6) return { d: straight, mid: mid0 };
    const sigma = cross(n0, off) >= 0 ? 1 : -1;
    let rr = r;
    let c = vadd(p0, vmul(rot90(n0), sigma * rr));
    let Lc = dist(c, p3);
    for (let i = 0; i < 6 && Lc <= rr + 1e-6; i++) {
        rr = Lc / 2;
        c = vadd(p0, vmul(rot90(n0), sigma * rr));
        Lc = dist(c, p3);
    }
    if (Lc < 1e-6) return { d: straight, mid: mid0 };
    const v = vmul(vsub(p3, c), 1 / Lc);
    const cosA = rr / Lc;
    const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
    const rv = rot90(v);
    let T = null;
    for (const cand of [
        vadd(c, vmul(vadd(vmul(v, cosA), vmul(rv, sinA)), rr)),
        vadd(c, vmul(vsub(vmul(v, cosA), vmul(rv, sinA)), rr)),
    ]) {
        const vel = vmul(rot90(vsub(cand, c)), sigma);
        if (dotp(vel, vsub(p3, cand)) > 0) { T = cand; break; }
    }
    if (!T) return { d: straight, mid: mid0 };
    const arcTo = (center, from, to, sg) => {
        const rs = vnorm(vsub(from, center));
        const re = vnorm(vsub(to, center));
        const delta = sg > 0 ? norm2pi(vang(re) - vang(rs)) : norm2pi(vang(rs) - vang(re));
        return `A${f(rr)},${f(rr)} 0 ${delta > Math.PI ? 1 : 0} ${sg > 0 ? 1 : 0} ${f(to.x)},${f(to.y)}`;
    };
    let d = `M${f(p0.x)},${f(p0.y)}`;
    if (dist(p0, T) > 0.01) d += arcTo(c, p0, T, sigma);
    if (dist(T, p3) > 0.01) d += `L${f(p3.x)},${f(p3.y)}`;
    return { d, mid: { x: (T.x + p3.x) / 2, y: (T.y + p3.y) / 2 } };
}

/**
 * 计算 Houdini 风格边的 path + 标签位置。
 * @returns {[string, number, number, number, number]} [path, labelX, labelY, offsetX, offsetY]
 */
export function getHoudiniPath({
    sourceX = 0, sourceY = 0, targetX = 0, targetY = 0,
    sourcePosition = Position.Bottom,
    targetPosition = Position.Top,
    stub = EDGE.STUB,
    cornerRadius = null as (number | null),   // 不传 → 按源码公式 wireRadius() 从两端几何算
    // 端口角度进连线（末梢通电）：边组件从两端形状锚点反查到的真实出线法线。
    // 未提供（未登记节点 / 无锚点 / 解析失败）→ undefined → 走 normalOf(position) 四方向，零视觉变化。
    sourceNormal = null as ({ x: number, y: number } | null),
    targetNormal = null as ({ x: number, y: number } | null),
    // 拖拽预览（终点 = 光标、没有目标端口法线）：单端约束「圆弧 + 直线」（Houdini 原版拖出形态）。
    targetFree = false,
    // Houdini 线上点（Alt+点线加的 dot）：空数组走原来的单段皮带几何，逐字不变。
    dots = [] as { x: number; y: number }[],
} = {}) {
    const p0 = { x: sourceX, y: sourceY };
    const p3 = { x: targetX, y: targetY };
    if (dist(p0, p3) < 0.5) return [`M${f(p0.x)},${f(p0.y)}`, p0.x, p0.y, 0, 0];

    const n0 = sourceNormal || normalOf(sourcePosition);
    if (targetFree && !dots.length) {
        const r = cornerRadius != null ? cornerRadius : wireRadius(p0, p3, n0, null);
        const { d, mid } = freeEndPath(p0, n0, p3, r);
        return [d, mid.x, mid.y, Math.abs(mid.x - p0.x) * 0.5, Math.abs(mid.y - p0.y) * 0.5];
    }
    const n1 = targetNormal || normalOf(targetPosition);
    // ui-57 十九次修正: 全面切到「皮带绕轮」模型 (见 beltPath 注释)。
    // 旧的 stub + 圆角折线 + isCollinear 直线短路**全部废弃** —— 四形态
    // (直线 / 90°弧 / 180°半圆掉头) 现由同一几何自动产生。
    if (!dots.length) {
        const r = cornerRadius != null ? cornerRadius : wireRadius(p0, p3, n0, n1);
        const { d, mid } = beltPath(p0, n0, p3, n1, r);
        return [d, mid.x, mid.y, Math.abs(mid.x - p0.x) * 0.5, Math.abs(mid.y - p0.y) * 0.5];
    }
    // 有点 = 把线拆成 p0→dot→…→p3 若干段；每段仍是同一套皮带几何。
    // 中间点两侧的法线取「与上/下一段的行进方向一致」，所以直线穿过点时形状不变，
    // 拐弯时才在点上自然接出两段圆弧。
    const pts = [p0, ...dots.map((d) => ({ x: d.x, y: d.y })), p3];
    let d = `M${f(p0.x)},${f(p0.y)}`;
    for (let i = 0; i < pts.length - 1; i++) {
        const segStart = i === 0 ? n0 : vnorm(vsub(pts[i], pts[i - 1]));
        const segEnd = i === pts.length - 2
            ? n1
            : vmul(vnorm(vsub(pts[i + 2], pts[i + 1])), -1);
        const r = cornerRadius != null ? cornerRadius : wireRadius(pts[i], pts[i + 1], segStart, segEnd);
        const piece = beltPath(pts[i], segStart, pts[i + 1], segEnd, r).d;
        d += piece.replace(/^M[^A-Za-z]*/, '');
    }
    const mid = pointAt(pts, 0.5);
    return [d, mid.x, mid.y, Math.abs(mid.x - p0.x) * 0.5, Math.abs(mid.y - p0.y) * 0.5];
}

/**
 * Houdini 风格边组件 (皮带绕轮: 两圆 + 内公切线)。
 * vue-flow 注入 sourceX/sourceY/targetX/targetY/sourcePosition/targetPosition,
 * 另有 sourceNode/targetNode (GraphNode) —— 用于按展开后的尺寸放大半径。
 */
export const HoudiniEdge = {
    name: 'HoudiniEdge',
    // 2026-09-29 暗调连线隐身根因:vue-flow EdgeWrapper 对边组件显式传 style
    // (= edge.style,defaultEdgeOptions 合并后的 { stroke: 'var(--an-text-faint)', … }),
    // 走 Vue fallthrough 合并进根 vnode 时**同键覆盖**本组件 h(BaseEdge) 显式给出的
    // style —— 「连线颜色渲染时决定」(2026-09-24 收口)从未真正生效:类型色被覆盖成
    // text-faint,类型不匹配红虚线同样被覆盖;而 text-faint 此前只有浅色档定义,
    // 暗调下 var 解析失败 → stroke: none → 21 条连线全部隐身(实测 computed stroke=none)。
    // inheritAttrs:false + 显式透传 attrs 后,本组件显式 style 在 mergeProps 中**后写者赢**,
    // edge.style 退化为透传底座(marker/interactionWidth 等仍经 attrs 到达 BaseEdge)。
    inheritAttrs: false,
    props: {
        sourceX: { type: Number, required: true },
        sourceY: { type: Number, required: true },
        targetX: { type: Number, required: true },
        targetY: { type: Number, required: true },
        sourcePosition: { type: String, default: Position.Bottom },
        targetPosition: { type: String, default: Position.Top },
        sourceNode: { type: Object, default: null },
        targetNode: { type: Object, default: null },
        // 边对象自身的字段 (判红要用; vue-flow 把整条 edge 的字段作为 props 注入边组件)
        sourceHandle: { type: [String, Object], default: null },
        targetHandle: { type: [String, Object], default: null },
        // VueFlow EdgeWrapper 的真实注入名（见 @vue-flow/core EdgeWrapper render：传 sourceHandleId/targetHandleId，
        // 不传 sourceHandle/targetHandle）。长条落位必须读这一对，否则运行时永远 null。
        sourceHandleId: { type: [String, Object], default: null },
        targetHandleId: { type: [String, Object], default: null },
        pathOptions: { type: Object, default: () => ({}) },
        // 线的路由点住 edge.data.dots（Alt+点线加的）；id 给真机手势用来认哪一根线。
        id: { type: [String, Number], default: null },
        data: { type: Object, default: null },
    },
    setup(props) {
        // EdgeWrapper 传进的 style/marker/interactionWidth 等非 props 项;显式展开进
        // BaseEdge 后再给显式 style,后者同键覆盖 fallthrough 的 stroke(见上 inheritAttrs 注)。
        const attrs = useAttrs();
        // 连线值回显读 ui-store（本组件在画布组件树内，Pinia 活跃）。缺省关，不读不算。
        const uiStore = useUiStore();
        // 票05：multi-input 长条的入线落位要读全图边表（连接顺序）。独立渲染（单测无 provider）时退回 null。
        let flow = null;
        try { flow = useVueFlow(); } catch (e) { flow = null; }
        return () => {
            // （2026-11-22 用户裁定：一颗端口恒一颗点，多条线端点全部落在同一颗点上
            //   —— 线端槽位偏移随散点样式一起退役。线在空中由皮带几何自然扇开。）
            // ── 端口角度进连线（末梢通电）──────────────────────────────────────
            // 形状表给精确登记节点（wq/memory→cigar 等）的端口配了逐口不同的弧线出线角，
            // 但此前只写进 handle 的 --an-port-angle CSS 变量、连线读不到，一律按上下左右
            // 四方向出线。这里从两端 node.type/data + handleId 反查角度 → 真实出线法线；
            // 未登记节点 / 无锚点 / 解析失败 → 回退 normalOf(position)，默认零视觉变化。
            const srcDef = props.sourceNode ? getNodeDef(props.sourceNode.type || props.sourceNode.data?.type) : null;
            const tgtDef = props.targetNode ? getNodeDef(props.targetNode.type || props.targetNode.data?.type) : null;
            // VueFlow 运行时只给 handleId（EdgeWrapper 传 sourceHandleId/targetHandleId），
            // 不给 sourceHandle/targetHandle；旧单测/独立渲染才走后者 → 两者都认（票06）。
            const srcHandle = props.sourceHandleId ?? props.sourceHandle;
            const tgtHandle = props.targetHandleId ?? props.targetHandle;
            const sourceNormal = wireNormalForHandle(props.sourceNode, srcDef, srcHandle, 'output', normalOf(props.sourcePosition));
            // 票05：目标是 multi-input 端口时，端点沿牌顶长条按连接顺序落位（中间那条是 handle 中心，其余左右分布）。
            const railHandle = tgtHandle;
            const railEnd = (props.targetNode && tgtDef)
                ? railTargetForEdge({
                    targetNode: props.targetNode,
                    targetDef: tgtDef,
                    targetHandle: railHandle,
                    edgeId: props.id,
                    edges: flow && flow.edges ? flow.edges.value : null,
                    baseX: props.targetX,
                    baseY: props.targetY,
                })
                : null;
            // 票06：入线按所在槽位的原版锚点法线进入长条（cigar 左 102.6° → 右 75.24°）；无槽位 → 单端口法线。
            const railNormal = railEnd ? railSlotNormal(railEnd.shape, railEnd.index, railEnd.total) : null;
            const targetNormal = railNormal
                ?? wireNormalForHandle(props.targetNode, tgtDef, tgtHandle, 'input', normalOf(props.targetPosition));
            // 端点修正到接口圆点**中心**（Houdini 线从圆点中心出发/进入）：
            //   · 源口：Vue Flow 给的是 handle 盒底/顶边 → 减去法线半径；
            //   · 目标口：multi-rail 长条已由 railTargetForEdge 从盒上沿算出槽位（不再二次修正）；
            //     普通单点口同样减半径（原版截图实测线穿过灰点中心，不在边缘）。
            const srcPoint = handleCenter(props.sourceX, props.sourceY, props.sourcePosition);
            const tgtPoint = railEnd
                ? { x: railEnd.x, y: railEnd.y }
                : handleCenter(props.targetX, props.targetY, props.targetPosition);
            const targetX = tgtPoint.x;
            const targetY = tgtPoint.y;
            const dots = dotsForEdge(props.id, props.data);
            const [path, labelX, labelY] = getHoudiniPath({
                sourceX: srcPoint.x, sourceY: srcPoint.y,
                targetX, targetY,
                sourcePosition: props.sourcePosition,
                targetPosition: props.targetPosition,
                sourceNormal, targetNormal, dots,
                ...props.pathOptions,
            });
            // ── 连线样式唯一入口 (2026-09-24 用户「所有连线都变成灰色」) ──────────
            // 边进 vue-flow store 有两条路: `:edges` prop 走 CanvasPanel 的 styledEdges
            // (按源节点色上 style), 而 NodeEditorShell 的 onLoadGraph/applyTemplate 直接
            // flow.setEdges(原始边) —— 那条路绕过 styledEdges, 由 defaultEdgeOptions 补上
            // `stroke: var(--an-text-faint)`(浅色主题=半透明黑) → 切页签加载进来的图整片变灰。
            // 回写又落在 vue-flow 自己的 watchPausable 暂停窗口里, prop 侧的彩色版挤不进 store。
            // 故样式在**渲染时**由源节点/两端把手决定: 与边从哪条路进来无关，两条路不再分叉。
            // 连线**统一色**（2026-11-18 用户两次反馈：「线没有这么多颜色」+「统一成 logo 的青色，不要用蓝色」）。
            // 取本应用主色青绿 --an-wire（= --an-primary #2d9089 = logo 色），**不按数据类型分色**。
            // 端口点仍按类型色（接口色 ≠ 线色，与 Houdini 一致）。类型不匹配走下面的红虚线。
            const stroke = 'var(--an-wire)';
            // 类型不匹配 → 红虚线 (ui 四轮「连接错误应该报红色」)。原先只在 styledEdges 里
            // 上 style, 与颜色同一条被绕过的路 —— 搬到这里才真正生效。
            const mismatch = isEdgeTypeMismatch(srcHandle, tgtHandle);
            // BaseEdge 把 $attrs 并入 path 元素。⚠️ 实测是**整体替换** edge.style 而非逐键合并
            // (只传 stroke/color 时 strokeWidth 会掉回 vue-flow 默认 1px, 线明显变细)
            // —— 故线型必须在这里给全。
            // Houdini 长连线渐隐（NodeGraphCommon.inc）：长线渐进淡出，不让长线喧宾夺主。
            // GraphWireLongFadedAlpha 0.6 @ LongFadeLength 5.0英寸；LongerFadedAlpha 0.1 @ 10.0英寸。
            // 1 Houdini 单位 = 1 牌宽 = 110px（同 PORT/EDGE 换算）⇒ 5.0 单位≈550px、10.0 单位≈1100px。
            const PX_PER_INCH = 110;
            const wireLen = Math.hypot(targetX - srcPoint.x, targetY - srcPoint.y);
            const longFade = 5.0 * PX_PER_INCH;
            const longerFade = 10.0 * PX_PER_INCH;
            let wireAlpha = 1;
            if (wireLen >= longerFade) wireAlpha = 0.1;
            else if (wireLen >= longFade) {
                const t2 = (wireLen - longFade) / (longerFade - longFade);
                wireAlpha = 0.6 + t2 * (0.1 - 0.6);
            }
            // ── 连线值回显（Houdini wire value dot；opt-in 缺省关）──────────────
            // 开着才从 ui-store 的执行结果算这根边上一轮流过的值，作为 label 标在皮带中点。
            // 缺省 showWireValues=false ⇒ label 为 undefined ⇒ BaseEdge 不渲染标签 ⇒ 默认视图零变化。
            // 颜色无关：只标文字，不碰 stroke（连线单色青绿裁定）。labelShowBg 给个底衬保证可读。
            let wireLabel;
            if (uiStore.showWireValues && props.id != null) {
                const wv = wireEdgeValues(uiStore.executionResults, [{ id: props.id, source: props.source, sourceHandle: srcHandle }]);
                wireLabel = wv.get(String(props.id))?.display || undefined;
            }
            // 独立连线样式表（Houdini default.wirestyles 对齐）：边可用 data.wireStyle 声明样式名，
            // 查表拿 token/宽度/虚线；空表或没声明 => 全 null => 保留下面内建默认（零视觉变化）。
            // 颜色只走语义 token（wireStyleVar 拼 --an-），换主题自动跟随，不在渲染层写死。
            const declaredStyle = props.data?.wireStyle;
            // 未声明 wireStyle 的边走 `*` 默认档（Houdini default.wirestyles 的「空档」语义：
            // 档为空则查表全 null、回落内建默认；档有规则则整张画布统一生效）。
            // 不写 `?? '*'` 的话 undefined 会在 wireStyleFor 第 45 行直接 return null，
            // 即使以后往 `*` 填了默认档也永远够不到 —— 这正是"表建了不通电"的断链。
            const ws = resolveWireStyle(declaredStyle ?? '*', mismatch);
            const strokeFromTable = ws.colorToken ? wireStyleVar(ws.colorToken) : null;
            const widthFromTable = ws.width;
            const dashFromTable = ws.dashArray;
            return h('g', [h(BaseEdge, {
                ...attrs,
                path, labelX, labelY,
                ...(wireLabel !== undefined ? {
                    label: wireLabel,
                    labelShowBg: true,
                    labelBgPadding: [3, 5],
                    labelBgBorderRadius: 3,
                    labelStyle: { fontSize: '10px', fill: 'var(--an-text, inherit)' },
                    labelBgStyle: { fill: 'var(--an-plate-bg, rgba(0,0,0,.5))' },
                } : {}),
                style: mismatch
                    ? {
                        stroke: strokeFromTable || 'var(--an-error, #ff453a)',
                        color: strokeFromTable || 'var(--an-error, #ff453a)',
                        strokeWidth: widthFromTable ?? 2.5,
                        ...(dashFromTable || !strokeFromTable ? { strokeDasharray: dashFromTable || '5 3' } : {}),
                        strokeLinecap: 'round',
                        strokeLinejoin: 'round',
                    }
                    : {
                        stroke: strokeFromTable || stroke,
                        color: strokeFromTable || stroke,
                        strokeWidth: widthFromTable ?? EDGE.WIDTH,
                        ...(dashFromTable ? { strokeDasharray: dashFromTable } : {}),
                        strokeLinecap: 'round',
                        strokeLinejoin: 'round',
                        // Houdini GraphWireNodeSelectionBlend 0.4（NodeGraphCommon.inc）：
                        // 选中源/目标节点时，它的连线淡化到 0.4（退后但不消失，仍读得出拓扑）。
                        // 长线渐隐 × 选中淡化：两者相乘（都退后）
                        opacity: wireAlpha * ((props.sourceNode?.selected || props.targetNode?.selected) ? 0.4 : 1),
                    },
            }), ...dots.map((dot, i) => h('circle', {
                // Houdini 路由点：Alt+点线加、拖着走、Alt+点它切固定/普通。
                // 用类名与 data 属性给真机手势认领；样式只走主题 token，不写死颜色。
                class: 'aziya-wire-dot' + (dot.pinned ? ' is-pinned' : ''),
                'data-edge-id': String(props.id ?? ''),
                'data-dot-index': i,
                cx: f(dot.x), cy: f(dot.y),
                r: dot.pinned ? 4.6 : 3.6,
                style: {
                    fill: 'var(--an-wire)',
                    stroke: 'var(--an-plate-bg, var(--an-bg))',
                    strokeWidth: EDGE.WIDTH,
                    cursor: 'pointer',
                    pointerEvents: 'all',
                },
            }))]);
        };
    },
};
