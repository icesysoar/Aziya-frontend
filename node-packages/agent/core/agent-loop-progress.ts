/**
 * agent-loop-progress.ts — 回合节奏与"这一轮到底有没有带来新东西"的纯判据（2026-11-21 从 runAgentLoop 抽出）。
 * 为什么值得单独一块：这一段以前和"模型怎么调、工具怎么派、消息怎么拼"挤在 792 行的同一个函数里，
 * 想验"重复读同一页算不算进展"必须跑一整条 LLM 回合。抽出来之后它能被单测直接喂样本（零 I/O、零时钟、不起模型）。
 * 判据本体没改：只认"新签名"或"同签名但结果变了"；失败的调用不算；idleLimit=0 = 关闭续跑（旧行为）。
 */

const SEP = String.fromCharCode(0); // 分节符。不许改用空格：参数里本来就有空格，
// 用空格当分节符会把 ("read","x y") 与 ("read x","y") 撞成同一个签名 —— 那是判据被改坏，不是样式问题。

export interface LoopBudgets {
  baseTurnBudget: number;
  absoluteMaxTurns: number;
  maxTurns: number;   // min(base, absolute) —— 续段时会被上层按轮抬高，所以这里只是初值
  idleLimit: number;  // 0 = 关闭进展续跑
  tokenFuse: number;  // 0 = 不限
}

export function parseLoopBudgets(o: {
  maxTurns?: number;
  absoluteMaxTurns?: number;
  maxTotalTokens?: number;
  progressExtension?: false | { idleTurns?: number };
}): LoopBudgets {
  const base = Math.max(1, Number(o.maxTurns) || 8);
  const absolute = Math.max(1, Math.round(Number(o.absoluteMaxTurns) || 200));
  const idleLimit = o.progressExtension === false ? 0 : Math.max(1, Math.round(Number((o.progressExtension || {}).idleTurns) || 3));
  const tokenFuse = o.maxTotalTokens === undefined ? 12_000_000 : Math.max(0, Number(o.maxTotalTokens) || 0);
  return { baseTurnBudget: base, absoluteMaxTurns: absolute, maxTurns: Math.min(base, absolute), idleLimit, tokenFuse };
}

export function callSignature(name: string, args: unknown): string {
  const argsText = typeof args === 'string' ? args : JSON.stringify(args ?? null);
  return `${String(name || '')}${SEP}${argsText}`;
}

/** 这一轮有没有新东西：只认两样 —— 新签名，或同签名但结果变了。 */
export function turnProgress(
  seen: Map<string, string>,
  entries: Array<{ name?: string; content?: unknown; isError?: boolean } | undefined>,
  calls: Array<{ function?: { name?: string; arguments?: unknown } } | undefined>,
): boolean {
  let productive = false;
  for (let i = 0; i < entries.length; i++) {
    const r = entries[i];
    if (!r || r.isError) continue;
    const fn = (calls[i]?.function || {}) as { name?: string; arguments?: unknown };
    const sig = callSignature(fn.name || r.name || '', fn.arguments);
    const text = String(r.content ?? '');
    const prev = seen.get(sig);
    if (prev === undefined || prev !== text) productive = true;
    seen.set(sig, text);
  }
  return productive;
}

export function nextIdleTurns(idle: number, productive: boolean, idleLimit: number): number {
  if (idleLimit <= 0) return idle;
  return productive ? 0 : idle + 1;
}

export function addTokens(total: number, usage: unknown): number {
  const u = usage as { prompt_tokens?: number; completion_tokens?: number; input_tokens?: number; output_tokens?: number } | null;
  if (!u) return total;
  return total + Number(u.prompt_tokens ?? u.input_tokens ?? 0) + Number(u.completion_tokens ?? u.output_tokens ?? 0);
}

export function tokenFuseHit(total: number, fuse: number): boolean {
  return fuse > 0 && total >= fuse;
}
