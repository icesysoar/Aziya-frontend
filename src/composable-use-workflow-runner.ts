// runAbortController 是本组私有可变状态 (外部零引用) → 收进本闭包, 不再留在 CanvasPanel；其余状态 (isRunning/runMode/showRunModeMenu/queuePanelOpen/queueDrawerTab) 外部仍在用 → 显式注入；RUN_MODES 常量表以 dep 注入 (不复制, 避免双份真相源)
import type { Ref } from 'vue';
import { executeGraphAuto } from './graph-delegate-route.ts';
import { NodeCookCache } from './node-cook-cache.ts';
import { getNodeCapability } from './node-capability.ts';
// 运行目标的唯一判据（显式选中/工具目标优先，否则认图上出口，都没有跑全图）；子网内部 display 旗 → 对外出口
import { resolveRunTarget, withSubnetDisplayOutputs } from './node-display-flag.ts';
import type { DisplayNodeLike, SubnetOutputPort } from './node-display-flag.ts';
// 内部显示节点的首个出口端口：查节点定义（能力包定义由 getNodeDef 兜底合成）
import { getNodeDef } from './node-registry.ts';
import { currentPageKey } from './wf-workflow-storage.ts';
// 单节点执行委托（第一条窄路径）：Electron 桥存在才启用；localStorage 开关可对照关闭。每次运行现读
import { resolveCanvasNodeDelegate } from './node-delegate.ts';
import { addExecutionLog, applyNodeRuntime, setNodeStatus, resetNodeStatuses, clearTransientStatuses, clearRunFinishStatuses, clearNodeProgress, setNodeProgress, noteNodeOutcome, nodeErrorText, setRunScope } from './core-execution-status.ts';
import { announceFragments, nodeOutcomeStatus } from './core-replica-fragment.ts';
import { logger } from './core-logger.ts';
import { useUiStore } from './ui-store.ts';
// 画布 Ctrl+Enter / 右键「算到这里」与应用壳「运行参数」条共用同一份「用户输入」提交值；没填/没提交 ⇒ undefined，节点按 on_waiting=stop 自己显式报错等待
import { userMessageForRun, inputSeedsForRun } from '../node-packages/task/core/task-user-input-draft.ts';
// 「容器」实例子图执行代理（import 即注册进 NODE_EXECUTORS）—— 画布运行整链；跑进子图容器并经后端统一落库（§1.6 同一份实现）
import '../node-packages/stock/core/core-container-executor.ts';

export interface WorkflowRunnerDeps {
    nodes: Ref<any[]>;
    edges: Ref<any[]>;
    /** 运行中锁按钮 (onKeyDown / 按钮 UI 也要读) */
    isRunning: Ref<boolean>;
    /** 'normal' | 'fast' | 'debug' | 'selected' */
    runMode: Ref<string>;
    /** 运行模式菜单展开态 */
    showRunModeMenu: Ref<boolean>;
    /** N12: 任务队列下拉浮层展开/收起 */
    queuePanelOpen: Ref<boolean>;
    /** N12: 下拉浮层 tab: 'active' | 'failed' */
    queueDrawerTab: Ref<string>;
    setStatus: (msg: string, kind?: string) => void;
    /** 运行模式常量表 [{ value, label, desc }] */
    RUN_MODES: Array<{ value: string; label: string; desc?: string }>;
}

