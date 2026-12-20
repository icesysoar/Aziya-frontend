/**
 * llama-runtime.ts — 本地 GGUF 运行时的**落点常量**。
 * ============================================================================
 * 2026-10-30 用户裁定本地推理合并进内置引擎（进程内、零端口、单模型驻留，见 llama-inproc.ts）
 * 之后，拉起 llama-server.exe 的整套槽管理 / 端口分配 / 就绪探测 / 杀进程树已全部撤掉；
 * 这里只留两枚仍被引用的常量：
 *   · `LLAMA_DEFAULT_PORT` —— 旧 8190 那扇的编号（兼容口 `/api/llama/p/8190` 的路径字面量由它而来）；
 *   · `llamaBaseUrl` —— 历史地址拼法，`/api/llama/serve` 的回包仍要给出这个对外基址。
 */

/** 我们自己的那一扇：不与 ComfyUI 8188/8189、也不与用户手起那台 8081 相干 */
export const LLAMA_DEFAULT_PORT = 8190

export function llamaBaseUrl(port: number = LLAMA_DEFAULT_PORT): string {
  return `http://127.0.0.1:${port}`
}

