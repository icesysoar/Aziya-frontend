# 壳控件资产目录（control-assets）

> 唯一代码目录：`src/control-assets.ts` 的 `CONTROL_ASSET_CATALOG`（`as const`，可被测试/脚本直接引用）。
> 规则：**新增控件只能从目录装配，不新写样式**；颜色/圆角/内衬/间隙/字体全部消费既有 `--an-*` / `--an-control-*` token，不写死颜色与 px 档。

## 1. 资产登记表

| 资产 id | 中文名 | 唯一实现出处（`source`） | 根类 / 标记（`rootClass` / `data-control-asset`） | 插槽（`slots`） | 变体（`variants`） |
| --- | --- | --- | --- | --- | --- |
| `searchBar` | 搜索栏 | `node-packages/tool/core/tool-searchbar.ts#AnSearch` | `alpha-search alpha-select-pop__search an-control-search` / `search` | 无（叶资产：放大镜 + 输入 + 有值时 × 清除钮，全由 AnSearch 产出） | `plain` |
| `dropdownPanel` | 下拉面板容器 | `src/control-assets.ts#dropdownPanelAsset` → `src/node-select-menu.ts#createMenuShell`（`AnMenuPop`） | `alpha-select-pop an-menu-pop an-control-panel` / `dropdown-panel` | `header`、`tabs`、`search`、`default`（列表行）、`footer` | `plain`、`searchable` |
| `menuShell` | 浮层容器壳 | `src/node-select-menu.ts#createMenuShell` | `alpha-select-pop an-menu-pop` / — | `default` | `popover`、`select`、`menu`（`kind`） |
| `button` | 壳按钮 | `src/shell-package-runtime.ts#shellControls.button` | `azb__btn an-control-btn` / — | `default`（children 或 label） | `default`、`primary`、`ghost`、`icon`、`danger` |
| `outputWindow` | 输出窗口 | `src/shell-package-runtime.ts#shellControls.output` | `log-block-node an-control-output` / — | `header`、`body` | `default`、`empty` |

取条目：`controlAsset('searchBar')` / `controlAsset('dropdownPanel')`（未知 id 运行期返回 `undefined`）。

## 2. 组合公式

```
可搜索下拉 = 下拉控件（AnSelect / ProviderModelSelect 等宿主）
           + 搜索栏资产（searchBarAsset，落 dropdownPanel 的 `search` 顶部插槽）
           + 下拉面板资产（dropdownPanelAsset：createMenuShell + an-control-panel 容器）
           + 列表行（selectMenuChildren({ filterable: false, ... })）
```

- `searchBarAsset(opts)`：渲染 `AnSearch`，attrs（`class/style/onKeydown/onMousedown/data-*`）落到 AnSearch 根，根自动带 `data-control-asset="search"`。
  - 选项：`value`、`placeholder`、`onInput(value)`、`onKeydown`、`onMousedown`、`disabled`、`clearable`、`ariaLabel`、`class`、`style`、`autoFocus`、`inputRef`。
  - 类名沿用 `.alpha-select-pop__search` / `.alpha-select-pop__search-icon` / `.alpha-select-pop__search-input`（AnSearch 本体已挂），宿主只传自己的 `class`（如 `an-select__search`）。
- `dropdownPanelAsset(opts)`：`open` 缺省 `false` → 返回 `null`；`open: true` 时经 `createMenuShell` 渲染，根带 `alpha-select-pop an-menu-pop an-control-panel` + 宿主 `class` + `data-control-asset="dropdown-panel"` + `data-shell-control="popover"`。
  - 选项：`open`、`class`、`style`（定位/尺寸，与壳 token 几何合并，用户优先）、`role/ariaLabel/title/kind`、`onClose/onKeydown/onMousedown/onClick/onContextmenu`、`ignore`（外部触发器不算「点外部」）、`panelRef`、`tabs`（`SelectMenuTabs`，与 `selectMenuChildren` 共用 `selectMenuTabsNode`）、`search`（顶部 `searchBarAsset`）、`header`、`children`（默认插槽 = 列表行）、`footer`。
  - 渲染顺序：`header → tabs → search → children → footer`。
  - 关闭语义（外点 `pointerdown`、Esc `preventDefault`）由 `AnMenuPop` 提供，宿主不得再挂 `document.addEventListener('click'/'keydown'/'pointerdown')` 关闭监听。
- `searchableDropdown(opts)`：`dropdownPanelAsset` 的薄组合入口（`searchable` 缺省 `true` → 自动在顶部插槽放 `searchBarAsset`；`false` 退回 `plain` 面板），不重复任何样式。
- `selectMenuChildren(o)`（`src/node-select-menu.ts`）仍可独立使用：`filterable: true` 时搜索行委托 `searchBarAsset`（本文件不再有 `h('input'` / 放大镜实现）；由面板顶部插槽提供搜索时传 `filterable: false`，避免重复渲染。
- 常量 `MENU_SEARCH_H`（`30`）、`MENU_FILTER_MIN`（`5`）、`MENU_GROUP_H`（`22`）继续从 `src/node-select-menu.ts` 导出，估高与准入判据不变。

## 3. 当前宿主落点（真实复用）

| 宿主 | 文件 | 面板资产 | 搜索栏资产 |
| --- | --- | --- | --- |
| `AnSelect` | `src/node-select.ts` | `dropdownPanelAsset({ open: true, class: 'an-select__menu', ignore: () => rootRef.value, ... })` | 面板 `search` 插槽（`class: 'an-select__search'`） |
| `ProviderModelSelect` | `node-packages/llm/core/llm-model-select.ts` | `dropdownPanelAsset({ open: true, class: 'provider-model-select__menu', ignore: () => rootRef.value, panelRef, ... })` | 面板 `search` 插槽（`class: 'provider-model-select__search'`） |

两处仍保留 Teleport、`menuAnchorStyle` 定位、`style`、旧根类名（`an-select__menu` / `provider-model-select__menu` + `alpha-select-pop` + `an-menu-pop`）与各自筛选/选中/tabs/cursor 状态；文档级关闭监听已删除，统一交给 `AnMenuPop`。`ProviderModelSelect` 唯一保留的 `h('input'` 是触发器（可编辑 combo 的值本身，`alpha-widget--text`），不是菜单搜索行。

## 4. 验收与证据

- 单测：`src/control-assets.test.ts`（目录登记、搜索栏/面板资产行为、三宿主静态扫描 + 两宿主真实挂载）。
- 既有壳测试：`src/node-select-menu-shell.test.ts`、`src/shell-package-openings.test.ts`。
- 自检命令：`ESBUILD_BINARY_PATH="$TEMP/esbuild-0.21.5.exe" node src/dev-vitest-run.ts node-select-menu-shell control-assets shell-package-openings`、`npm run typecheck`、`npm run check:package -- node-packages/llm`；证据存 `.scratch/verify-aziya/123406-assets-ui/01-s1-*`。
