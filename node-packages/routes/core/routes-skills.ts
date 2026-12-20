import fs from 'node:fs'
import pathMod from 'node:path'
import { createSkillDoc, writeSkillDoc, deleteSkillDoc, findSkill, listSkillTree, readSkillFile, type SkillRecord, type SkillState } from '../../skill/core/skill-store.ts'
import { readGlobalGenes, readGenesFile, appendGenesToFile, globalGenesPath, agentGenesPath, safeAgentGeneId } from '../../experience/core/experience-gene-store.ts'
import { writeTextAtomic } from '../../../src/core-atomic-write.ts'

interface SkillRouteContext {
  method: string
  path: string
  q: URLSearchParams
  res: unknown
  send: (res: unknown, code: number, obj: unknown, raw?: boolean) => void
  json: Record<string, unknown>
  skillState: SkillState
  skillRecords: () => SkillRecord[]
  addSkillRecord: (record: SkillRecord) => void
  GLOBAL_SKILL_ROOT: string
  skillViews: (agentId?: string) => unknown[]
  persistSkillState: () => void
  removeSkillRecord: (record: SkillRecord) => void
}

export function handleSkillRoutes(ctx: SkillRouteContext): boolean {
  const { method, path, q, res, send, json, skillState, GLOBAL_SKILL_ROOT, skillViews, persistSkillState } = ctx
  const rsend = (code: number, obj: unknown): boolean => { send(res, code, obj); return true }
  let match: RegExpMatchArray | null = null

  if (method === 'GET' && path === '/api/skills') {
    const list = skillViews(q.get('agentId') || '')
    return rsend(200, q.get('full') === '1'
      ? { ok: true, skills: list, enabled: skillState.enabled, removed: skillState.removed, groups: skillState.groups }
      : list)
  }
  if (method === 'POST' && path === '/api/skills/groups') {
    const name = String(json.name || '').trim()
    if (!name) return rsend(200, { ok: false, error: '组名不能为空' })
    if (json.delete === true) {
      const existed = Array.isArray(skillState.groups[name])
      delete skillState.groups[name]
      persistSkillState()
      return rsend(200, { ok: true, group: name, deleted: existed })
    }
    const members = Array.isArray(json.skills)
      ? [...new Set(json.skills.map((x) => String(x || '').trim()).filter(Boolean))] : []
    skillState.groups[name] = members
    persistSkillState()
    return rsend(200, { ok: true, group: name, skills: members })
  }
  if ((match = path.match(/^\/api\/skills\/groups\/([^/]+)\/enable$/)) && method === 'POST') {
    const name = decodeURIComponent(match[1])
    const members = skillState.groups[name]
    if (!Array.isArray(members)) return rsend(200, { ok: false, error: `分组「${name}」不存在` })
    const enabled = json.enabled !== false
    for (const skill of members) skillState.enabled[skill] = enabled
    persistSkillState()
    return rsend(200, { ok: true, group: name, enabled, count: members.length })
  }
  if (method === 'POST' && path === '/api/skills') {
    const name = String(json.name || '').trim()
    if (!name) return rsend(200, { ok: false, error: '技能名不能为空' })
    if (findSkill(ctx.skillRecords(), name)) return rsend(200, { ok: false, exists: true, error: `技能「${name}」已存在，请先删除旧技能再上传` })
    const record = createSkillDoc(GLOBAL_SKILL_ROOT, { name, description: json.description, template: json.template })
    if (!record) return rsend(200, { ok: false, error: '技能名无法作为文件名落盘，请改用可读名称' })
    ctx.addSkillRecord(record)
    if (skillState.removed.includes(record.name)) {
      skillState.removed = skillState.removed.filter((x) => x !== record.name)
      persistSkillState()
    }
    return rsend(200, { ok: true, skill: { ...record, source: 'custom', enabled: true } })
  }
  if ((match = path.match(/^\/api\/skills\/([^/]+)$/))) {
    const name = decodeURIComponent(match[1])
    const record = findSkill(ctx.skillRecords(), name)
    if (method === 'PATCH') {
      if (typeof json.enabled === 'boolean') {
        skillState.enabled[name] = json.enabled
        persistSkillState()
      }
      if (json.description === undefined && json.template === undefined && json.name === undefined) return rsend(200, { ok: true })
      if (!record) return rsend(200, { ok: false, error: `技能「${name}」无正文文档（扩展技能只可启停）` })
      const nextName = String(json.name ?? record.name).trim()
      if (!nextName) return rsend(200, { ok: false, error: '技能名不能为空' })
      const next = writeSkillDoc(GLOBAL_SKILL_ROOT, record.dir, {
        name: nextName,
        description: json.description ?? record.description,
        template: json.template ?? record.template,
      })
      Object.assign(record, next)
      return rsend(200, { ok: true, skill: { ...record, source: 'custom', enabled: skillState.enabled[record.name] !== false } })
    }
    if (method === 'DELETE') {
      if (record) {
        deleteSkillDoc(GLOBAL_SKILL_ROOT, record.dir)
        ctx.removeSkillRecord(record)
      }
      if (!skillState.removed.includes(name)) {
        skillState.removed.push(name)
        delete skillState.enabled[name]
      }
      persistSkillState()
      return rsend(200, { ok: true })
    }
  }

  if (method === 'GET' && path === '/api/genes') {
    const global = readGlobalGenes()
    const response: Record<string, unknown> = { ok: global.ok, source: global.source, genes: global.genes }
    if (global.error) response.error = global.error
    const agent = q.get('agent') || ''
    if (agent) {
      const safe = safeAgentGeneId(agent)
      if (!safe) return rsend(200, { ok: false, error: `非法助手 id: ${agent}` })
      const own = readGenesFile(agentGenesPath(safe))
      Object.assign(response, {
        ok: global.ok && own.ok, agent: safe, agent_source: own.source, agent_ok: own.ok, agent_genes: own.genes,
        ...(own.error ? { agent_error: own.error } : {}),
      })
    }
    return rsend(200, response)
  }
  if (method === 'POST' && path === '/api/genes') {
    const targetRaw = String(json.target || 'global')
    let file: string
    let target: string
    if (targetRaw === 'global') {
      file = globalGenesPath()
      target = 'global'
    } else {
      const safe = safeAgentGeneId(targetRaw)
      if (!safe) return rsend(200, { ok: false, error: `target 非法（'global' 或助手 id）: ${targetRaw}` })
      file = agentGenesPath(safe)
      target = safe
    }
    const incoming: unknown[] = Array.isArray(json.genes) ? json.genes : json.gene ? [json.gene] : []
    if (!incoming.length) return rsend(200, { ok: false, error: '缺少 genes 数组（或单条 gene 对象）' })
    const result = appendGenesToFile(file, incoming)
    if (!result.ok) return rsend(200, { ok: false, error: result.error, target })
    return rsend(200, {
      ok: true, target, appended: result.appended, skipped: result.skipped, rejected: result.rejected,
      file: pathMod.relative(process.cwd(), result.file) || result.file,
    })
  }
  if (method === 'POST' && path === '/api/genes/hit') {
    const geneId = String(json.geneId || '').trim()
    const note = String(json.note || '').trim()
    if (!geneId) return rsend(200, { ok: false, error: 'geneId 不能为空' })
    let target = 'global'
    let file = globalGenesPath()
    const agent = String(json.agent || '').trim()
    if (agent) {
      const safe = safeAgentGeneId(agent)
      if (!safe) return rsend(200, { ok: false, error: `非法助手 id: ${agent}` })
      target = safe
      file = agentGenesPath(safe)
    }
    let lines: string[]
    try { lines = fs.readFileSync(file, 'utf8').split('\n') } catch {
      return rsend(404, { ok: false, error: `基因库文件不可读（${file}）`, target })
    }
    let index = -1
    let gene: Record<string, unknown> | null = null
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].trim()) continue
      try {
        const row = JSON.parse(lines[i]) as Record<string, unknown>
        if (String(row.id) === geneId) { gene = row; index = i; break }
      } catch { /* 坏行跳过 */ }
    }
    if (!gene || index < 0) return rsend(404, { ok: false, error: `未知基因 ${geneId}（${target}）`, target })
    const stamp = new Date().toISOString().slice(0, 10)
    const evidence = Array.isArray(gene.evidence) ? [...gene.evidence.map(String)] : []
    evidence.push(`验证链 PASS ${stamp}${note ? `：${note}` : ''}`)
    const updated = { ...gene, hits: (Number(gene.hits) || 0) + 1, evidence, verifiedAt: new Date().toISOString() }
    lines[index] = JSON.stringify(updated)
    const written = writeTextAtomic(file, lines.join('\n'), 'genes-hit')
    if (!written.ok) return rsend(500, { ok: false, error: written.error, target })
    return rsend(200, { ok: true, target, gene: updated })
  }
  if ((match = path.match(/^\/api\/skills\/([^/]+)\/skill-files$/))) {
    const record = findSkill(ctx.skillRecords(), decodeURIComponent(match[1]))
    if (!record) return rsend(404, { error: 'skill not found' })
    return rsend(200, { tree: listSkillTree(GLOBAL_SKILL_ROOT, record.dir) })
  }
  if ((match = path.match(/^\/api\/skills\/([^/]+)\/skill-file$/))) {
    const record = findSkill(ctx.skillRecords(), decodeURIComponent(match[1]))
    if (!record) return rsend(404, { error: 'skill not found' })
    const file = q.get('path') || 'SKILL.md'
    const content = readSkillFile(GLOBAL_SKILL_ROOT, record.dir, file)
    if (content === null) return rsend(404, { error: 'file not found' })
    return rsend(200, { path: file, name: file.split('/').pop(), content })
  }
  return false
}
