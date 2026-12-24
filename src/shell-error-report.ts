/**
 * 两级报错共用的「具体信息 + 一键复制给 Agent」诊断文本。
 *
 * 节点级报错（节点加载失败 / 执行失败 / 运行失败）与全局级报错（启动失败黑屏红字 /
 * 节点定义加载失败 / 主视图错误边界）都按这一份格式输出：
 * 报错类别、报错位置、报错对象、补充定位、具体信息原文、处理建议。
 * 任何一次报错至少包含「报错位置」与一条具体信息，杜绝「加载失败」「未知错误」这类
 * 无从排查的空话；Agent 拿整段文本即可定位问题。
 */
export interface ShellErrorDetail {
  /** 一级标题，如「界面启动失败」「节点定义加载失败」「节点执行失败」 */
  category: string;
  /** 具体报错位置，如「启动看门狗（模块脚本加载）」「节点注册表」 */
  origin: string;
  /** 报错对象：节点标识 / 视图边界 / 后端端点 */
  target?: string;
  /** 具体信息原文（不截断，保留换行） */
  message: string;
  /** 处理建议 */
  hint?: string;
  /** 补充定位行（如已自动重试、节点类型、所属节点包、版本、时间） */
  meta?: Array<[string, string | undefined]>;
}

/** 定位行：报错位置永远第一，其余只显示有值的项。 */
export function shellErrorMetaRows(d: ShellErrorDetail): Array<[string, string]> {
  const rows: Array<[string, string]> = [['报错位置', d.origin]];
  if (d.target && String(d.target).trim()) rows.push(['报错对象', String(d.target)]);
  for (const [k, v] of d.meta || []) {
    if (k && v != null && String(v).trim()) rows.push([k, String(v)]);
  }
  return rows;
}

/** 至少一条具体信息：调用方没给原文时也要写清是哪一类、哪个位置的失败。 */
export function shellErrorMessage(d: ShellErrorDetail): string {
  const msg = String(d.message || '').trim();
  return msg || `未记录到更详细的错误原文；失败发生在「${d.origin}」${d.target ? `，对象是「${d.target}」` : ''}。`;
}

/** 一键复制给 Agent 的完整诊断文本（纯文本、无标记语言噪音）。 */
export function shellErrorReportText(d: ShellErrorDetail): string {
  const lines: string[] = ['【Aziya 报错诊断】', `报错类别：${d.category || '未知报错'}`];
  for (const [k, v] of shellErrorMetaRows(d)) lines.push(`${k}：${v}`);
  lines.push('具体信息：', shellErrorMessage(d));
  if (d.hint && String(d.hint).trim()) lines.push('处理建议：', String(d.hint).trim());
  return lines.join('\n');
}

/** 复制文本到剪贴板；返回是否成功（老版 Electron/无权限时走 execCommand 回退）。 */
export async function copyShellErrorReport(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* 回退到 selection */ }
  try {
    if (typeof document === 'undefined') return false;
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}
