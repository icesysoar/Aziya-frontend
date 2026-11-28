/**
 * skill-tool.ts — 技能加载工具（platform-08-1 V8，对齐 dsh packages/skill/tool-skill）
 * ============================================================================
 * `skill`  按精确技能名加载完整 SKILL.md 说明 —— 宿主登记的 skillRoots（GLOBAL_SKILL_ROOT）优先，
 *          其次用户工作区 `~/.aziya/skills`，再次用户级 `~/.workbuddy/skills`。
 *          让模型能按需取用领域操作手册。
 *
 * 与 dsh 差异（诚实标注）：dsh 的 skill 是宿主插件系统的一等公民（可带脚本/资源、
 * 有准入审计）；本实现只做**说明文档的只读加载**，不执行技能自带脚本。
 *
 * （2026-10-02 权限审计实测补）：`ctx.permittedSkillNames`（= 该助手档案
 * `skills.enabled`）注入后，加载口做白名单过滤 —— 只许加载这位助手被授予的技能。
 * 实测发现的问题：skill 工具此前可以加载**任何**在根里的技能，包括用户级
 * `~/.workbuddy/skills/` 回落根里那份 `soara-aziya-takeover` 接管说明书 ——
 * 「助手可加载哪些技能」与「prompt 注入哪些技能」于是成了两套规矩（同族）。
 * 判据：permittedSkillNames 是数组（含空）⇒ 白名单生效；undefined ⇒ 兼容存量不限制。
 */

import type { AgentTool, ToolExecutionContext } from '../../tool/core/tool-registry.ts'
// ：技能回落根不再自己拼 `~/.aziya`，改吃唯一真相源的常量（判据 single-root-derivation.test.ts）
import { PRIVATE_ROOT } from '../../../src/core-runtime-data.ts'
// 2026-11-08：查找口径与注册表扫描同一份（有界递归 + 同一套垃圾目录规则），
// 否则斜杠菜单里出现的 `_external/<名>` 技能点进去加载不到（单层 `<root>/<名>/SKILL.md` 的死条目）。
import { findSkillDocInRoot, scanSkills } from './skill-store.ts'
const MAX_SKILL_CHARS = 16_000

/**
 * 合法技能名 = 非空、不含路径分隔符、不含 `..`、无控制字符、长度 ≤64。
 * （2026-09-27）：旧正则 `^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$` 把中文全拒 —— 而
 * 创建口（POST /api/skills → skillDirName/scanSkills）明确支持中文名（「中文名可读」），
 * 同一份数据创建口收、加载口拒 = 中文名技能是死条目（§1.6 人机不一致）。
 * 穿越防护：findSkillInRoot 用 readdir 目录名匹配（非 path 拼接），天然免疫 `../`；
 * 这里再显式拒分隔符与 `..` 只是提前给模型一句可读错误。
 */
function isValidSkillName(name: string): boolean {
  if (!name || name.length > 64) return false
  if (/[/\\]/.test(name) || name.includes('..')) return false
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f]/.test(name)) return false
  return true
}

/**
 * 在一个技能根目录下找 SKILL.md（2026-11-08：与注册表扫描同一份递归口径）。
 * 先认目录名（含 `_external/<名>` 这种相对目录），再认 frontmatter `name`；大小写不敏感。
 * 穿越防护仍由 findSkillDocInRoot 的目录遍历成立（只拿遍历出来的路径，不做 `../` 拼接）。
 */
async function findSkillInRoot(root: string, name: string): Promise<string | null> {
  return findSkillDocInRoot(root, name)
}

/** skill — 按名加载技能说明 */
export const skillTool: AgentTool = {
  name: 'skill',
  description:
    'Load the full SKILL.md instructions of a named skill (project <cwd>/.agent/skills/ first, then user-level ~/.workbuddy/skills/). ' +
    'Read-only documentation load — it does NOT execute any script bundled with the skill.',
  parameters: {
    type: 'object',
    properties: {
      name: { type: 'string', description: '技能名（即技能目录名，如 "soara-skillo"）' },
    },
    required: ['name'],
  },
  async execute(args: Record<string, unknown>, ctx?: ToolExecutionContext) {
    const name = String(args.name || '').trim()
    if (!isValidSkillName(name)) throw new Error(`技能名非法："${name}"（只允许字母/数字/点/下划线/连字符）`)
    // ：档案 skills.enabled 白名单。是数组（含空）⇒ 生效；undefined ⇒ 不限制（存量零变化）。
    // 空数组 = 这位助手一条技能都没启用 ⇒ 一律拒，并如实列出（空清单就说「一条都没启用」）。
    const permitted = Array.isArray(ctx?.permittedSkillNames) ? (ctx.permittedSkillNames as string[]) : undefined
    if (permitted) {
      if (!permitted.includes(name)) {
        const list = permitted.length ? permitted.join('、') : '（当前一条都没启用）'
        throw new Error(
          `技能 "${name}" 不在该助手已启用的技能清单（skills.enabled）内 —— 可用：${list}。要到助手档案卡「技能启用」里勾上它`,
        )
      }
    }
    const fsp = await import('node:fs/promises')
    const path = await import('node:path')
    const os = await import('node:os')
    // ：宿主登记的技能根（GLOBAL_SKILL_ROOT）优先，其次用户工作区 ~/.aziya/skills，
    // 再次用户级 ~/.workbuddy/skills —— 三根同权：先命中先加载。不注入 skillRoots 的宿主行为不变。
    // 2026-10-20：回落根从 `<cwd>/.aziya/skills` 改成用户工作区，避免打包态回落到只读的 resources。
    const roots = [
      ...(Array.isArray(ctx?.skillRoots) ? ctx.skillRoots : []),
      path.join(PRIVATE_ROOT, 'skills'),
      path.join(os.homedir(), '.workbuddy', 'skills'),
    ]
    const tried: string[] = []
    for (const root of roots) {
      const file = await findSkillInRoot(root, name)
      tried.push(`${root}/${name}/SKILL.md`)
      if (file) {
        const raw = await fsp.readFile(file, 'utf8')
        const truncated = raw.length > MAX_SKILL_CHARS
        return {
          __text:
            `# skill: ${name}\n(source: ${file})\n\n` +
            raw.slice(0, MAX_SKILL_CHARS) +
            (truncated ? `\n\n[truncated at ${MAX_SKILL_CHARS} chars]` : ''),
        }
      }
    }
    // 未命中 → 给出可用技能清单，模型可自行纠正（dsh 的可修复错误原则）
    const available: string[] = []
    for (const root of roots) {
      for (const s of scanSkills(root).skills) available.push(s.name)
    }
    throw new Error(
      `未找到技能 "${name}"。已查找：${tried.join(' , ')}。` +
      (available.length ? `可用技能：${[...new Set(available)].sort().join(', ')}` : '（当前没有可用技能目录）'),
    )
  },
}
