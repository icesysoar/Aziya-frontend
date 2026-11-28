/**
 * node-packages/common/index.ts — 通用节点包（契约 v1：一节点一文件夹）
 * 住这里的都是「哪个工作流都会用到」的件（分类 = 通用）。第一颗是种子：
 *   用户 2026-10-03：「我们千问 2.1 和视频工作流里都有这个 Seed 节点，但是它们的样式都没有统一。
 *   现在我看的时候，有不同的版本，同样都叫这个名字，但是功能却不一样。我们现在这三个种子节点，
 *   都要合并成统一的一个。」
 * ⇒ 原来三份声明（`minimax-h3/seed`、`krea2r/Seed`、`qwen21r/Seed`）三种表现：前两份有骰子与
 *   三按钮、第三份连板块都没有；「用上次种子」在一处优先取本轮引擎结果、另一处只看全局最后一发。
 *   求值口 2026-10-03 已经收成一份（`seed-core.ts`），但**声明、板块、档位缺省**仍是三份 ——
 *   本包是它们唯一的后继，取的是三者里最好的那一套（取法写在 Board.vue 的文件头）。
 *
 * 类型 id 用英文 `common/seed`（同一次指令：「节点的名字统一都是用英文」），中文名留在显示位。
 * 注册纪律与全仓一致：一切注册走 `scope.effect(disposer)`，卸载即级联清干净。
 */
import type { BoardCapability } from '../../src/node-capability.ts'
import { registerNodeCapability } from '../../src/node-capability.ts'
import { registerUsageRenderer } from '../../src/core-capability-renderers.ts'
import Board from './Board.vue'
// 求值与登记那一份实现住在 seed-core.ts —— 浏览器侧只是换个形状调它，不另写一遍语义
import { seedPorts } from './executor.ts'

const capability: BoardCapability = {
  type: 'common/seed',
  canvas: {
    title: '种子 (Seed)',
    icon: 'sparkles',
    // 2026-10-07 用户：「最终，这 3 个通用的应该要归入 ComfyUI 官方节点里面」⇒「通用」这一档退役，
    // 全仓只剩一档（与 comfyui-nodes 的 `COMFYUI_CATEGORY` 同值；这里不 import 那个常量，
    // 包之间不为一个字符串拉一条依赖边 —— 同值由镜像锁 ②o 那条全仓判据钉住）。
    // 诚实边界：这颗对应的是 ComfyUI 生态里的 `Seed (rgthree)`，不是 core 自带 ——
    // 分类名是他定的那一档，描述里那句「rgthree 同款」就是为此留着，别删。
    category: 'ComfyUI 官方节点',
    color: '#8E5BD9',
    description:
      '## 用途\n随机种子件（ComfyUI 的 Seed (rgthree) 同款）：把这一轮实际用的种子交给下游的采样器 / 噪声口。\n所有工作流共用这一颗，不再各包各写一份。\n\n' +
      '## 参数\n- `seed`：种子数值（0 ~ 2^50）。板块上的 🎲 立即换一个数。\n' +
      '- `control`：队列执行后怎么办 —— 随机 / 递增 / 递减 / 固定。**没填这一格时按「随机」**（那是本契约声明的缺省档，板块上的下拉显示的就是它）。\n\n' +
      '## 端口接线\n- `SEED`（出）：这一轮**实际算出**的种子。求值即登记，所以编译进图的、界面显示的、\n  「用上次种子」回填的是同一个数 —— 三处各算一次就会出三个数。\n\n' +
      '## 提交时变成什么\n复刻页（1:1 对照）原样编译成 ComfyUI 的 `Seed (rgthree)`：只交 `seed` 一格，\n' +
      '`control` 是我们前端的档位（对方后端没有这个输入），提交前剥掉。折叠版页面则由主节点把它折进自己的 prompt。',
    widgets: {
      seed: ['INT', { widget_type: 'int', default: 0, min: 0, max: 1125899906842624 }],
      control: [['randomize', 'increment', 'decrement', 'fixed'], { widget_type: 'combo', default: 'randomize' }],
    },
    ports: {
      input: {
        // 两个控件同时是**可连的输入口**（与 media-io 那颗同一口径）：ComfyUI 允许把控件转成口，
        // 声明成口而不是只留控件，「连线值优先」那条逻辑才是真的 —— 否则画布上连进来的线会被静默忽略。
        seed: { type: 'INT', zone: 'top' },
        control: { type: 'STRING', zone: 'top' },
      },
      output: {
        SEED: { type: 'INT', zone: 'bottom' },
      },
    },
  },
  app: {
    panel: {
      title: '种子设置',
      fields: [
        { key: 'seed', label: '随机种', kind: 'number' },
        { key: 'control', label: '队列执行后', kind: 'select' },
      ],
    },
  },
  usage: {
    block: 'common/seed',
    layout: { sizeKey: 'card', dims: ['w', 'h'], zone: 'main', strategy: 'auto' },
  },
  data: {
    defaults: { seed: 0, control: 'randomize' },
  },
  // 浏览器侧执行语义：registerNodeCapability 在注册当刻联动 setNodeExecutor，所以这个字段
  // 必须在 capability 字面量里就带着（写在 apply 里赋值就晚了）。没有它，画布上整图跑时
  // 这一颗交不出值，下游采样器就回落到它自己的缺省种子 —— 那正是「随机档其实没随机」。
  executor: (inputs: Record<string, unknown>, wv: Record<string, unknown>, ctx: unknown) =>
    seedPorts(wv, (ctx as { __currentNode?: { id?: unknown } } | undefined)?.__currentNode?.id, (ctx as { log?: (...a: unknown[]) => void } | undefined)?.log, inputs),
}

/** 包 id = 文件夹名（`common`），**不是**类型 id（unload / 禁用清单 / manifest 都按包 id 走） */
export const id = 'common'
/** 依赖声明不带类型标注 —— 门禁 R7 靠 `export const inject = [...]` 这条字面量解析依赖 */
export const inject = []
export const manifest = { id, version: '1.0.0', inject, runtime: ['browser'], types: ['common/seed'] }
export const invariant = (): { ok: boolean; errors: string[] } => ({
  ok: true,
  errors: ['No runtime invariant: common/seed 暂无运行期不变量（求值口径的锁在 seed-one-implementation.test.ts）'],
})

export function apply(scope: { effect(fn: unknown): () => void }): void {
  scope.effect(registerNodeCapability(capability))
  scope.effect(registerUsageRenderer('common/seed', Board))
}

export { capability }
export default Board
