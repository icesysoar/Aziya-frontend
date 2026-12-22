// node-editor/run-button.ts
// 拖拽吸附式运行工具栏 (对齐 ComfyUI 新版 TopMenu)
// 按钮顺序: [Grip] [N 批次数] [▶ 运行 ▼] [✕ 取消] [0 个活动任务]
// 交互:
// - 拖动柄始终可见 (吸附态 + 浮动态)
// - 拖到顶部 (y < 80) 自动吸附为顶部内联面板 (position: relative)
// - 拖离顶部自动变为自由浮动 (position: fixed)
// - 不再有"展开主菜单"和"停靠"按钮
// 样式:
// - 主按钮: 青色背景 (#2D9089), 白色文字
// - 取消按钮: 红色背景
// - 任务计数按钮: 深色背景, 点击展开/收起队列面板
// - 批次数徽章: 主色边框, 显示当前批次大小

import { defineComponent, h, ref, computed, nextTick } from 'vue';
import QueueDrawer from '../../../src/ui-QueueDrawer.vue';
// B01：固定 8 状态的唯一枚举（与瓦片、自动化 inspect 同一份）
import { NODE_GRAPH_STATUS } from '../../../src/node-graph-status.ts';

// 队列任务项最小形状（alpha_data 为运行时后端注入，字段可选）
interface QueueTaskItem {
    alpha_data?: { current_index?: number; total_count?: number };
    status?: string;
    task_id?: string;
}

