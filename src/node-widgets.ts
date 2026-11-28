// @ts-nocheck
// platform-09: JS→TS 迁移期标注（原 .js，类型化随后续卡渐进补齐）
// workflow-engine/widgets.ts — **转发层**（：控件本体搬进 src/ui/controls/，一型一个文件）
// ============================================================================
// 为什么这个文件还留着、而不是把所有 import 改掉：
//  ① 它被 Node 侧链路（node-registry → 这里）加载，那份链路上的引用点散在门脚本与镜像锁里，
//     一次改完的失败面比"留一行转发"大得多；
//  ② 转发是**只读兼容**，不是第二条真相源 —— 本体只有一处（下面这些文件），
//     `ui-registry` 那道闸会钉住"这里不许再出现任何控件实现"。
// 新代码请从 `src/ui/registry.ts` 取件，不要直接 import 具体控件文件，也不要 import 这里。
// ============================================================================

export { MENU_FILTER_MIN, MENU_SEARCH_H, MENU_GROUP_H, selectMenuChildren } from './node-select-menu.ts'
export type { SelectMenuItem } from './node-select-menu.ts'
export { ProviderModelSelect } from '../node-packages/llm/core/llm-model-select.ts'
export { AnSelect } from './node-select.ts'
export { AnSlider } from './node-slider.ts'
export { AnNumberStepper } from './node-number.ts'
export { AnToggle } from './node-toggle.ts'
export { AnTextInput } from './node-text-input.ts'
export { AnTextarea } from './node-text-area.ts'
export { AnColor } from './node-color-picker.ts'
export { AnFile } from './core-file-picker.ts'
export { AnSearch } from '../node-packages/tool/core/tool-searchbar.ts'
