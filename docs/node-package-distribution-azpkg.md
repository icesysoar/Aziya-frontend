# 节点包分发与安装标准（.azpkg）——详细设计

## Context（为什么做）

节点包目前唯一的投放方式是开发机 CLI（`src/sys-deploy-payload.ts`，cpSync 复制目录）。普通用户拿到包没有任何导入入口：面板只有 rescan/启用禁用，后端路由只有 state/contract/usage/file，没有"安装/删除"。外部开发者没有打包规范。本轮把「分发格式 → 打包 → 导入 → 卸载」四件事定成标准并实现。

---

## 一、分发格式定义（.azpkg）

**容器**：ZIP（Windows 自带 `tar.exe`/bsdtar 读写，零新依赖）。
**内部结构**：包内容位于压缩包**根层**（不套目录）：

```
<id>-<version>.azpkg
├── PACKAGE-CONTRACT.md      ← 规则⑦，必带
├── package.json             ← specVersion: 2，真相源
├── index.mjs                ← register(ctx) 入口
├── server.mjs               ← 可选（executors + invoke）
├── nodes/  board/  lib/     ← 定义/视图/私有代码（按需）
├── workflows/*.json         ← 规则①预设工作流，必带
└── assets/                  ← 包内静态资源（按需）
```

**文件名**：`<manifest.id>-<version>.azpkg`，如 `kb-docs-1.4.2.azpkg`。
**排除**：`.git/`、`.tmp/`、`*.log`、`.DS_Store`、`Thumbs.db`。
**落点**：`<安装目录>/node-packages/<manifest.id>/`（目录名=manifest.id，既有规则）。
**导入闸**：与手动放置完全同一套——`checkShellPackageManifest` + `checkPackageContract`（R1–R7），不合规不落盘。

## 二、开发者全流程（从零到分享）

```
① cp -r node-packages/_template/my-node my-package      # 骨架
② 改 package.json（id/版本/types/permissions）+ 写节点/板/预设工作流
③ npm run check:package -- my-package                    # 本地自检（R1–R7）
④ npm run pack:package -- my-package                     # 产出 my-package-0.1.0.azpkg
⑤ 把 .azpkg 发给别人（微信/网盘/邮件，就是一个文件）
⑥ 对方：节点包面板 →「导入 .azpkg」→ 选文件 → 自动校验落盘 → 面板点启用
   （或兜底：把 .azpkg 当 zip 解压出根层文件，放到 node-packages/<id>/，重启应用）
⑦ 升级：改 version → 重跑 ③④ → 对方再导入一次（面板提示升级，确认覆盖）
```

## 三、各层接口形状

### 3.1 打包 CLI `npm run pack:package`（新文件 `src/sys-pack-package.ts`）

```
用法：npm run pack:package -- <包目录> [--out=<输出目录>] [--force]
缺省 --out = 包目录所在父目录
```

执行序与输出样例：
```
$ npm run pack:package -- node-packages/kb-docs
[pack] 校验 package.json … OK（id=kb-docs v1.4.2, types=7）
[pack] 契约 R1–R7 … OK
[pack] tar -a -c -f kb-docs-1.4.2.azpkg（排除 .git/.tmp/*.log/.DS_Store/Thumbs.db）
[pack] 完成：F:\...\kb-docs-1.4.2.azpkg（128.4 KB）
```
校验失败样例（退出码 1，不产文件）：
```
[pack] 契约校验失败（R3）：package.json 缺 permissions 声明 —— 打包中止
```
`--force` 只跳过「输出文件已存在」的拦截，**永不跳过契约闸**。

### 3.2 主进程 pick-file IPC

| 项 | 形状 |
|---|---|
| 通道 | `dialog:pick-file`（与既有 `dialog:pick-directory` 并排，[sys-electron-main.ts ~L1049](f:\临时\Aziya_frontend\src\sys-electron-main.ts)） |
| preload | `pickFile(opts?: { title?: string; filters?: { name: string; extensions: string[] }[] })` → `{ path: string } \| null`（取消=null；[sys-preload.ts ~L84](f:\临时\Aziya_frontend\src\sys-preload.ts)） |
| 调用处 | 面板传 `filters: [{ name: 'Aziya 节点包', extensions: ['azpkg'] }]` |

### 3.3 后端路由（[sys-server.ts](f:\临时\Aziya_frontend\src\sys-server.ts)，挨着既有 node-packages 路由块）

**`POST /api/node-packages/import`**，body `{ file: string, force?: boolean }`：