export function useWorkflowRunner(deps: WorkflowRunnerDeps) {
    const {
        nodes, edges, isRunning, runMode, showRunModeMenu,
        queuePanelOpen, queueDrawerTab, setStatus, RUN_MODES,
    } = deps;

    // 画布 executeGraph 取消信号 (本组私有, 外部零引用)
    let runAbortController: AbortController | null = null;
    const cookCache = new NodeCookCache();
    // B1: 运行结果唯一真相源 = ui.executionResults (Board/板块直读)；ComfyUI 运行条已移除，画布侧触发 = 节点右键「算到这里」与 Ctrl+Enter（算到显示旗），共用本 composable 同一个 onRun
    const ui = useUiStore();

    // 内部显示节点的首个出口端口（子网 display 旗 → 派生出口用）：节点定义（能力包/老定义）声明了才有；查不到返回 null（不猜）
    function firstOutputPortOf(inner: DisplayNodeLike): SubnetOutputPort | null {
        const d = (inner.data || {}) as Record<string, unknown>;
        const nodeType = String(d.nodeType || (inner as any).type || '');
        // 内部节点自己也是容器：它的出口就是自己接口段的第一格
        const ownOuts = Array.isArray(d.outputs) ? (d.outputs as Array<Record<string, unknown>>) : [];
        if (d.subgraph && ownOuts.length) {
            const n = String(ownOuts[0]?.name || ownOuts[0]?.id || '');
            if (n) return { name: n, type: String(ownOuts[0]?.type || 'DATA') };
        }
        const def: any = nodeType ? getNodeDef(nodeType) : null;
        if (def) {
            const names: string[] = Array.isArray(def.output_name) ? def.output_name : [];
            const name = names[0] || '';
            if (name) {
                const types = def.output_port_types || {};
                const outArr = Array.isArray(def.output) ? def.output : [];
                return { name, type: String(types[name] || outArr[0] || 'STRING') };
            }
        }
        const capOut = getNodeCapability(nodeType)?.canvas?.ports?.output;
        const capName = capOut ? Object.keys(capOut)[0] : '';
        if (capName) return { name: capName, type: String(capOut?.[capName]?.type || 'STRING') };
        return null;
    }

    // ─── Q1: 运行工作流 (graphToPrompt → /api/prompt) ─────────────────；§1.3: 本地节点批量加/解运行锁 (真源 node.data.locked; 触发画布各节点组件经 computed 响应)
    function setAllNodesLockedLocal(locked: boolean) {
        nodes.value = nodes.value.map(n => {
            const d = n.data || {};
            if (locked !== !!d.locked) return { ...n, data: { ...d, locked }, draggable: !locked };
            return n;
        });
    }

    async function onRun(runOpts?: { targetIds?: string[] }) {
        if (isRunning.value) return;
        if (nodes.value.length === 0) {
            setStatus('画布为空,无法运行', 'error');
            return;
        }
        // S4/N1: 运行范围。'selected' 与「单独输出」都**不再切边** —— 它们交给引擎的是一份；targetIds（目标 ∪ 全部祖先），图本体一字不动；旧实现把跨边界的边整条 filter 掉 ⇒ 选中的那颗拿不到上游值、必填闸当场报「缺少必填；输入端口」；那不是「只跑选中」，那是「把选中孤立起来跑」
        let targetIds: string[] | undefined = runOpts?.targetIds?.length ? runOpts.targetIds : undefined;
        if (!targetIds && runMode.value === 'selected') {
            const sel = nodes.value.filter(n => n.selected).map(n => n.id);
            if (sel.length === 0) {
                setStatus('未选中任何节点', 'error');
                return;
            }
            targetIds = sel;
        }
        // 输出节点（Houdini display flag）：显式目标/选中 > 图上出口 > 跑全图；判据在 node-display-flag 一处，右键/存盘/运行同形
        targetIds = resolveRunTarget(nodes.value, targetIds);
        // G4: 子网/蓝图对外输出由内部点亮 display 旗的节点决定（用户手动拉了出口接口 / 没点旗 ⇒ 原样不动，退回现有出口/运行逻辑）
        // 只在本次运行用的派生节点表上补出口，不改画布 nodes.value、不改文档
        const { nodes: runNodes, applied: subnetApplied } = withSubnetDisplayOutputs(nodes.value, firstOutputPortOf);
        if (subnetApplied.length) {
            logger.info('[CanvasPanel] 子网 display 旗出口:', subnetApplied.map(a => `${a.containerId}→${a.sourceNodeId}.${a.portId}`).join(', '));
        }
        isRunning.value = true;
        // runGraph 未挂载、Ctrl+Enter / 右键「算到这里」走的就是本 composable ⇒ 「运行到哪里亮哪里」在活着的。这里补齐与 runGraph 同一口径的状态回调
        resetNodeStatuses();
        // 用户实拍令「运行时链接的接口会消失、还会卡死不能编辑」⇒ **不再对全部节点加运行锁**；加锁的后果实测过：把手一隐藏，vue-flow 找不到端点 ⇒ 连线飘成悬空的弧；widget 只读 +；draggable=false ⇒ 跑一条十几分钟的链期间整张画布动不了。对照物不是这么干的：ComfyUI 排队跑的时候图照样能改，只有「再点一次 Run」被拦 —— 那一条本来就由 isRunning 管着；（isRunning 闸与 executeGraph 的 signal 都在），不必把整张图画成只读；收尾与取消那两处**保留**解锁调用：它顺手清掉旧版本留在盘上/内存里的假锁
        runAbortController = new AbortController();
        setStatus('执行中... [' + getRunModeLabel(runMode.value) + (targetIds ? ` · 到 ${targetIds.length} 颗为止` : '') + ']', 'info');
        try {
            // 画布运行使用浏览器内 executeGraph（与使用态交互同一执行引擎）；后端旧执行路径已下线（/api/prompt 410），两套引擎行为分叉已消除
            const userMessage = userMessageForRun(nodes.value);
            // 委托开关在解析处生效：同一张图、同一进程里可切换委托/不委托（浏览器无 Electron 桥时为 undefined，原路径不变）
            const nodeDelegate = resolveCanvasNodeDelegate();
            // A04 整图开关：localStorage['aziya.graphDelegate.enabled'] 开且有 Electron 桥且节点类型受控进程可执行 → 应用内部整图执行；否则浏览器路径（同一进程内可切换）
            const { results, logs, errors, order, duration, bypassed, fragments } = await executeGraphAuto(runNodes, edges.value, {
                cookCache,
                targetIds,
                ...(nodeDelegate ? { nodeDelegate } : {}),
                // `用户输入`（影刀复刻四条流程首节点，on_waiting=stop）的提交值从这条口进引擎。
                userMessage,
                // 端口契约（42cf2fe8）：节点只读入端口 INPUT，宿主把同一份值投成；「等价一条上游边」；没提交 ⇒ 不投，节点自己按 on_waiting 显式报等表单
                inputSeeds: inputSeedsForRun(nodes.value, userMessage),
                signal: runAbortController.signal,
                // stream-01 P4: 与 App.runGraph 同一口径 —— 会话级工具状态按当前工作流桶隔离；不再全落 'default'（多张图并发/先后运行时 todo·jobs 互相串）
                sessionId: 'wf:' + currentPageKey(),
                // 2026-12-04 统一标准：节点日志带 page（工作流），日志面板按图筛
                page: currentPageKey(),
                onLog: (msg: string) => logger.info('[Engine]', msg),
                onNodeLog: (entry: any) => addExecutionLog(entry),
                // ②: 逐节点状态高亮（与 App.runGraph 逐字节同口径）。
                onNodeStart: (nodeId: string) => setNodeStatus(nodeId, 'running'),
                // 长任务（一次整图提交 = ComfyUI 那边真的在采样几十秒）自己逐帧上报进度；这条口的意义在于**它带着节点 id**：编译复刻图的键就是画布这颗的 id；于是进度条长在真的在跑的那颗上（ComfyUI 同一件事的做法），而不是全局糊一条；minimax 那族早有此路（③），本笔把它接成引擎的一条通用口而不是各包自己 import；界面状态 —— execution-status 是 vue 的 ref，执行器住后端可达面，拖它进 Node 侧；就是给两侧各造一份真相
                onNodeProgress: (nodeId: string, p: { value: number; max: number } | null) => {
                    // null = 「这一段没有读数了」⇒ 撤条，而不是留一条停在半路的假进度。
                    if (!p) { clearNodeProgress(nodeId); return }
                    setNodeProgress(nodeId, p)
                },
                onNodeDone: (nodeId: string, _t: string, out?: unknown, err?: unknown) => {
                    // 全是「参数回显」的那一颗不涂绿（判据一处 replica-fragment.nodeOutcomeStatus）：用户实拍「全部一起亮而不是跑到哪亮到哪」—— 镜像件 0 秒交回参数、真算它在生成；节点那一次整图提交里，逐颗涂 done 就是整屏同绿。空串 = 回到无状态；等引擎那一帧报到这颗（minimax-h3 的编译键 → 画布 id 映射）再亮
                    noteNodeOutcome(nodeId, out, err);
                    clearNodeProgress(nodeId);
                },
                // 蓝图壳那圈进度环的分母（容器内部本轮跑哪几颗，见 execution-engine 的 onNestedRunOrder）；不传 ⇒ 壳只能按「它自己一颗在跑」画，里面跑了八格屏上也看不出来
                onNestedRunOrder: (containerId: string, ids: string[]) => setRunScope(containerId, ids),
                // 推导只在 core-execution-status 一处（与 App 两条入口共读）
                onNodeRuntime: (nodeId: string, runtime: unknown) => applyNodeRuntime(nodeId, runtime),
            });
            // 那一类「跑了但交回的是自己的参数」必须进**屏幕上看得见**的那份结构化日志 ——；引擎的 onLog 在这一侧只进控制台，而日志面板读的是 executionLogs；（`ui.setPageResults` 那份 logs 按它自己的注释是不覆盖的）
            announceFragments(fragments || [], (message) =>
                addExecutionLog({ nodeId: null, type: 'engine', level: 'warn', message }),
            )
            // B1: 结果上收 ui store (与 App.runGraph 同语义: 写入 + 切使用态)；usage.block 板块 (kb.source/extract/score/compile Board 等) 由此拿到端口输出；限定范围的那一轮走 merge：本轮没执行的节点保留它自己的旧结果，只有被「忽略」的；那些必须从表里删掉 —— 用户明确说了这颗不跑，板块还挂着它上次的输出就是假话
            ui.setPageResults(
                results as unknown as Map<string, Record<string, unknown>>,
                logs, errors, duration,
                { merge: !!targetIds || (bypassed?.length ?? 0) > 0, dropIds: bypassed || [] },
            );
            // 结果回显到「对话终端节点」(与使用态回显语义一致, 单一真相源):；哪个类型是终端、回显哪个端口, 由节点能力包 chat.echoPort 声明 (见 chat-output)
            const echoNode = nodes.value.find(n => (getNodeCapability(n.data?.nodeType || n.type)?.chat as any)?.echoPort);
            if (echoNode) {
                const echoPort = (getNodeCapability(echoNode.data?.nodeType || echoNode.type)?.chat as any).echoPort as string;
                const out = results.get(echoNode.id);
                const text = typeof out?.[echoPort] === 'string' ? out[echoPort] : '';
                if (text) {
                    nodes.value = nodes.value.map(n =>
                        n.id === echoNode.id ? { ...n, data: { ...n.data, lastResult: text } } : n
                    );
                }
            }
            if (runAbortController?.signal.aborted) {
                setStatus('已取消', 'info');
            } else if (errors.length) {
                {
                    // 从前这一句是「执行完成, N 个节点出错」—— 回答不了他问的那句「到底是哪里出问题了」；而报错即中止之后，「完成」两个字更是假话。点名：哪一颗、为什么、后面几颗没跑
                    const first: any = errors[0] || {};
                    const why = String(nodeErrorText.value.get(String(first.nodeId || '')) || first.error || '未知错因').slice(0, 140);
                    const who = String(first.nodeType || first.nodeId || '某颗节点');
                    const notRun = Math.max(0, (order?.length || 0) - (results?.size || 0));
                    setStatus(`执行在「${who}」中止：${why}${notRun ? `（后面 ${notRun} 颗未执行）` : ''}`, 'error');
                }
            } else {
                setStatus(`执行完成 (${order.length} 节点, ${duration.toFixed(1)}ms)`, 'success');
            }
            // 只记摘要：整包 results 里是原始事件（数千条）+ 全图输出，JSON.stringify 一遍就是每轮数百 ms 的主线程开销
            const resultSummary = Object.fromEntries(
                [...results.entries()].map(([id, out]) => [id, out && typeof out === 'object' ? Object.keys(out).join(',') : typeof out]),
            );
            logger.info('[CanvasPanel] 执行结果:', { nodes: resultSummary, errorCount: errors.length, duration });
        } catch (e: any) {
            if (runAbortController?.signal.aborted) {
                setStatus('已取消', 'info');
            } else {
                setStatus('运行失败: ' + (e.message || e), 'error');
                logger.error('[CanvasPanel] 运行失败:', e);
            }
        } finally {
            isRunning.value = false;
            runAbortController = null;
            setAllNodesLockedLocal(false);
            // 只亮了一部分」⇒ done 是「这一轮真跑完了哪几颗」的终点读数，必须留下（下一轮开头；resetNodeStatuses 自己清，不会跨轮累积）。running 与进度照旧清，error 从来不清
            clearRunFinishStatuses();
        }
    }

    function getRunModeLabel(value: string) {
        return RUN_MODES.find(m => m.value === value)?.label || '正常执行';
    }

    function onRunModeChange(mode: string) {
        runMode.value = mode;
        showRunModeMenu.value = false;
        logger.info('[CanvasPanel] 运行模式切换:', mode);
    }

    function onCancelRun() {
        // 取消运行；真正中断浏览器内 executeGraph (AbortSignal 透传 LLM fetch), 不再只是置标志
        if (runAbortController) runAbortController.abort();
        // 立即解锁 (executeGraph 检测到 aborted 会 break, 这里即时释放运行锁)
        isRunning.value = false;
        setAllNodesLockedLocal(false);
        setStatus('已取消', 'info');
        logger.info('[CanvasPanel] 取消运行');
    }

    return {
        setAllNodesLockedLocal,
        onRun,
        getRunModeLabel,
        onRunModeChange,
        onCancelRun,
    };
}
