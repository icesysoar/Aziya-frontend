# 模板：从零到能跑

这份目录是**合规骨架**，本身就能被装载（复制出去、改个名就能跑通一轮）。
下划线开头的 `_template` 不参与包扫描，所以它留在这里不会变成一只"包"。

> **外观不用你管**：节点形状、旗标、颜色、端口摆位与出线角度、连线样式、尺寸度量、高分屏与主题配色，全部由壳统一发放（见 `PACKAGE-CONTRACT.md` §12）。你只写图标 key、名称、参数、端口名与类型、业务逻辑；**不要写死颜色、自造 CSS 变量或自带 `.css`**（DS-01/02/03 判红）。

## 五步

```text
1. 复制        _template/my-node  →  <安装目录>\node-packages\你的包名
2. 改名单      package.json: id 改成「你的包名」（必须与目录名逐字一致）
3. 改类型      package.json: types 改成你的节点类型（建议 <域>.<动作>，全局唯一）
4. 改图        workflows/my-hello.json: nodes[].type 全部换成你的 types；page 改全局唯一
5. 自检        重启应用 → 看节点目录里有没有你的节点；registry.json 里 state 是不是 active
```

## 改的时候别踩这几条

| 坑 | 后果 |
|---|---|
| `id` 与目录名不一致 | R5 判红，包不装载 |
| `workflows` 为空 / 文件不存在 | R1 判红 |
| 工作流里写了别的包的 `type` | R1 判红（删包后会留悬空节点） |
| 删掉 `PACKAGE-CONTRACT.md` | R7 判红（规则必须随包走） |
| `import` 了 `../../src/...` 或 `https://` | R2 判红 |
| 包里留了 `index.mjs.bak` | R4 判红 |
| 写死 `2026-11-21` 这种日期默认值 | 明年默认值就是错的，用运行时算 |
| 写死 `#RRGGBB` / `rgb()` 颜色 | DS-01 判红（颜色只走壳 token，省略让壳派生） |
| 自带 `.css` 样式文件 | DS-02 判红（外观排版归壳） |
| 自定义 `--xxx` CSS 变量 | DS-03 判红（只准消费壳的 `var(--an-*)`） |
| 在 `registerNode` 里写 shape / flags / 端口坐标角度 | R8 判红（外观全归壳） |

## 外观红线自检清单（发包前逐条过）

| 红线 | 禁止 | 正确做法 |
|---|---|---|
| DS-01 | 裸色值（`#RRGGBB` / `rgb()` / 命名色） | 只消费 `var(--an-*)`；颜色跟主题由壳决定，省略让壳按类型派生 |
| DS-02 | 自带 `.css` / `<style>` 内嵌样式 | 外观归壳皮肤；包只声明业务积木，不注入样式 |
| DS-03 | 自定义 CSS 变量（含 `--an-*` 壳前缀定义） | 只准消费 `var(--an-*)`，定义权唯一归壳 |
| R13 | 板内自绘参数控件 / 复刻壳控件类名 | 走 `ctx.controls.*` 工厂；新型用 `ctx.registerWidget('<包>.<名>')` |

```bash
npm run check:appearance -- --pkg=node-packages/你的包名   # 单包红线 + 六类欠债棘轮，0 违例才绿
npm run gate:aziya -- --pkg=node-packages/你的包名          # 全量判据 + 包契约 + 外观防再生
```

## 想看自己错在哪

- 装机态：`<安装目录>\node-packages\registry.json` → 找到你的包 → `state` 与 `blockedBy`
- 源码仓库：`npm run check:package -- <包目录>` → 逐条列红
- 外观红线：`npm run check:appearance -- --pkg=<包目录>` → 逐条列红线与欠债（T04 棘轮 + T05 DS-03 + T12 防再生）
- 启动日志：`[shell-packages] 阻断 <id>：R? ...`

## 包里该有什么

```text
你的包名\
  package.json             ← 唯一 manifest
  PACKAGE-CONTRACT.md      ← 规则副本（R7）
  index.mjs                ← register(ctx)
  server.mjs               ← 可选，executors
  workflows\*.json         ← 至少一张
  assets\                  ← 可选，被引用才留
  lib\                     ← 可选，包内代码
  node_modules\            ← 可选，包内第三方
```

规则全文在同级 `../PACKAGE-CONTRACT.md`。