export default defineComponent({
    name: 'RunButton',
    props: {
        isRunning: { type: Boolean, default: false },
        hasNodes: { type: Boolean, default: false },
        runMode: { type: String, default: 'normal' },
        taskCount: { type: Number, default: 0 },
        queuePanelOpen: { type: Boolean, default: false },
        queueTasks: { type: Array, default: () => [] },
        queueStats: { type: Object, default: () => ({ running: 0, pending: 0, completed: 0 }) },
        // B01：画布节点固定 8 状态计数（等待/运行/完成/错误/停止/缓存/冻结/绕过），八键缺省按 0 显示
        statusCounts: { type: Object, default: () => ({}) },
        position: { type: Object, default: () => ({ x: 100, y: 100 }) },
        // 批次数徽章 (来自节点配置中的批次大小, 显示在运行按钮左侧)
        batchCount: { type: Number, default: 0 },
        // 队列下拉浮层初始 tab (透传给 QueueDrawer)
        queueInitialTab: { type: String, default: 'active' },
        // 是否处于断点暂停态 (运行时由 ui-store 驱动)
        isPaused: { type: Boolean, default: false },
        // 禁用时给人看的原因（空画布 / 已有运行在跑 / 选中模式没选节点…）。
        // 非空即禁用；理由同时进 title 与按钮旁的可读文字，不再只有一句"点击提交"。
        disabledReason: { type: String, default: '' },
    },
    emits: ['run', 'cancel', 'change-mode', 'toggle-queue', 'update-position', 'close-queue', 'step', 'continue'],
    setup(props, { emit }) {
        const showMenu = ref(false);
        // 内部吸附状态 (true=吸附到顶部, false=自由浮动)
        const snapped = ref(true);

        const RUN_MODES = [
            { value: 'normal',  label: '正常执行',    desc: '执行整个工作流' },
            { value: 'fast',    label: '快速执行',    desc: '跳过已缓存节点' },
            { value: 'debug',   label: '调试执行',    desc: '逐步执行并输出日志' },
            { value: 'selected', label: '跑到选中', desc: '执行选中节点及其全部上游' },
        ];

        function onRunClick() { emit('run'); }
        function onCancelClick() { emit('cancel'); }
        function onModeChange(value: string) { showMenu.value = false; emit('change-mode', value); }
        function onToggleQueue() { emit('toggle-queue'); }
        function onStepClick() { emit('step'); }
        function onContinueClick() { emit('continue'); }

        function getModeLabel(value: string) {
            const mode = RUN_MODES.find(m => m.value === value);
            return mode ? mode.label : '正常执行';
        }

        // ─── 拖拽吸附 ─────────────────────────────────────────────
        // 拖到顶部 (y < 80) 自动吸附, 拖离顶部自动浮出
        const SNAP_THRESHOLD_Y = 80;
        const isDragging = ref(false);
        const dragOffset = ref({ x: 0, y: 0 });

        function onDragHandleDown(e: MouseEvent) {
            e.preventDefault();
            e.stopPropagation();
            // 吸附态拖动时先拆出为浮动态, 以当前鼠标位置作为起点
            if (snapped.value) {
                emit('update-position', {
                    x: Math.max(0, e.clientX - 100),
                    y: Math.max(0, e.clientY - 18),
                });
                snapped.value = false;
            }
            isDragging.value = true;
            dragOffset.value = {
                x: e.clientX - (props.position?.x || 100),
                y: e.clientY - (props.position?.y || 100),
            };
            document.addEventListener('mousemove', onDragMove);
            document.addEventListener('mouseup', onDragUp, { once: true });
        }

        function onDragMove(e: MouseEvent) {
            if (!isDragging.value) return;
            const nx = e.clientX - dragOffset.value.x;
            const ny = e.clientY - dragOffset.value.y;
            // 限制在视口内
            const maxX = Math.max(0, window.innerWidth - 320);
            const maxY = Math.max(0, window.innerHeight - 48);
            emit('update-position', {
                x: Math.max(0, Math.min(nx, maxX)),
                y: Math.max(0, Math.min(ny, maxY)),
            });
            // 实时检测吸附: y < 80 → 吸附顶部, 否则浮出
            snapped.value = ny < SNAP_THRESHOLD_Y;
        }

        function onDragUp() {
            isDragging.value = false;
            document.removeEventListener('mousemove', onDragMove);
            // 松手时若 y < 80 → 吸附到顶部
            if ((props.position?.y || 100) < SNAP_THRESHOLD_Y) {
                snapped.value = true;
            }
        }

        // ─── 图标 ───────────────────────────────────────────────────
        function iconPlay() {
            return h('svg', { width: '14', height: '14', viewBox: '0 0 24 24', fill: 'currentColor' }, [
                h('path', { d: 'M8 5v14l11-7z' }),
            ]);
        }

        function iconChevronDown() {
            return h('svg', { width: '10', height: '10', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '3', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
                h('path', { d: 'M6 9l6 6 6-6' }),
            ]);
        }

        function iconClose() {
            return h('svg', { width: '12', height: '12', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '3', 'stroke-linecap': 'round' }, [
                h('path', { d: 'M18 6L6 18M6 6l12 12' }),
            ]);
        }

        // 批次数徽章 (显示当前节点配置的批次大小, 如 "N=135")
        function renderBatchBadge() {
            if (props.batchCount <= 0) return null;
            return h('span', {
                class: 'alpha-runbar__batch-badge',
                title: '当前批次大小: ' + props.batchCount,
                'data-testid': 'runbar-batch',
            }, String(props.batchCount));
        }

        // 6 点拖动柄 (3 行 x 2 列)
        // 始终显示 (吸附态 + 浮动态), 拖到顶部自动吸附
        function renderGrip() {
            return h('div', {
                class: ['alpha-runbar__grip', { 'alpha-runbar__grip--dragging': isDragging.value }],
                title: '拖动以移动位置 (拖到顶部自动停靠)',
                'data-testid': 'runbar-grip',
                onMousedown: onDragHandleDown,
            }, Array.from({ length: 6 }).map((_, i) => h('span', { key: i, class: 'alpha-runbar__grip-dot' })));
        }

        // 运行按钮组
        function renderRunGroup() {
            const disabled = props.isRunning || !props.hasNodes || !!props.disabledReason;
            return h('div', { class: 'alpha-runbar__group' }, [
                h('button', {
                    class: 'alpha-runbar__btn',
                    disabled,
                    'aria-disabled': disabled ? 'true' : 'false',
                    'data-testid': 'runbar-run',
                    'data-running': props.isRunning ? 'true' : 'false',
                    'data-paused': props.isPaused ? 'true' : 'false',
                    'data-mode': props.runMode,
                    title: props.disabledReason || (getModeLabel(props.runMode) + ' (Ctrl+Enter 也可提交)'),
                    onClick: onRunClick,
                }, [
                    h('span', { class: 'alpha-runbar__icon' }, [iconPlay()]),
                    h('span', { class: 'alpha-runbar__label', 'data-testid': 'runbar-label' }, props.isRunning ? '运行中' : '运行'),
                ]),
                h('button', {
                    class: 'alpha-runbar__dropdown',
                    title: '选择运行模式',
                    'data-testid': 'runbar-mode',
                    onClick: (e) => { e.stopPropagation(); showMenu.value = !showMenu.value; },
                }, [iconChevronDown()]),
                showMenu.value ? h('div', {
                    class: 'alpha-runbar__menu',
                    'data-testid': 'runbar-mode-menu',
                    onClick: (e) => e.stopPropagation(),
                }, RUN_MODES.map(m => h('div', {
                    key: m.value,
                    class: ['alpha-runbar__menu-item', { 'alpha-runbar__menu-item--active': props.runMode === m.value }],
                    'data-testid': 'runbar-mode-item',
                    'data-mode': m.value,
                    onClick: () => onModeChange(m.value),
                }, [
                    h('span', { class: 'alpha-runbar__menu-label' }, m.label),
                    h('span', { class: 'alpha-runbar__menu-desc' }, m.desc),
                ]))) : null,
            ]);
        }

        // 单步/继续按钮组 (运行时出现, 暂停态显示继续+单步)
        function renderStepGroup() {
            if (!props.isRunning) return null;
            const btns = [];
            btns.push(h('button', {
                class: 'alpha-runbar__btn alpha-runbar__btn--step',
                title: '单步执行下一个节点',
                'data-testid': 'runbar-step',
                onClick: onStepClick,
            }, [
                h('span', { class: 'alpha-runbar__icon' }, [iconStep()]),
                h('span', { class: 'alpha-runbar__label' }, '单步'),
            ]));
            if (props.isPaused) {
                btns.push(h('button', {
                    class: 'alpha-runbar__btn alpha-runbar__btn--continue',
                    title: '继续运行 (直到下一个断点)',
                    'data-testid': 'runbar-continue',
                    onClick: onContinueClick,
                }, [
                    h('span', { class: 'alpha-runbar__icon' }, [iconPlay()]),
                    h('span', { class: 'alpha-runbar__label' }, '继续'),
                ]));
            }
            return h('div', { class: 'alpha-runbar__group alpha-runbar__group--step' }, btns);
        }

        function iconStep() {
            return h('svg', { width: '14', height: '14', viewBox: '0 0 24 24', fill: 'currentColor' }, [
                h('path', { d: 'M6 5v14l9-7z M16 5h3v14h-3z' }),
            ]);
        }

        function renderCancel() {
            return (props.isRunning || props.taskCount > 0) ? h('button', {
                class: 'alpha-runbar__cancel',
                title: '取消当前任务',
                'data-testid': 'runbar-cancel',
                onClick: onCancelClick,
            }, [iconClose()]) : null;
        }

        function renderQueueDropdown() {
            if (!props.queuePanelOpen) return null;
            const qs = props.queueStats || { running: 0, pending: 0, completed: 0 };
            const tasks = (props.queueTasks || []) as QueueTaskItem[];
            return h('div', {
                class: 'alpha-runbar__queue-dropdown',
                onClick: (e) => e.stopPropagation(),
            }, [
                h('div', { class: 'alpha-runbar__queue-header' }, [
                    h('span', { class: 'alpha-runbar__queue-title' }, 'Alpha 任务队列'),
                    h('button', {
                        class: 'alpha-runbar__queue-close',
                        title: '关闭',
                        onClick: onToggleQueue,
                    }, [iconClose()]),
                ]),
                h('div', { class: 'alpha-runbar__queue-stats' }, [
                    h('div', { class: 'alpha-runbar__queue-stat' }, [
                        h('span', { class: 'alpha-runbar__queue-dot alpha-runbar__queue-dot--running' }, ''),
                        '运行 ' + qs.running,
                    ]),
                    h('div', { class: 'alpha-runbar__queue-stat' }, [
                        h('span', { class: 'alpha-runbar__queue-dot alpha-runbar__queue-dot--pending' }, ''),
                        '排队 ' + qs.pending,
                    ]),
                    h('div', { class: 'alpha-runbar__queue-stat' }, [
                        h('span', { class: 'alpha-runbar__queue-dot alpha-runbar__queue-dot--completed' }, ''),
                        '完成 ' + qs.completed,
                    ]),
                ]),
                tasks.length > 0
                    ? h('div', { class: 'alpha-runbar__queue-list' }, tasks.map((task, idx) => {
                        const ad = task.alpha_data || {};
                        const cur = ad.current_index || 0;
                        const total = ad.total_count || 0;
                        const pct = total > 0 ? Math.round(cur / total * 100) : 0;
                        return h('div', { key: idx, class: 'alpha-runbar__queue-item' }, [
                            h('span', { class: 'alpha-runbar__queue-status alpha-runbar__queue-status--' + (task.status || 'pending') },
                                task.status === 'running' ? '运行' : task.status === 'pending' ? '排队' : task.status),
                            h('span', { class: 'alpha-runbar__queue-name' }, task.task_id || '任务-' + (idx + 1)),
                            h('div', { class: 'alpha-runbar__queue-progress' }, [
                                h('div', { class: 'alpha-runbar__queue-progress-fill', style: 'width:' + pct + '%;' }),
                            ]),
                            h('span', { class: 'alpha-runbar__queue-count' }, total > 0 ? cur + '/' + total : ''),
                        ]);
                    }))
                    : h('div', { class: 'alpha-runbar__queue-empty' }, '暂无活动任务'),
            ]);
        }

        function renderQueue() {
            // 移除内联下拉浮层, 改由 QueueDrawer 左抽屉呈现
            // 点击 "0个活动任务" 触发 toggle-queue 事件, 由 CanvasPanel 切换 queuePanelOpen
            const qs = props.queueStats || { running: 0, pending: 0, completed: 0 };
            return h('button', {
                class: ['alpha-runbar__queue', { 'alpha-runbar__queue--open': props.queuePanelOpen }],
                title: '显示/隐藏任务队列',
                'data-testid': 'runbar-queue',
                'data-count': props.taskCount,
                'data-running-count': qs.running,
                'data-pending-count': qs.pending,
                'data-completed-count': qs.completed,
                'data-open': props.queuePanelOpen ? 'true' : 'false',
                onClick: onToggleQueue,
            }, props.taskCount + ' 个活动任务');
        }

        // B01：运行条上的固定 8 状态计数（八枚恒在，零也写出，不省略）
        function renderStatusSummary() {
            const counts = (props.statusCounts || {}) as Record<string, unknown>;
            return h('div', {
                class: 'alpha-runbar__status-summary',
                'data-testid': 'runbar-status-summary',
                title: '画布节点状态（等待/运行/完成/错误/停止/缓存/冻结/绕过）',
            }, NODE_GRAPH_STATUS.map((status) => {
                const n = Number(counts[status] || 0) || 0;
                return h('span', {
                    class: 'alpha-runbar__status-chip',
                    'data-status': status,
                    'data-count': String(n),
                    title: `状态：${status} · ${n} 个节点`,
                }, [`${status} ${n}`]);
            }));
        }

        return () => {
            // 吸附态(snapped) 作为顶部工作区右侧内联面板; 浮动态为 fixed 自由拖动
            const style = snapped.value ? {
                position: 'relative',
                zIndex: 100,
            } : {
                position: 'fixed',
                left: (props.position?.x || 100) + 'px',
                top: (props.position?.y || 100) + 'px',
                zIndex: 1001,
            };

            return h('div', {
                class: ['alpha-runbar', { 'alpha-runbar--floating': !snapped.value, 'alpha-runbar--docked': snapped.value }],
                'data-testid': 'runbar',
                'data-running': props.isRunning ? 'true' : 'false',
                'data-paused': props.isPaused ? 'true' : 'false',
                'data-mode': props.runMode,
                'data-task-count': props.taskCount,
                style,
            }, [
                // 6 点拖动柄 (始终显示, 拖到顶部自动吸附)
                renderGrip(),
                renderBatchBadge(),
                renderRunGroup(),
                renderStatusSummary(),
                renderStepGroup(),
                renderCancel(),
                renderQueue(),
                // 禁用原因必须"看得见"（title 只有悬停才出现，不算可读）
                props.disabledReason
                    ? h('span', { class: 'alpha-runbar__why', 'data-testid': 'runbar-disabled-reason', title: props.disabledReason }, props.disabledReason)
                    : null,
                // 点击外部关闭菜单
                showMenu.value ? h('div', {
                    class: 'alpha-runbar__overlay',
                    onClick: () => { showMenu.value = false; },
                }) : null,
                // 任务队列下拉浮层 (runbar 正下方展开, 替代原左侧抽屉)
                h(QueueDrawer, {
                    open: props.queuePanelOpen,
                    initialTab: props.queueInitialTab,
                    onClose: () => emit('close-queue'),
                }),
            ]);
        };
    },
});
