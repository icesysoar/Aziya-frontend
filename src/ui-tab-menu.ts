// ui-tab-menu.ts — Tab 节点菜单（Houdini Tab menu 形制，2026-11-21 一期）
// ============================================================================
// 交互对齐 Houdini 网络编辑器的 Tab menu 三段式：
//   按 Tab → 鼠标处弹出深色搜索面板 → 输入过滤（每项带节点图标）→ 回车/点击就地建节点。
// 原料全部现成，本文件只补 UI 一层：
//   · 列表数据 = byCategory（nodes-12 起 {names, defs} 双结构）+ nodeDefs（display_name/icon/color）
//   · 图标   = nodeChip 唯一渲染处（surface:'tab'），键经 nodeIconKey 一处解析
//   · 建节点 = CanvasPanel 的 onPick（createNodeInstance + claimNewNode，与拖出/克隆同一条身份判据）
// 关闭三路：Esc（输入框内）、外点（capture mousedown）、选中一项。
// 落点 = 打开那一刻的鼠标位置（组件自记 pointermove；键盘党没动过鼠标退回视口中心）。
// 样式在 node-alpha-editor-shell.css 的 .alpha-tabmenu 一组。
// ============================================================================

import { defineComponent, h, ref, computed, watch, nextTick, onBeforeUnmount } from 'vue';
import { nodeChip } from './node-chip.ts';
import { nodeIconKey } from './node-icon-key.ts';