```
200 { ok: true, id, version, files: N, workflows: M }      ← 成功（已物化工作流+registry）
200 { ok: false, needsForce: true, id, oldVersion, newVersion }  ← 同 id 已存在且未带 force
400 { ok: false, error: "只接受 .azpkg 文件" }
400 { ok: false, error: "<契约错误清单…>" }                ← manifest/契约闸拦截，未落盘
500 { ok: false, error: "tar 解压失败: …" }
```
内部步骤：①后缀+路径校验（只接受 `.azpkg` 结尾的真实文件路径）→ ②解压到 `<os.tmpdir>/azpkg-import-<ts>/` → ③跑 manifest+契约校验 → ④目标 `<包根>/<manifest.id>` 冲突检测 → ⑤落盘（先删旧再 cpSync）→ ⑥删临时目录 → ⑦调 bootstrap 物化工作流 + 重建 registry.json。**任何一步失败都不留半截目录**（落盘前失败=零副作用；落盘失败=清理目标目录后报错）。

**`DELETE /api/node-packages/<slug>`**：
```
200 { ok: true, id, removedData: true }     ← 目录+package-data/<id>/ 都删了
400 { ok: false, error: "slug 不在包根里" } ← resolveUnder 挡穿越
```
附带：从 `settings/node-packages.json` 的 opened/seen 摘除该 id；重建 registry.json。正在装载中的包：卸载后由面板触发 `__aziyaRescanPackages` 走完整 rescan（卸载→扫盘→交表→装配），运行态自动断开。

### 3.4 面板交互（[ui-NodePackagesPanel.vue](f:\临时\Aziya_frontend\src\ui-NodePackagesPanel.vue)）

- 工具条右侧加「导入 .azpkg」按钮（与 ⟳ 并排）：
  - 点击 → `pickFile` → 取消则静默返回
  - 导入中：按钮转 loading 文案「正在校验…」
  - 返回 `needsForce` → `askConfirm`（destructive）：「kb-docs 已装 1.4.1，导入将覆盖为 1.4.2（工作流与设置保留）。确定覆盖？」→ 确认带 `force:true` 重发
  - 成功 → logNotice(`已导入节点包 kb-docs v1.4.2（7 类节点，2 张预设工作流）`) + 自动 rescan
  - 契约拦截 → logNotice(error) 展示错误清单
- 每个「盘上包」行加「卸载」按钮（与启用/禁用同排）：`askConfirm`（destructive，文案「卸载 kb-docs 将删除其节点、预设工作流与私有数据 package-data/kb-docs，不可恢复」）→ DELETE → rescan

### 3.5 契约文档

[PACKAGE-CONTRACT.md](f:\临时\Aziya_frontend\node-packages\PACKAGE-CONTRACT.md) 新增「分发」一节（上面第一、二节内容浓缩成 10 行）+ `_template/my-node/PACKAGE-CONTRACT.md` 副本逐字节同步（测试闸管）；[README.md](f:\临时\Aziya_frontend\README.md) 开发者段补打包命令一行。

## 四、边界情况清单

| 场景 | 行为 |
|---|---|
| zip 根层套了一层目录（`kb-docs/package.json`） | 导入时检测：manifest 不在根层 → 自动下钻一层找 package.json（宽容处理） |
| 包目录名 ≠ manifest.id | 以 manifest.id 为准落盘（不信任压缩包文件名） |
| 版本回退（新 .azpkg 版本低于已装） | needsForce 提示里写明「将降级 1.4.2 → 1.4.1」，确认才覆盖 |
| .azpkg 内缺 index.mjs / 缺 workflows/ | 契约闸 R1/hasEntry 拦截，错误清单返回 |
| tar.exe 缺失（极老系统） | 500 报「系统缺少 tar.exe」，文档写明 Win10+ |
| dev 态（浏览器 vite 代理） | pickFile IPC 不存在 → 面板按钮降级为提示「请在应用内导入」（dev 可走 pack:package+手动解压） |
| 装机态包根只读（无 W_OK） | launcher 已有 mkdir+W_OK 检查；导入路由预检包根可写，不可写报 500 |
| 导入同 id 正在被使用 | 落盘后 rescan 完整重建装配，运行中的旧实例由 rescan 卸载链断开 |

## 五、验证清单

1. `npm run typecheck`：改动行零新错误；`npm test`：全绿（契约模板同步测试会管文档副本）
2. 打包：对仓内任一合规 v2 包跑 `pack:package` → 得 .azpkg；对一个故意改坏的包 → 打包被拒退出码 1
3. 导入：dev 起后端 → 面板导入刚产的 .azpkg → 节点出现、预设工作流物化、logNotice 提示；再导同版本 → needsForce 弹窗
4. 卸载：面板卸载 → 目录与 package-data/<id> 消失、registry 重建、面板 rescan 后包消失
5. 兜底链路：手动解压 .azpkg 根层文件到 node-packages/<id>/ → 重启 → 照常装载（这条不需要新代码，验证既有路径未被破坏）

## 影响面
新文件 1（`src/sys-pack-package.ts`）；改动 6（sys-electron-main、sys-preload、sys-server、ui-NodePackagesPanel、PACKAGE-CONTRACT.md ×2、README）；不动装载/执行引擎；零新依赖。
