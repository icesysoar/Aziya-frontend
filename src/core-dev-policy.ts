/**
 * core-dev-policy.ts — 开发态判据的唯一出处（主进程启动主线读这一份）。
 *
 * 背景（2026-12-30 装机版白屏实证）：用户级环境变量里残留 AZIYA_DEV=1 / OPENAZIYA_DEV=1
 * （给 `npm run dev` 传的，本应由启动脚本只递到子进程）。装机版双击 exe 时从用户环境继承到它们，
 * 旧判据只看 env ⇒ 把**已装壳**当成开发态 → 主窗 loadURL 到不存在的 vite dev server
 * （dev server 地址，端口真源见 vite.config.ts / src/dev-url.ts）→ 页面空白、连 index.html 的启动骨架与 10s 看门狗都没机会跑，
 * 窗口 720×420 永久白屏。
 *
 * 铁律：装机档（跑在 app.asar 里且不是 `electron .` 默认 App）**一律**加载内置 dist，
 * 忽略开发态环境变量；只有非装机档（`electron .` / `npm run dev` 等）才认这两个开关。
 * 被忽略时返回 ignoredPackagedEnv=true，调用方负责打一行显式警告（出声，不静默）。
 */
export interface DevModeEnv {
  AZIYA_DEV?: string
  OPENAZIYA_DEV?: string
}

export interface DevModeDecision {
  /** 是否走开发态（loadURL 到 dev server） */
  dev: boolean
  /** 装机档收到了开发态开关并被忽略（调用方应打警告） */
  ignoredPackagedEnv: boolean
  reason: string
}

export function resolveDevMode(env: DevModeEnv, isPackaged: boolean): DevModeDecision {
  const requested = env.AZIYA_DEV === '1' || env.OPENAZIYA_DEV === '1'
  if (!requested) {
    return { dev: false, ignoredPackagedEnv: false, reason: '未要求开发态：加载内置 dist' }
  }
  if (isPackaged) {
    return {
      dev: false,
      ignoredPackagedEnv: true,
      reason:
        '装机态忽略开发态环境变量 AZIYA_DEV/OPENAZIYA_DEV（用户级残留会把已装壳指到不存在的 dev server → 白屏）；已装壳一律加载内置 dist',
    }
  }
  return { dev: true, ignoredPackagedEnv: false, reason: '开发态（非装机档）+ AZIYA_DEV/OPENAZIYA_DEV=1' }
}