export default defineComponent({
    name: 'NodeTabMenu',
    props: {
        open: { type: Boolean, default: false },
        nodeDefs: { type: Object, default: () => ({}) },
        byCategory: { type: Object, default: () => ({}) },
        /**
         * 打开那一刻鼠标的 client 坐标（CanvasPanel 的 lastCanvasPointer 注入，非响应式普通对象）。
         * 返回 {x,y} | null。为什么不自记 pointermove：CanvasPanel 已有一格（粘贴落点同一来源），
         * 再挂一份监听就是第二真相源；菜单打开只有一拍，非响应式读正合适。
         */
        anchor: { type: Function, default: null },
    },
    emits: ['pick', 'close'],
    setup(props, { emit }) {
        const query = ref('');
        const active = ref(0);
        const rootEl = ref<HTMLElement | null>(null);
        const listEl = ref<HTMLElement | null>(null);
        const inputEl = ref<HTMLInputElement | null>(null);

        // ── 全量条目（byCategory 扁平化；兼容旧数组结构与 nodes-12 的 {names, defs}）──
        const items = computed(() => {
            const out: Array<{ name: string; display: string; category: string; iconKey: string | null; color: string | null }> = [];
            for (const [cat, entry] of Object.entries(props.byCategory || {})) {
                const names = Array.isArray(entry) ? entry : (entry && Array.isArray((entry as { names?: unknown[] }).names) ? (entry as { names: string[] }).names : []);
                for (const name of names) {
                    const def = (props.nodeDefs as Record<string, { display_name?: string; icon?: string; color?: string }>)[name] || null;
                    const display = (def && (def.display_name || (def as { title?: string }).title)) || name;
                    out.push({
                        name,
                        display,
                        category: cat,
                        iconKey: nodeIconKey({ type: name, title: display, defIcon: def && def.icon }),
                        color: (def && def.color) || null,
                    });
                }
            }
            return out;
        });

        // ── 过滤：display 命中的排前（用户搜的是显示名），同一档里越靠前越前 ──
        const filtered = computed(() => {
            const all = items.value;
            const q = query.value.trim().toLowerCase();
            if (!q) return all.slice(0, 200);
            const scored: Array<{ it: (typeof all)[number]; rank: number }> = [];
            for (const it of all) {
                const dIdx = it.display.toLowerCase().indexOf(q);
                if (dIdx >= 0) { scored.push({ it, rank: dIdx }); continue; }
                const nIdx = it.name.toLowerCase().indexOf(q);
                if (nIdx >= 0) { scored.push({ it, rank: 1000 + nIdx }); continue; }
                if (it.category.toLowerCase().indexOf(q) >= 0) scored.push({ it, rank: 2000 });
            }
            scored.sort((a, b) => a.rank - b.rank);
            return scored.slice(0, 200).map((s) => s.it);
        });
        watch(filtered, () => { active.value = 0; });

        // ── 开关副作用：重置输入 + 抢焦点 / 外点关闭 / **锚点一次性捕获** ──
        // Houdini 语义：节点创建在「按 Tab 那一刻」的鼠标处（菜单打开后不再跟鼠标）。
        // 旧版在 pick 那一刻才读锚点 —— 菜单打开后鼠标在菜单/遮罩上移动，
        // CanvasPanel 的 lastCanvasPointer 不再更新（它只记画布上的 move），
        // 落点就冻结在打开前的旧位置 = 「建出来的节点不在鼠标下」的实测 bug。
        const openPos = ref<{ x: number; y: number } | null>(null);
        function focusInput() { nextTick(() => { if (inputEl.value) inputEl.value.focus(); }); }
        function onDocDown(e: MouseEvent) {
            if (rootEl.value && e.target instanceof Node && rootEl.value.contains(e.target)) return;
            emit('close');
        }
        watch(() => props.open, (v) => {
            if (v) {
                query.value = ''; active.value = 0;
                openPos.value = typeof props.anchor === 'function' ? props.anchor() : null;
                document.addEventListener('mousedown', onDocDown, true);
                focusInput();
            } else {
                document.removeEventListener('mousedown', onDocDown, true);
            }
        });
        onBeforeUnmount(() => document.removeEventListener('mousedown', onDocDown, true));

        function pick(it: { name: string }) {
            const a = openPos.value;
            emit('pick', { name: it.name, x: a ? a.x : -1, y: a ? a.y : -1 });
        }

        function scrollActiveIntoView() {
            nextTick(() => {
                const el = listEl.value && listEl.value.querySelector('[data-active="1"]');
                if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
            });
        }
        function onInputKeydown(e: KeyboardEvent) {
            const max = filtered.value.length - 1;
            if (e.key === 'ArrowDown') { e.preventDefault(); active.value = Math.min(active.value + 1, Math.max(max, 0)); scrollActiveIntoView(); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); active.value = Math.max(active.value - 1, 0); scrollActiveIntoView(); }
            else if (e.key === 'Enter') {
                e.preventDefault();
                const it = filtered.value[active.value];
                if (it) pick(it);
            } else if (e.key === 'Escape') { e.preventDefault(); emit('close'); }
            // Tab 在输入框内再按一次 = 关闭（与 Houdini 同款：Tab 出 Tab 入）
            else if (e.key === 'Tab') { e.preventDefault(); emit('close'); }
        }

        return () => {
            if (!props.open) return null;
            // 定位 = **打开那一刻**的鼠标处（openPos，Houdini 语义）；没动过鼠标（键盘党）退回视口中心。
            const a = openPos.value;
            let x = a ? a.x : -1, y = a ? a.y : -1;
            if (x < 0 || y < 0) { x = window.innerWidth / 2 - 180; y = window.innerHeight / 2 - 160; }
            x = Math.max(8, Math.min(x, window.innerWidth - 368));
            y = Math.max(8, Math.min(y, window.innerHeight - 430));
            // ── 全屏遮罩（Houdini Tab menu 是**模态**的）────────────────────────
            // 打开期间画布必须冻结：滚轮不再缩放画布、鼠标移动不再触发节点悬停/框选、
            // 右键不再弹画布菜单 —— 旧版菜单只是「浮在上面」，画布还活着，滚轮一滚
            // 画布在菜单底下缩放、鼠标一动悬停高亮乱闪（用户实测的两族 bug）。
            // 遮罩吃掉 wheel/mousedown/contextmenu；点击遮罩 = 关菜单（与外点关闭同一口径）。
            const shield = h('div', {
                class: 'alpha-tabmenu-shield',
                'aria-hidden': 'true',
                onMousedown: (e: MouseEvent) => { e.preventDefault(); e.stopPropagation(); emit('close'); },
                onWheel: (e: WheelEvent) => { e.preventDefault(); e.stopPropagation(); },
                onContextmenu: (e: MouseEvent) => { e.preventDefault(); e.stopPropagation(); },
                onDblclick: (e: MouseEvent) => { e.preventDefault(); e.stopPropagation(); },
            });
            const menu = h('div', {
                ref: rootEl,
                class: 'alpha-tabmenu',
                style: { left: x + 'px', top: y + 'px' },
                onContextmenu: (e: MouseEvent) => { e.preventDefault(); e.stopPropagation(); },
                // 菜单内滚轮只滚列表：阻止冒泡（遮罩不在祖先链上也兜一层），防滚到头后链给页面
                onWheel: (e: WheelEvent) => e.stopPropagation(),
            }, [
                h('input', {
                    ref: inputEl,
                    class: 'alpha-tabmenu__input',
                    placeholder: '搜索节点…（↑↓ 选择，Enter 创建，Esc 关闭）',
                    spellcheck: false,
                    value: query.value,
                    onInput: (e: Event) => { query.value = (e.target as HTMLInputElement).value; },
                    onKeydown: onInputKeydown,
                }),
                h('div', { ref: listEl, class: 'alpha-tabmenu__list' }, [
                    ...filtered.value.map((it, i) => h('div', {
                        key: it.name,
                        class: 'alpha-tabmenu__item' + (i === active.value ? ' is-active' : ''),
                        'data-active': i === active.value ? '1' : undefined,
                        onMouseenter: () => { active.value = i; },
                        onMousedown: (e: MouseEvent) => e.preventDefault(),
                        onClick: () => pick(it),
                    }, [
                        nodeChip({ type: it.name, iconKey: it.iconKey, node: null, surface: 'tab' }),
                        h('span', { class: 'alpha-tabmenu__item-name' }, it.display),
                        (it.name !== it.display ? h('span', { class: 'alpha-tabmenu__item-type' }, it.name) : null),
                        h('span', { class: 'alpha-tabmenu__item-cat' }, it.category),
                    ])),
                    (filtered.value.length === 0 ? h('div', { class: 'alpha-tabmenu__empty' }, '没有匹配的节点') : null),
                ]),
            ]);
            return [shield, menu];
        };
    },
});
