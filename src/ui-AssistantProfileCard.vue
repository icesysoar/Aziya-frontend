<!--
  AssistantProfileCard.vue — 助手档案卡（**唯一**可编辑实现，2026-09-25 统一三处界面）
  ============================================================================
  为什么要有这张卡（用户口径：「助手节点和设置里面的助手数据不统一…统一到一个，内容要可以编辑，
  外观也要统一，不要不一样的东西叫同一个名字」）：同一份 `data/agents/<id>/` 档案此前有三套界面
  各说各话 —— 设置页自带一份表单且头像只读、助手节点板块走第二条解析链全只读、右栏助手卡字段
  少一半却是唯一能传头像的地方。三处现在都挂本组件。
  第二轮（同日，用户「按参考项目复刻编辑样式与更多助手功能」）对齐 IcesyAgent
  `settings/tabs/AgentTab.tsx` + `settings/tabs/agent/*`：
    · 当时的分区序 = 助手 → 关于 Ta → 对话风格 → 记忆 → 经验 → 工具 → 技能 → 知识库 → 进阶 → 人格段；
    · 行原语 = 左标题+说明、右控件（SettingsRow 同形），布尔项的开关直接长在**分区标题行**上；
    · 温度 = 滑块 0~1 步进 0.1 + 右侧读数（参考 AgentStyleSection.tsx:132-171）；
      回复长度 = 分段按钮；表情 = 开关（参考默认开，故 DEFAULT_AGENT_STYLE 一并跟齐）；
    · 保存 = 即时自动保存（滑块/文本在收尾动作才落盘），成功走 toast「已自动保存」，
      风格与各类开关静默（不打扰），失败一律行内如实报；
    · 「进阶」= 参考项目里没有、但我们执行链真的在消费的四项（派单说明书 / 语气模仿样本 /
      预设开场 / 报错人设）—— 收进默认折叠区，不占主视野（用户 2026-09-25 拍板）。
    · 个性签名一栏已删：参考无此项，且本轮改造后全仓再无任何界面消费 profile.signature（留着就是假控件）。
  第三轮（2026-10-23，用户「结构有点乱、没按我们的 UI 标准；头像能传图就不必贴 URL；内容默认
  不可改，点笔才编辑；折叠统一；人格段和身份与人格是一回事，合成一块」）⇒
    · 现在的分区序 = 基本 → 身份与人格 → 对话风格 → 能力 → 工具 → 技能启用 → 负责的工作流；
    · 折叠框 2026-10-26 全部去掉（用户：「折叠框可以重新更换，或者直接去掉」）—— 本卡只住在
      独立设置页里，分区平铺、一屏到底，不再藏设置；
    · 「身份与人格」预览 = `buildAgentPersonaPrompt` 的产物（就是每轮喂给模型的那段原文），
      点「编辑」才摊成六个字段分开改，「保存全部」发**一封** PUT；
    · 头像只有上传（URL / 单个文字输入删除）；名字、英文名、头像挤成一块紧凑头部；
    · 派单说明书 / 语气模仿样本 / 预设开场 / 报错人设有字数上限（单点
      `lib/agent-profile-limits.ts`，界面 maxlength、后端写入、update_self_profile 三方共读），
      这四格现在也能由助手自己用 update_self_profile 改。
  第四轮（2026-11-18 用户：「设置里的助手编辑页面跟助手节点统一，以助手节点为准；另外补上
  设置头像，助手节点上没办法设头像」）⇒
    · 设置页也传 `compact`：默认只读、每个分区各自「编辑」，分区导航与常开控件都撤掉；
    · 「基本」不设二级「编辑」：头像 / 名字 / 模型本来就该一眼看见（名字有自己的笔、模型是
      单选、头像是「换头像」）—— 用户 2026-11-18 看图点名「已经点进去、已经有编辑了，
      不需要再二次点编辑」；
    · 换头像的文件框改挂卡根 —— 助手节点把摘要头的头像接到本卡的 openAvatarPicker()，
      `hide-basic` 下「基本」区整块不在，文件框留在里面就会被一起摘掉（点了没反应）。
  第五轮（同日，「换头像和改名都统一，不要设置一个 UI、助手节点一个 UI」）⇒
    · 「基本」的身份行抽成共用件 AssistantIdentityRow：点脸换头像、名字旁的笔改名，
      与助手节点摘要头是同一份实现；旧的「换头像」文字链入口撤掉（同一个动作不再两种长相）。
  宿主只负责「现在显示哪个助手」：传 `agent-id` 进来即可（设置页选中项 / 节点生效项 / 右栏会话绑定项）。
-->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { AnToggle } from './node-widgets.ts'
import {
  agentAvatarUpload, agentConfigGet, agentConfigPut, agentKnowledgeList, agentProfileView,
  type AgentProfileView,
} from '../node-packages/agent/core/agent-agents.ts'
import type { AgentConfig } from '../node-packages/agent/core/agent-agents.ts'
import { buildAgentPersonaPrompt, clearAgentPersonaCache } from '../node-packages/agent/core/agent-persona.ts'
// 节点内嵌态的人格预览：与聊天正文同一渲染管线（lib/markdown.ts 是唯一真相源，禁第二套）
import { renderMarkdown } from './ui-markdown.ts'
// 四格自述的字数上限（单点定义，界面 maxlength、后端写入、自助工具共读这一份）
import { AGENT_LIMITED_FIELDS, AGENT_TEXT_LIMITS, checkAgentText } from '../node-packages/agent/core/agent-profile-limits.ts'
import { listSkills } from '../node-packages/skill/core/skill-skills.ts'
// 模型清单与输入栏 pill / 设置页那五行「角色模型」共读同一份判据（取数也走 lib/providers 的鉴权单点，
// 不再在本文件自拼 Authorization —— 那是 那张名单里的一格）
import { getProvidersSummary } from '../node-packages/llm/core/llm-providers.ts'
import { modelGroupsFromSummary, type ModelGroup } from '../node-packages/llm/core/llm-provider-models.ts'
import { controlOf } from './core-registry.ts'
const AnSelect = controlOf('select')
const AnNumberStepper = controlOf('number')
// 正向授权：清单读 /api/workflows/index，专责解析与后端裁决共用同一函数
import { WORKFLOW_ROLE_CHOICES, ownedFromConfig, roleForPage, workflowsIndex, type WorkflowSummary } from '../node-packages/agent/core/agent-workflows.ts'
import type { OwnedWorkflow, WorkflowRole } from './wf-workflow-ownership.ts'
import { toolCatalog, toolCatalogGroups } from '../node-packages/tool/core/tool-catalog.ts'
import { useAgentStore } from '../node-packages/agent/core/agent.ts'
import { useToastStore } from './ui-toast.ts'
import { buildConnectionConfig } from './core-connection-config.ts'
import ImageCropModal from './ui-ImageCropModal.vue'
import TakeoverBadge from './ui-TakeoverBadge.vue'
import AssistantIdentityRow from './ui-AssistantIdentityRow.vue'
const props = defineProps<{
  agentId: string
  /**
   * 紧凑档（2026-11-15 助手节点；2026-11-18 用户裁定「设置里的助手编辑页以助手节点为准」⇒
   * 设置页也传这一档，两处宿主从此同一副长相）：默认只读，每个分区各自点「编辑」才摊开控件；
   * 不画分区导航、分区说明改成标题 hover。
   */
  compact?: boolean
  /** compact 下不要再画一遍「基本」头像行（宿主已有摘要头，避免两个头像两个名字）；设置页不传 */
  hideBasic?: boolean
}>()

const rootEl = ref<HTMLElement | null>(null)
const SECTIONS = [
  { key: 'basic', label: '基本' },
  { key: 'identity', label: '身份与人格' },
  { key: 'style', label: '对话风格' },
  { key: 'ability', label: '能力' },
  { key: 'tools', label: '工具' },
  { key: 'skills', label: '技能启用' },
  { key: 'workflows', label: '负责的工作流' },
] as const
const activeSection = ref<string>('basic')
/** 分区导航 = 锚点跳转，不是折叠：正文始终平铺在下面 */
function jumpTo(key: string): void {
  activeSection.value = key
  const el = rootEl.value?.querySelector(`[data-section="${key}"]`) as HTMLElement | null
  el?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
}

const cfg = buildConnectionConfig()
const agentStore = useAgentStore()
const toast = useToastStore()
/** 名册里的那一位：takeover 只在名册上有 —— 档案本体不含接管态，接管是进程内租约 */
const rosterItem = computed(() => agentStore.agents.find((a) => a.id === props.agentId) || null)

/**
 * 工具名册 = 唯一描述源 `runtime/executors/tool-catalog.ts`，本文件不得再自带清单。
 * 此前这里手写了一份三格名单（now / http_request / run_python），而注册表实有二十几件 ——
 * 分区标题那句「x/3 已允许」于是是个假数，其余工具在档案上连行都没有，
 * 关不掉也开不了（用户 2026-09-27：「助手工具只有 3 个，不足以控制所有工作流」）。
 * 名册与中文名/分组的对账由 `src/tests/unit/tool-catalog-contract.test.ts` 锁死。
 */
const catalog = toolCatalog()
const catalogNames = new Set(catalog.map((e) => e.name))
const toolTotal = catalog.length
/** 按目录分组档位渲染（空组不显示）；组内保持注册表顺序 = 模型实见顺序 */
const toolGroups = toolCatalogGroups()
const REPLY_LENGTHS = [
  { value: 'short', label: '短' },
  { value: 'medium', label: '中' },
  { value: 'long', label: '长' },
] as const

const raw = ref<AgentConfig | null>(null)
const view = ref<AgentProfileView | null>(null)
const busy = ref(false)
const notice = ref('')
/**
 * compact 下当前摊开编辑的分区（'' = 全部只读）。
 * 2026-11-18 起设置页也走 compact 档（用户裁定以助手节点为准），这一格两处宿主共用。
 */
const editingSection = ref('')
function secOpen(key: string): boolean { return !props.compact || editingSection.value === key }
function beginSection(key: string): void {
  if (busy.value) return
  if (editingSection.value && editingSection.value !== key) endSection()
  editingSection.value = key
}
/** 完成 = 收起并回到盘上那一版（与取消同一语义，控件都是即时保存，不留草稿） */
function endSection(): void {
  editingSection.value = ''
  if (view.value) fillFrom(view.value)
}
const kbCount = ref(0)
/** 可授权的工作流清单（真相源 = /api/workflows/index；拉不到就是空清单 + 如实说明，不假造） */
const workflowDocs = ref<WorkflowSummary[]>([])
const workflowDocsFailed = ref(false)
const skillNames = ref<string[]>([])
/** provider 分组后的模型清单（下拉按服务分组，与参考的 SelectWidget 同形；判据走 lib/provider-models 单点） */
const modelGroups = ref<ModelGroup[]>([])
/** 清单拉失败的原因（空下拉必须说得出为什么空，否则用户会把它读成「她没有模型」） */
const modelGroupsError = ref('')
/** 上一次成功读到清单的时刻（0 = 还没读到过）—— 新鲜度窗口见 refreshModelGroups */
const modelGroupsAt = ref(0)
const cropSrc = ref('')
const cropOpen = ref(false)
const fileInputEl = ref<HTMLInputElement | null>(null)
const PENCIL_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>'

/**
 * 「身份与人格」整块的预览/编辑开关（2026-10-23 用户：预览就该是喂给模型的那段原文，
 * 编辑时才把字段摊开分开改）。编辑态里六个字段一起改，**保存只发一封 PUT** ——
 * 逐格保存会让 patch 每次回读并 fillFrom，把还没保存的其余草稿洗掉。
 */
const editingProfile = ref(false)
/** 身份与人格在两种宿主下的开合口径：设置页看本地开关，节点内嵌态看分区编辑格 */
const profileOpen = computed(() => (props.compact ? editingSection.value === 'identity' : editingProfile.value))
function beginProfileEdit(): void {
  if (busy.value) return
  if (props.compact) editingSection.value = 'identity'
  else editingProfile.value = true
}
function cancelProfileEdit(): void {
  editingProfile.value = false
  editingSection.value = ''
  if (view.value) fillFrom(view.value)
}
async function saveProfileAll(): Promise<void> {
  const v = view.value
  const body: Record<string, unknown> = {}
  if (form.value.identity !== (v?.identity ?? '')) body.identity = form.value.identity
  if (form.value.ishiki !== (v?.ishiki ?? '')) body.ishiki = form.value.ishiki
  if (form.value.publicDescription.trim() !== (v?.publicDescription ?? '').trim()) body.publicDescription = form.value.publicDescription.trim()
  if (form.value.moodImitationDialogs !== (v?.moodImitationDialogs ?? '')) body.moodImitationDialogs = form.value.moodImitationDialogs
  if (form.value.customErrorMessage.trim() !== (v?.customErrorMessage ?? '').trim()) body.customErrorMessage = form.value.customErrorMessage.trim()
  const lines = String(form.value.beginDialogsText || '').split('\n').map((s) => s.trim()).filter(Boolean)
  if (lines.join('\n') !== (v?.beginDialogs ?? []).join('\n')) body.beginDialogs = lines
  if (!Object.keys(body).length) { editingProfile.value = false; editingSection.value = ''; return }
  // 上限单点在 lib/agent-profile-limits：越界就整封不发，并把超了多少说清楚
  for (const field of AGENT_LIMITED_FIELDS) {
    if (body[field] === undefined) continue
    const check = checkAgentText(field, body[field])
    if (!check.ok) { notice.value = check.error || `${field} 超出上限`; return }
  }
  if (await patch(body, '身份与人格')) { editingProfile.value = false; editingSection.value = '' }
}

interface FormState {
  name: string
  chatModel: string
  avatar: string
  identity: string
  ishiki: string
  publicDescription: string
  moodImitationDialogs: string
  customErrorMessage: string
  beginDialogsText: string
  style: AgentProfileView['style']
  memory: boolean
  experience: boolean
  knowledge: boolean
  skillsEnabled: string[]
  toolsDisabled: string[]
  /** 危险工具白名单：null = 未设（不限），数组 = 只有列出的还能被批准（b） */
  toolsAllow: string[] | null
  workflowsOwned: OwnedWorkflow[]
}
const EMPTY: FormState = {
  name: '', chatModel: '', avatar: '', identity: '', ishiki: '', publicDescription: '',
  moodImitationDialogs: '', customErrorMessage: '', beginDialogsText: '',
  style: { temperature: 0.5, replyLength: 'medium', useEmoji: true },
  memory: true, experience: false, knowledge: true, skillsEnabled: [], toolsDisabled: [],
  toolsAllow: null, workflowsOwned: [],
}
const form = ref<FormState>({ ...EMPTY })

function fillFrom(v: AgentProfileView): void {
  form.value = {
    name: v.name, chatModel: v.chatModel, avatar: v.avatar, identity: v.identity,
    ishiki: v.ishiki, publicDescription: v.publicDescription,
    moodImitationDialogs: v.moodImitationDialogs, customErrorMessage: v.customErrorMessage,
    beginDialogsText: v.beginDialogs.join('\n'),
    style: { ...v.style }, memory: v.memory, experience: v.experience, knowledge: v.knowledge,
    skillsEnabled: [...v.skillsEnabled], toolsDisabled: [...v.toolsDisabled],
    toolsAllow: Array.isArray(v.toolsAllow) ? [...v.toolsAllow] : null,
    workflowsOwned: v.workflowsOwned.map((o) => ({ ...o })),
  }
}

async function load(): Promise<void> {
  const id = props.agentId
  if (!id) { view.value = null; raw.value = null; return }
  await agentStore.ensure().catch(() => null)
  const item = agentStore.agents.find((a) => a.id === id)
  const c = await agentConfigGet(cfg, id).catch(() => null)
  if (props.agentId !== id) return // 载入期间被切走：丢弃，避免把旧助手写进当前卡
  raw.value = c
  const v = agentProfileView(item || ({ id } as never), c)
  view.value = v
  fillFrom(v)
  kbCount.value = (await agentKnowledgeList(cfg, id).catch(() => []))?.length || 0
  // 工作流清单拉不到 ⇒ 置失败标记并在分区里说出来，不拿空清单冒充「确实没有图」
  const docs = await workflowsIndex(cfg)
  if (docs.length) { workflowDocs.value = docs; workflowDocsFailed.value = false }
  else workflowDocsFailed.value = true
}

/**
 * 唯一写路径：patch → 回读 → 清人格缓存 → 广播（三卡互相同步靠这一条）。
 * silent = 只更行内提示不弹 toast（风格/各类开关，对齐参考的 autoSaveConfig({silent})）。
 */
async function patch(body: Record<string, unknown>, label: string, opts: { silent?: boolean } = {}): Promise<boolean> {
  const id = props.agentId
  if (!id) { notice.value = '未选择助手'; return false }
  if (busy.value) return false
  busy.value = true
  notice.value = ''
  try {
    const r = (await agentConfigPut(cfg, id, body as AgentConfig)) as { ok?: boolean; error?: string }
    if (r?.ok === false) {
      notice.value = `${label}保存失败：${r.error || '未知错误'}`
      toast.showToast('error', `${label}保存失败`, 3200)
      return false
    }
    clearAgentPersonaCache(id)
    window.dispatchEvent(new CustomEvent('openaziya:agents-updated', { detail: { id } }))
    notice.value = `${label}已保存`
    if (!opts.silent) toast.showToast('success', '已自动保存', 1800)
    await load()
    return true
  } catch (e) {
    notice.value = `${label}保存失败：${e instanceof Error ? e.message : String(e)}`
    toast.showToast('error', `${label}保存失败`, 3200)
    return false
  } finally {
    busy.value = false
  }
}

/* ── 头像（参考：点已选卡 → 本地文件 → 裁剪 → POST avatar） ── */
function openAvatarPicker(): void { fileInputEl.value?.click() }
function onPickAvatar(e: Event): void {
  const input = e.target as HTMLInputElement
  const f = input?.files?.[0]
  if (!f) return
  const reader = new FileReader()
  reader.onload = () => { cropSrc.value = String(reader.result || ''); cropOpen.value = true }
  reader.readAsDataURL(f)
  input.value = ''
}
async function onCropConfirm(blob: Blob): Promise<void> {
  cropOpen.value = false
  const id = props.agentId
  if (!id) { notice.value = '未选择助手'; return }
  try {
    const yuan = await agentAvatarUpload(cfg, id, blob)
    if (!yuan) throw new Error('后端未返回头像路径')
    // busy 由 patch() 自己管：这里再置一次会让 patch 的并发守卫直接 return false，
    // 表现成「图片已落盘但档案没更新、也不报任何错」（实机踩到：头像传完仍是文字）。
    await patch({ agent: { yuan } }, '头像')
  } catch (e) {
    notice.value = `头像上传失败：${e instanceof Error ? e.message : String(e)}`
    await load() // 上传半途成功也要以服务端为准，不留一张假头像卡
  }
}
/** 头像只走上传：URL / 单个文字那一格 2026-10-23 按用户口径删掉（能直接传图，不必再贴网址） */

/* ── 助手 ── */
const saveModel = (): Promise<boolean> => patch({ agent: { chatModel: form.value.chatModel } }, '模型')
/**
 * 那一格下拉的名单（从 `<optgroup>` 折成共用件要的 `{value,label,group}` 形状）。
 * 顺序就是屏上的分组顺序：先「未指定」那一格，再按 providers 交回来的服务商一组一组铺，
 * 最后才是"当前值但服务里已经找不到"那一格 —— 那一格必须有，不然换了提供方之后
 * 屏上会把她正在用的模型显示成"没选过"（同一条病在 /320 那批里数过几次）。
 */
const chatModelOptions = computed(() => {
  const out: Array<{ value: string; label: string; group: string }> = [
    { value: '', label: '（未指定 · 跟随全局默认）', group: '' },
  ]
  for (const g of modelGroups.value) {
    for (const m of g.models) out.push({ value: m.id, label: m.name, group: g.providerName })
  }
  const cur = String(form.value.chatModel || '')
  if (cur && !modelGroups.value.some((g) => g.models.some((m) => m.id === cur))) {
    out.push({ value: cur, label: `${cur}（当前服务里没找到）`, group: '当前值' })
  }
  return out
})
/** 选中就写盘（原来那是原生件的 `@change`，语义一字未动） */
function pickChatModel(v: string): void {
  if (v === form.value.chatModel) return
  form.value.chatModel = v
  void saveModel()
}
/**
 * 模型清单：与输入栏 pill、设置页那五行「角色模型」读**同一份**判据（lib/provider-models）。
 * 此前本文件自己读 `pv.models` 且只取 id —— 于是用户手加的模型与「永久隐藏」的那些在这里
 * 都看不见，而这里又是唯一能改 `agent.chatModel` 的地方（三处下拉长出三种答案，）。
 * 取数走 `getProvidersSummary()` 而不是裸 fetch 自拼 Authorization（在本文件那一格收掉）。
 */
async function loadModelGroups(): Promise<void> {
  try {
    const { providers } = await getProvidersSummary(cfg)
    modelGroups.value = modelGroupsFromSummary(providers)
    modelGroupsError.value = ''
    // 只在成功时记时刻：失败后下一次展开这一格要能立刻再试一次（别把一次网络抖动变成 15s 的死窗）
    modelGroupsAt.value = Date.now()
  } catch (e) {
    modelGroups.value = []
    // 拉不到要说拉不到：空白下拉会被读成「她没有模型」，而用户看到空态时最可能就地重写一份
    // （记的那条危害方向 —— 那是唯一一次真覆盖的机会）。
    modelGroupsError.value = e instanceof Error ? e.message : String(e)
  }
}
/**
 * ：展开这一格时按 15s 的窗口重取一次 —— 原来只在挂载时拉一回，于是「刚在设置里加的提供方、
 * 刚拉的模型」在这位助手的档案里看不见，用户只能刷新整页（他报的「找不到」的另一半）。
 */
function refreshModelGroups(): void {
  if (Date.now() - modelGroupsAt.value > 15000) void loadModelGroups()
}

/* ── 身份与人格的六格由 saveProfileAll 一封 PUT 整批写（见上面那段注释） ── */

/* ── 对话风格（参考 AgentStyleSection：滑块松手才落盘、开关静默保存） ── */
const saveStyle = (): Promise<boolean> => patch({ agent: { style: form.value.style } }, '风格', { silent: true })
function pickReplyLength(v: 'short' | 'medium' | 'long'): void {
  if (form.value.style.replyLength === v) return
  form.value.style = { ...form.value.style, replyLength: v }
  void saveStyle()
}

/* ── 能力开关 ── */
const saveMemory = (): Promise<boolean> => patch({ memory: { enabled: form.value.memory } }, '记忆', { silent: true })
const saveExperience = (): Promise<boolean> => patch({ experience: { enabled: form.value.experience } }, '经验', { silent: true })
const saveKnowledge = (): Promise<boolean> => patch({ knowledge: { enabled: form.value.knowledge } }, '知识库', { silent: true })
const saveSkills = (): Promise<boolean> => patch({ skills: { enabled: form.value.skillsEnabled } }, '技能')
/** 已允许数按目录全量算（不是按「三格里没关的那几个」算 —— 那正是旧界面失真的形状） */
const allowedToolCount = computed(() => catalog.filter((e) => !form.value.toolsDisabled.includes(e.name)).length)
/**
 * 档案里关着、但目录中已不存在的工具名。历史上它是 `['workflow']`（注册表从来没这件，
 * 新建助手时人人都被写上一笔），一直空转却把「已允许」计数压低。如实列出而不是静默忽略：
 * 静默会让「我明明关了它怎么还在」变成又一次界面骗人。
 */
const staleToolDisabled = computed(() => form.value.toolsDisabled.filter((d) => !catalogNames.has(d)))
function toolOn(t: string): boolean { return !form.value.toolsDisabled.includes(t) }
function toggleTool(t: string, on: boolean): void {
  const set = new Set(form.value.toolsDisabled)
  if (on) set.delete(t)
  else set.add(t)
  // 任何一次真实开关都顺手扫掉幽灵项（目录里已不存在的名字）—— 它们关不动任何东西，
  // 却会把「已允许 N/M」压低一格。不静默改档案：只有用户在这张卡上动过工具才会重写。
  form.value.toolsDisabled = [...set].filter((d) => catalogNames.has(d))
  void patch({ tools: { disabled: form.value.toolsDisabled } }, '工具')
}

/* ── 危险工具白名单（b）──
 * 与上面的「已允许」开关是**两个维度**，别混：
 *   开关 = Ta 能不能用这件工具（模型看不看得见）；
 *   白名单 = 这件「需授权」工具**有没有资格进入可批准范围**（外部进程自己往 body 里塞
 *   `allowTools:true` 也不作数，必须先在档案里列名）。
 * 判定合流在 `runtime/agent/tool-perms.ts:decideToolCall`，界面只负责把人设的东西写进去。
 */
/** 危险件从目录派生（目录的 dangerous 又派生自注册表）—— 这里绝不手抄名单 */
const dangerousTools = catalog.filter((e) => e.dangerous)
/** null = 未设（不限）；数组（含空）= 白名单生效。两态在界面上必须分得清 */
const allowRestricted = computed(() => form.value.toolsAllow !== null)
const allowCount = computed(() => (form.value.toolsAllow || []).length)
/** 白名单里列着、但根本不是「需授权」工具的名字 —— 它们管不到任何东西，如实列出 */
const staleToolAllow = computed(() =>
  (form.value.toolsAllow || []).filter((n) => !dangerousTools.some((e) => e.name === n)))
function allowOn(t: string): boolean {
  return form.value.toolsAllow === null || form.value.toolsAllow.includes(t)
}
/** 档案里读不懂的白名单条目数（>0 必须说出来，静默丢用户的配置比丢更糟） */
const allowDroppedCount = computed(() => Number(view.value?.toolsAllowDropped) || 0)
/**
 * 切「仅所选」时初值 = 全部危险件，不是空表。
 * 反过来的话，用户只是想「收一收范围」，一点下去就当场把 14 件全禁了 —— 那是一次
 * 谁都没打算按下的锁死。真要全禁，就再逐个把它们关掉，动作与后果对得上。
 */
async function setAllowRestricted(on: boolean): Promise<void> {
  if (on === allowRestricted.value) return
  form.value.toolsAllow = on ? dangerousTools.map((e) => e.name) : null
  // null 走 deepMerge 会把该键写成 null；解析口 `parseToolsAllow` 认「非数组 = 没配」，语义正确
  await patch({ tools: { allow: form.value.toolsAllow } }, '危险工具白名单')
}
function toggleAllow(t: string, on: boolean): void {
  // 未设（不限）态下不许直接勾单件：那样等于把「没配」悄悄变成「只配了这一件」，
  // 其余危险件当场全禁。要改范围先按「仅所选」。
  if (!allowRestricted.value) return
  const set = new Set(form.value.toolsAllow || [])
  if (on) set.add(t)
  else set.delete(t)
  form.value.toolsAllow = dangerousTools.filter((e) => set.has(e.name)).map((e) => e.name)
  void patch({ tools: { allow: form.value.toolsAllow } }, '危险工具白名单')
}

/**
 * 设某页的角色（'' = 移出清单）。整表重写而非增量：数组在 deepMerge 里是整替，
 * 所以「缩短清单」也能落下去（不会被旧值补齐）。
 */
function setWorkflowRole(page: string, role: '' | WorkflowRole): void {
  const next = form.value.workflowsOwned.filter((o) => o.page !== page)
  if (role) next.push({ page, role })
  // 主责唯一化由数据形状保证不了（多位助手可共同主责同一图是合法语义），故这里只排本页重复
  form.value.workflowsOwned = next
  void patch({ workflows: { owned: next } }, `负责的工作流 · ${page}`)
}
/** 档案里读不懂的授权条目数（>0 必须显示出来：静默丢用户的配置比丢更糟） */
const ownedDroppedCount = computed(() => Number(view.value?.workflowsOwnedDropped) || 0)
function roleOf(page: string): WorkflowRole | null {
  return roleForPage(form.value.workflowsOwned, page)
}

/** 人格段 = 执行链真正喂给模型的原文（同一函数产物，界面不再自造口径） */
const personaText = computed(() => (raw.value ? buildAgentPersonaPrompt(raw.value) : ''))
/** 节点内嵌态把它按 Markdown 渲染（默认只读那一屏）；设置页仍用 <pre> 原文 */
const personaHtml = computed(() => (personaText.value ? renderMarkdown(personaText.value) : ''))
/** 分区收起时的一行摘要：把可变的读数留在外面，控件等点「编辑」再出现 */
const styleSummary = computed(() => {
  const st = form.value.style
  const len = REPLY_LENGTHS.find((r) => r.value === st.replyLength)?.label || '中'
  return `温度 ${st.temperature} · 回复 ${len} · emoji ${st.useEmoji ? '开' : '关'}`
})
const abilitySummary = computed(() => {
  const p = (on: boolean) => (on ? '开' : '关')
  const kb = kbCount.value ? `（${kbCount.value} 篇）` : ''
  return `记忆 ${p(form.value.memory)} · 经验 ${p(form.value.experience)} · 知识库 ${p(form.value.knowledge)}${kb}`
})
const toolSummary = computed(() => `已允许 ${allowedToolCount.value}/${toolTotal}` +
  (allowRestricted.value ? ` · 危险件 ${allowCount.value}/${dangerousTools.length} 可批准` : ' · 危险件不限'))
const skillSummary = computed(() => (form.value.skillsEnabled.length
  ? `已启用 ${form.value.skillsEnabled.length}/${skillNames.value.length}`
  : `未启用（共 ${skillNames.value.length} 个）`))
const workflowSummary = computed(() => (form.value.workflowsOwned.length
  ? `${form.value.workflowsOwned.length} 张已授权`
  : '未设专责（不限）'))

/** 共用身份行改名成功：名字立即上屏（分区在编辑时整卡重载会被跳过，不能等广播那一路） */
function onRenamed(next: string): void { form.value.name = next }
const folderName = computed(() => view.value?.englishName || props.agentId || '')
const hasTarget = computed(() => !!props.agentId)

onMounted(() => {
  void load()
  void loadModelGroups()
  try { skillNames.value = listSkills().map((s: { name: string }) => s.name) } catch { skillNames.value = [] }
  window.addEventListener('openaziya:agents-updated', onExternalUpdate)
})
onBeforeUnmount(() => window.removeEventListener('openaziya:agents-updated', onExternalUpdate))
/** 只认「本助手」的广播（或无 id 的整表刷新），否则正在输入的框会被别处的保存动作抹掉 */
function onExternalUpdate(e: Event): void {
  const id = (e as CustomEvent<{ id?: string }>).detail?.id
  if (id && id !== props.agentId) return
  // 正在编这一行/这一分区时别拿别处保存的结果把草稿抹掉（保存动作自己会走 load）
  if (editingSection.value) return
  void load()
}
watch(() => props.agentId, () => {
  notice.value = ''
  editingProfile.value = false
  editingSection.value = ''
  void load()
})

/** 宿主（设置页卡片堆「点已选卡换头像」）直接唤起本卡的头像选择器 */
defineExpose({ openAvatarPicker })
</script>

<template>
  <div ref="rootEl" class="apc" :class="{ 'apc--compact': compact }">
    <div v-if="!hasTarget" class="apc__empty">
      还没有助手 —— 点上方卡片堆末尾的「+」新建一个（起个名字即可），建好就在这里编辑。
    </div>
    <template v-else>
      <!-- 分区导航（2026-10-26 用户：「设置里面应该包含工具、技能启用、负责的工作流」）——
           七个分区平铺后一屏放不下，顶部给一排锚点，点哪格滚到哪；不是折叠。 -->
      <nav v-if="!compact" class="apc__nav" aria-label="档案分区">
        <button
          v-for="s in SECTIONS"
          :key="s.key"
          class="apc__nav-btn"
          :class="{ 'is-active': activeSection === s.key }"
          type="button"
          @click="jumpTo(s.key)"
        >{{ s.label }}</button>
      </nav>
      <!-- 基本：头像 + 名字 + 英文名挤成一块，模型单独一行（用户 2026-10-23：内容不多却被拉得很长） -->
      <section v-if="!hideBasic" class="apc__sec" data-section="basic">
        <div class="apc__row apc__row--head apc__row--noswitch">
          <span class="apc__sec-title">基本</span>
          <span class="apc__sec-tag">头像 / 名字 / 模型</span>
        </div>
        <div class="apc__sec-body">
          <!-- 身份行 = 共用件（设置页与助手节点同一份）：点脸换头像、名字旁的笔改名。
               接管角标长在头像上（外面这层圆角容器由组件提供，与旧契约同形）。 -->
          <AssistantIdentityRow
            class="apc__basic-id"
            :agent-id="agentId"
            :name="form.name"
            :folder="folderName"
            :avatar="form.avatar"
            :busy="busy"
            @avatar="openAvatarPicker"
            @renamed="onRenamed"
          >
            <template #avatar-badge><TakeoverBadge :agent="rosterItem" placement="corner" /></template>
            <template #badges><TakeoverBadge :agent="rosterItem" :with-time="false" /></template>
          </AssistantIdentityRow>
          <div class="apc__row">
            <div class="apc__row-text">
              <span class="apc__label">Ta 的模型</span>
              <span class="apc__hint">单聊与群成员应答都按它走；频道设置里的「模型覆写」优先</span>
              <span v-if="modelGroupsError" class="apc__hint apc__hint--keep">模型清单没读到：{{ modelGroupsError }} —— 下拉是空的，不是她没有模型</span>
            </div>
            <!-- ：这颗从原生 `<select>` + `<optgroup>` 换成共用件（分组标题按用户
                 2026-10-18 的裁定保留：好几家供同名模型，平铺就分不出选的是哪家的）。
                 空 = 「未指定，跟随全局默认」那一格一字未动 —— 不给它一个显式选项，
                 浏览器会把第一项显示成已选中而盘上其实是空的，那正是「界面说的不是真的」
                 （新建助手此前被写死 gpt-4o 的同族）。
                 原来那声 `@focus` 去拉 providers，现在换成件自己的 `@open`（自绘件没有
                 "聚焦原生控件"这一事了）。 -->
            <AnSelect
              class="apc__select"
              data-testid="apc-chat-model"
              :model-value="form.chatModel"
              :disabled="busy"
              :options="chatModelOptions"
              search-placeholder="搜索模型…"
              @open="refreshModelGroups"
              @update:model-value="pickChatModel(String($event))"
            />
          </div>
        </div>
      </section>

      <!-- 身份与人格：预览那一屏**就是**每轮真正喂给模型的那段自述（原「人格段」并进来 ——
           两块本是同一份数据的两种说法）；点「编辑」才摊成六个字段分开改，保存一次写一封。 -->
      <section class="apc__sec" data-section="identity">
        <div class="apc__row apc__row--head apc__row--noswitch">
          <span
            class="apc__sec-title"
            :title="compact ? '由身份简介 / 意识等字段编译，每轮对话都会进入模型上下文' : undefined"
          >身份与人格</span>
          <span class="apc__sec-tag">{{ personaText ? `${personaText.length} 字` : '未成段' }}</span>
          <button
            v-if="compact && !profileOpen"
            class="apc__edit-btn apc__edit-btn--head"
            type="button"
            aria-label="编辑身份与人格"
            :disabled="busy"
            @click="beginProfileEdit()"
          >
            <span class="apc__edit-ico" v-html="PENCIL_SVG" /><span>编辑</span>
          </button>
        </div>
        <div class="apc__sec-body">
          <template v-if="!profileOpen">
            <!-- 节点内嵌态：默认按 Markdown 渲染（只读），点标题行右侧的「编辑」才进字段 -->
            <div v-if="compact" class="apc__md cap-chat-dialog__md">
              <div v-if="personaHtml" v-html="personaHtml"></div>
              <p v-else class="apc__hint">还没写人格 —— 点「编辑」补一段。</p>
            </div>
            <pre v-else class="apc__pre">{{ personaText || '（无内容：填好名字/身份简介即成段）' }}</pre>
            <div v-if="!compact" class="apc__profile-foot">
              <span class="apc__hint">上面这段由下面的字段编译，每轮都进模型上下文</span>
              <button class="apc__edit-btn" type="button" aria-label="编辑身份与人格" :disabled="busy" @click="beginProfileEdit()">
                <span class="apc__edit-ico" v-html="PENCIL_SVG" /><span>编辑</span>
              </button>
            </div>
          </template>
          <template v-else>
            <div class="apc__field">
              <div class="apc__row-text">
                <span class="apc__label">身份简介</span>
                <span class="apc__hint">Ta 是谁、怎么服务你</span>
              </div>
              <textarea v-model="form.identity" class="apc__textarea" rows="4" placeholder="# 助手名&#10;……" :disabled="busy" />
              <span class="apc__counter">{{ form.identity.length }} 字</span>
            </div>
            <div class="apc__field">
              <div class="apc__row-text">
                <span class="apc__label">意识</span>
                <span class="apc__hint">Ta 的行事方式与自我要求</span>
              </div>
              <textarea v-model="form.ishiki" class="apc__textarea" rows="6" placeholder="冷静、先问清目标再动手…" :disabled="busy" />
              <span class="apc__counter">{{ form.ishiki.length }} 字</span>
            </div>
            <div class="apc__field">
              <div class="apc__row-text">
                <span class="apc__label">派单说明书</span>
                <span class="apc__hint">别的助手什么时候该把任务派给 Ta；留空 = 不出现在派单列表</span>
              </div>
              <textarea v-model="form.publicDescription" class="apc__textarea" rows="2" :maxlength="AGENT_TEXT_LIMITS.publicDescription" :disabled="busy" />
              <span class="apc__counter">{{ form.publicDescription.length }} / {{ AGENT_TEXT_LIMITS.publicDescription }} 字</span>
            </div>
            <div class="apc__field">
              <div class="apc__row-text">
                <span class="apc__label">语气模仿样本</span>
                <span class="apc__hint">贴一段 Ta 平时说话的文字（只学腔调，不照抄内容）</span>
              </div>
              <textarea v-model="form.moodImitationDialogs" class="apc__textarea" rows="2" :maxlength="AGENT_TEXT_LIMITS.moodImitationDialogs" :disabled="busy" />
              <span class="apc__counter">{{ form.moodImitationDialogs.length }} / {{ AGENT_TEXT_LIMITS.moodImitationDialogs }} 字</span>
            </div>
            <div class="apc__field">
              <div class="apc__row-text">
                <span class="apc__label">预设开场</span>
                <span class="apc__hint">一行一条，新话题开场时参照其口吻</span>
              </div>
              <textarea v-model="form.beginDialogsText" class="apc__textarea" rows="2" :maxlength="AGENT_TEXT_LIMITS.beginDialogs" :disabled="busy" />
              <span class="apc__counter">{{ form.beginDialogsText.length }} / {{ AGENT_TEXT_LIMITS.beginDialogs }} 字</span>
            </div>
            <div class="apc__field">
              <div class="apc__row-text">
                <span class="apc__label">报错人设</span>
                <span class="apc__hint">模型不可用时 Ta 的报缺文案；留空 = 默认降级文案</span>
              </div>
              <input v-model="form.customErrorMessage" class="apc__input" type="text" :maxlength="AGENT_TEXT_LIMITS.customErrorMessage" :disabled="busy" />
              <span class="apc__counter">{{ form.customErrorMessage.length }} / {{ AGENT_TEXT_LIMITS.customErrorMessage }} 字</span>
            </div>
            <div class="apc__edit-actions apc__profile-actions">
              <button class="apc__btn apc__btn--primary" type="button" :disabled="busy" @click="saveProfileAll">保存全部</button>
              <button class="apc__btn apc__btn--ghost" type="button" :disabled="busy" @click="cancelProfileEdit">取消</button>
            </div>
          </template>
        </div>
      </section>

      <!-- 对话风格：常开（2026-10-23 统一折叠标准：只有长名单与技术预览折叠） -->
      <section class="apc__sec" data-section="style">
        <div class="apc__row apc__row--head apc__row--noswitch">
          <span
            class="apc__sec-title"
            :title="compact ? '温度决定发散程度，回复长度决定展开程度，emoji 控制表情符号' : undefined"
          >对话风格</span>
          <span class="apc__sec-tag">{{ compact ? styleSummary : '温度 / 回复长度 / emoji' }}</span>
          <button
            v-if="compact && !secOpen('style')" class="apc__edit-btn apc__edit-btn--head"
            type="button" aria-label="编辑 对话风格" :disabled="busy" @click="beginSection('style')"
          ><span class="apc__edit-ico" v-html="PENCIL_SVG" /><span>编辑</span></button>
          <button
            v-else-if="compact" class="apc__edit-btn apc__edit-btn--head"
            type="button" aria-label="完成 对话风格" :disabled="busy" @click="endSection()"
          >完成</button>
        </div>
        <div v-if="secOpen('style')" class="apc__sec-body">
          <div class="apc__row">
            <div class="apc__row-text">
              <span class="apc__label">温度</span>
              <span class="apc__hint">低温偏严谨克制，高温偏活泼发散</span>
            </div>
            <!-- 2026-10-21 用户：「把那种中间有一条圆、带颜色的类型，换成有加号的这种类型，并且里面是有颜色的」——
                 温度从原生滑块换成注册表里的数值件：− 数字 + 与彩色滑块是同一件，三处助手卡同源。 -->
            <AnNumberStepper
              class="apc__temperature"
              :model-value="form.style.temperature"
              :min="0" :max="1" :step="0.1"
              label="温度"
              :disabled="busy"
              @update:model-value="(v: string) => (form.style.temperature = Number(v))"
              @change="saveStyle"
            />
          </div>
          <div class="apc__row">
            <div class="apc__row-text">
              <span class="apc__label">回复长度</span>
              <span class="apc__hint">先给结论还是展开细节</span>
            </div>
            <div class="apc__seg" role="group" aria-label="回复长度">
              <button
                v-for="r in REPLY_LENGTHS" :key="r.value"
                class="apc__seg-btn" :class="{ 'is-on': form.style.replyLength === r.value }"
                type="button" :disabled="busy" @click="pickReplyLength(r.value)"
              >{{ r.label }}</button>
            </div>
          </div>
          <div class="apc__row">
            <div class="apc__row-text">
              <span class="apc__label">使用 emoji</span>
              <span class="apc__hint">关掉后 Ta 保持克制专业，不加表情符号</span>
            </div>
            <AnToggle :model-value="form.style.useEmoji" :disabled="busy"
                      @update:model-value="(v: any) => { form.style.useEmoji = v === true || v === 'true'; saveStyle() }" />
          </div>
        </div>
      </section>

      <!-- 能力：记忆 / 经验 / 知识库合成一块常开分区（行标题仍是各自的名字） -->
      <section class="apc__sec" data-section="ability">
        <div class="apc__row apc__row--head apc__row--noswitch">
          <span
            class="apc__sec-title"
            :title="compact ? '记忆 / 经验 / 知识库的总开关：关掉后对应的读写与检索不参与本轮' : undefined"
          >能力</span>
          <span class="apc__sec-tag">{{ compact ? abilitySummary : '记忆 / 经验 / 知识库' }}</span>
          <button
            v-if="compact && !secOpen('ability')" class="apc__edit-btn apc__edit-btn--head"
            type="button" aria-label="编辑 能力" :disabled="busy" @click="beginSection('ability')"
          ><span class="apc__edit-ico" v-html="PENCIL_SVG" /><span>编辑</span></button>
          <button
            v-else-if="compact" class="apc__edit-btn apc__edit-btn--head"
            type="button" aria-label="完成 能力" :disabled="busy" @click="endSection()"
          >完成</button>
        </div>
        <div v-if="secOpen('ability')" class="apc__sec-body">
          <div class="apc__row apc__row--noswitch">
            <div class="apc__row-text">
              <span class="apc__label">记忆</span>
              <span class="apc__hint">Ta 的长期记忆读写（记忆读写节点按此开关）</span>
            </div>
            <AnToggle :model-value="form.memory" :disabled="busy"
                      @update:model-value="(v: any) => { form.memory = v === true || v === 'true'; saveMemory() }" />
          </div>
          <div class="apc__row apc__row--noswitch">
            <div class="apc__row-text">
              <span class="apc__label">经验</span>
              <span class="apc__hint">沉淀做过的事供后续复用</span>
            </div>
            <AnToggle :model-value="form.experience" :disabled="busy"
                      @update:model-value="(v: any) => { form.experience = v === true || v === 'true'; saveExperience() }" />
          </div>
          <div class="apc__row apc__row--noswitch">
            <div class="apc__row-text">
              <span class="apc__label">知识库</span>
              <span class="apc__hint">Ta 私有的 {{ kbCount }} 篇文档（在知识库工作流里维护）</span>
            </div>
            <AnToggle :model-value="form.knowledge" :disabled="busy"
                      @update:model-value="(v: any) => { form.knowledge = v === true || v === 'true'; saveKnowledge() }" />
          </div>
        </div>
      </section>

      <!-- ⑥ 工具 -->
      <section class="apc__sec" data-section="tools">
        <div class="apc__row apc__row--head apc__row--noswitch">
          <span
            class="apc__sec-title"
            :title="compact ? '决定 Ta 能看见并调用哪些工具；标着「需授权」的还要在白名单里列名' : undefined"
          >工具</span>
          <span class="apc__sec-tag">{{ compact ? toolSummary : `${allowedToolCount}/${toolTotal} 已允许` }}</span>
          <span v-if="!compact" class="apc__sec-tag">
            · {{ allowRestricted ? `危险件 ${allowCount}/${dangerousTools.length} 可批准` : '危险件未设白名单' }}
          </span>
          <button
            v-if="compact && !secOpen('tools')" class="apc__edit-btn apc__edit-btn--head"
            type="button" aria-label="编辑 工具" :disabled="busy" @click="beginSection('tools')"
          ><span class="apc__edit-ico" v-html="PENCIL_SVG" /><span>编辑</span></button>
          <button
            v-else-if="compact" class="apc__edit-btn apc__edit-btn--head"
            type="button" aria-label="完成 工具" :disabled="busy" @click="endSection()"
          >完成</button>
        </div>
        <div v-if="secOpen('tools')" class="apc__sec-body">
          <!-- b 危险工具白名单：与「已允许」两维并列，判定合流在 tool-perms.decideToolCall -->
          <div class="apc__row apc__row--stack">
            <div class="apc__row-text">
              <span class="apc__label">危险工具白名单</span>
              <span class="apc__hint">
                标着「需授权」的 {{ dangerousTools.length }} 件，除本轮会话点批准，还要在这份名单里列名 ——
                名单外的 Ta 连「弹出批准」都不会发生，外部进程自己往请求里塞 <code>allowTools:true</code> 也不作数。
                未设 = 不限制（与存量助手一致）；配了却一个没勾 = 全部不许批准。
              </span>
            </div>
            <div class="apc__seg" role="group" aria-label="危险工具白名单模式">
              <button
                class="apc__seg-btn" :class="{ 'is-on': !allowRestricted }"
                type="button" :disabled="busy" @click="setAllowRestricted(false)"
              >未设（不限）</button>
              <button
                class="apc__seg-btn" :class="{ 'is-on': allowRestricted }"
                type="button" :title="allowRestricted ? '' : '切到「仅所选」会先列入全部危险工具，再逐个取消'"
                :disabled="busy" @click="setAllowRestricted(true)"
              >仅所选{{ allowRestricted ? `（${allowCount}）` : '' }}</button>
            </div>
          </div>
          <template v-if="allowRestricted">
            <div v-for="t in dangerousTools" :key="t.name" class="apc__row apc__row--noswitch" :data-allow-tool="t.name">
              <div class="apc__row-text">
                <span class="apc__label">{{ t.label }}</span>
                <span class="apc__hint">{{ t.name }} · 需授权</span>
              </div>
              <AnToggle :model-value="allowOn(t.name)" :disabled="busy"
                        @update:model-value="(v: any) => toggleAllow(t.name, v === true || v === 'true')" />
            </div>
            <p v-if="!allowCount" class="apc__hint apc__wf-note is-warn">
              名单为空 = Ta 任何危险工具都不会被批准（连弹批准的机会都没有）。
            </p>
          </template>
          <p v-else class="apc__hint apc__wf-note">
            当前未设白名单：{{ dangerousTools.length }} 件危险工具都可以被会话批准 —— 要收窄范围就按上面「仅所选」。
          </p>
          <p v-if="staleToolAllow.length" class="apc__hint apc__wf-note is-warn">
            名单里列着 {{ staleToolAllow.join('、') }} —— 它们不是「需授权」工具，白名单管不到；要收放权限请用下面的开关。
          </p>
          <p v-if="allowDroppedCount" class="apc__hint apc__wf-note is-warn">
            档案里有 {{ allowDroppedCount }} 条读不懂的白名单条目（不是非空字符串），已忽略未删；这里改一次即可清掉。
          </p>
          <div v-for="g in toolGroups" :key="g.group" class="apc__toolgroup">
            <div class="apc__toolgroup-head">
              <span class="apc__toolgroup-name">{{ g.group }}</span>
              <span class="apc__hint">{{ g.entries.length }} 项</span>
            </div>
            <div v-for="t in g.entries" :key="t.name" class="apc__row apc__row--noswitch">
              <div class="apc__row-text">
                <span class="apc__label">{{ t.label }}</span>
                <span class="apc__hint">
                  {{ t.name }}
                  <template v-if="t.dangerous">· 需授权</template>
                  <template v-else-if="t.readonly">· 只读</template>
                  <template v-if="t.requiresNetwork">· 联网</template>
                  <template v-if="t.uncatalogued">· 未编目（目录与该工具没对上）</template>
                </span>
              </div>
              <AnToggle :model-value="toolOn(t.name)" :disabled="busy"
                        @update:model-value="(v: any) => toggleTool(t.name, v === true || v === 'true')" />
            </div>
          </div>
          <p v-if="staleToolDisabled.length" class="apc__hint apc__toolgroup-stale">
            档案里还关着 {{ staleToolDisabled.length }} 项已经不存在的东西：{{ staleToolDisabled.join('、') }}。
            它们关不动任何工具，下次拨动上面任一开关即会清掉。
          </p>
        </div>
      </section>

      <!-- ⑦ 技能启用 -->
      <section class="apc__sec" data-section="skills">
        <div class="apc__row apc__row--head apc__row--noswitch">
          <span
            class="apc__sec-title"
            :title="compact ? '只对这里启用的 /技能 生效；未启用的不会出现在 Ta 的技能清单里' : undefined"
          >技能启用</span>
          <span class="apc__sec-tag">{{ compact ? skillSummary : `${form.skillsEnabled.length}/${skillNames.length}` }}</span>
          <button
            v-if="compact && !secOpen('skills')" class="apc__edit-btn apc__edit-btn--head"
            type="button" aria-label="编辑 技能启用" :disabled="busy" @click="beginSection('skills')"
          ><span class="apc__edit-ico" v-html="PENCIL_SVG" /><span>编辑</span></button>
          <button
            v-else-if="compact" class="apc__edit-btn apc__edit-btn--head"
            type="button" aria-label="完成 技能启用" :disabled="busy" @click="endSection()"
          >完成</button>
        </div>
        <div v-if="secOpen('skills')" class="apc__sec-body">
          <div v-for="sk in skillNames" :key="sk" class="apc__row apc__row--noswitch">
            <div class="apc__row-text"><span class="apc__label">/{{ sk }}</span></div>
            <AnToggle :model-value="form.skillsEnabled.includes(sk)" :disabled="busy"
                      @update:model-value="(v: any) => { const on = v === true || v === 'true'; form.skillsEnabled = on ? [...form.skillsEnabled, sk] : form.skillsEnabled.filter((x) => x !== sk); saveSkills() }" />
          </div>
          <p v-if="!skillNames.length" class="apc__hint">/skills 目录暂无技能</p>
        </div>
      </section>

      <!-- 负责的工作流（正向授权）：一图一角色是一条事实，故每页一行三态而非两个清单 -->
      <section class="apc__sec" data-section="workflows">
        <div class="apc__row apc__row--head apc__row--noswitch">
          <span
            class="apc__sec-title"
            :title="compact ? '限定 Ta 能操作的工作流；不设 = 不限制' : undefined"
          >负责的工作流</span>
          <span class="apc__sec-tag">{{ compact ? workflowSummary : (form.workflowsOwned.length ? `${form.workflowsOwned.length} 张` : '未设专责（不限）') }}</span>
          <button
            v-if="compact && !secOpen('workflows')" class="apc__edit-btn apc__edit-btn--head"
            type="button" aria-label="编辑 负责的工作流" :disabled="busy" @click="beginSection('workflows')"
          ><span class="apc__edit-ico" v-html="PENCIL_SVG" /><span>编辑</span></button>
          <button
            v-else-if="compact" class="apc__edit-btn apc__edit-btn--head"
            type="button" aria-label="完成 负责的工作流" :disabled="busy" @click="endSection()"
          >完成</button>
        </div>
        <div v-if="secOpen('workflows')" class="apc__sec-body">
          <p class="apc__hint apc__wf-note">
            设了清单之后，Ta 的 <code>workflow_run</code> / <code>workflow_run_node</code> 只许碰清单内的图，越权会被拒并列出清单；
            不设 = 不限制。主责/协助今天同为放行依据，差别先在界面上立住，供后续按角色分级。
          </p>
          <p v-if="workflowDocsFailed" class="apc__hint apc__wf-note is-warn">
            工作流清单没取到（检查后端连接）。已有授权仍然生效，只是这里改不了。
          </p>
          <div v-for="w in workflowDocs" :key="w.page" class="apc__row apc__row--noswitch">
            <div class="apc__row-text">
              <span class="apc__label">{{ w.name }}</span>
              <span class="apc__hint">{{ w.page }} · {{ w.nodeCount }} 节点 / {{ w.edgeCount }} 连线</span>
            </div>
            <div class="apc__seg" role="group" aria-label="该图的角色">
              <button
                v-for="c in WORKFLOW_ROLE_CHOICES" :key="c.value || 'none'"
                class="apc__seg-btn" :class="{ 'is-on': (roleOf(w.page) ?? '') === c.value }"
                type="button" :title="c.hint" :disabled="busy" @click="setWorkflowRole(w.page, c.value)"
              >{{ c.label }}</button>
            </div>
          </div>
          <p v-if="!workflowDocs.length && !workflowDocsFailed" class="apc__hint apc__wf-note">data/workflows/ 下暂无工作流文档</p>
          <p v-if="ownedDroppedCount" class="apc__hint apc__wf-note is-warn">
            档案里有 {{ ownedDroppedCount }} 条读不懂的授权记录（缺 page 或 role 不是 owner/support），已忽略未删；改一次任一档位即可清掉。
          </p>
        </div>
      </section>

      <!-- 进阶那四项已并入上面的「身份与人格」（2026-10-23 用户口径：不再单开一个折叠区） -->

      <p v-if="notice" class="apc__notice" role="status">{{ notice }}</p>
      <!-- 换头像的入口不止「基本」区一处：助手节点把摘要头的头像接到 openAvatarPicker()，
           所以这枚文件框必须挂在根上 —— 放进「基本」区会被 hide-basic 一起摘掉。 -->
      <input ref="fileInputEl" class="apc__file" type="file" accept="image/png,image/jpeg,image/webp" @change="onPickAvatar" />
      <ImageCropModal v-if="cropOpen" :src="cropSrc" @confirm="onCropConfirm" @cancel="cropOpen = false" />
    </template>
  </div>
</template>

<style scoped>
/* token 全走 --an-*（双主题），三处界面共用本组件 ⇒ 外观不可能再分叉 */
.apc { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
/* 分区导航：设置页很长，工具 / 技能 / 工作流不该靠「一直往下滚」才找得到 */
.apc__nav {
  position: sticky; top: 0; z-index: 2;
  display: flex; align-items: center; gap: 4px;
  margin: -2px 0 2px; padding: 6px 2px;
  background: var(--an-background, transparent);
  overflow-x: auto; scrollbar-width: none;
}
.apc__nav::-webkit-scrollbar { display: none; }
.apc__nav-btn {
  flex: 0 0 auto;
  height: 24px; padding: 0 9px;
  border: 1px solid var(--an-border); border-radius: var(--an-radius-pill);
  background: var(--an-card); color: var(--an-muted-foreground);
  font-size: var(--an-text-xs); cursor: pointer; white-space: nowrap;
}
.apc__nav-btn:hover { color: var(--an-card-foreground); }
.apc__nav-btn.is-active {
  border-color: transparent;
  background: var(--an-primary, #2d9089); color: #fff;
}
/* 锚点落点别被吸顶导航盖住 */
.apc__sec { scroll-margin-top: 34px; }
.apc__empty {
  padding: 16px; border: 1px dashed var(--an-border);
  border-radius: var(--an-avatar-radius); color: var(--an-muted-foreground); font-size: var(--an-text-sm); text-align: center;
}

.apc__sec { border: 1px solid var(--an-border); border-radius: var(--an-avatar-radius); overflow: hidden; }
/* 行原语：左标题+说明，右控件（对齐参考 SettingsRow） */
.apc__row {
  display: flex; align-items: center; gap: 12px; width: 100%;
  padding: 8px 10px; border: none; background: transparent; text-align: left;
  font-family: inherit; color: var(--an-card-foreground);
}
.apc__row + .apc__row { border-top: 1px solid var(--an-divider, rgba(255, 255, 255, 0.06)); }
.apc__row--stack { flex-direction: column; align-items: stretch; gap: 6px; }
.apc__row--head { cursor: default; }
.apc__row--noswitch { cursor: default; }
.apc__row-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1; }
.apc__sec-title { font-size: var(--an-text-sm); font-weight: 600; }
.apc__label { font-size: var(--an-text-sm); color: var(--an-card-foreground); }
.apc__hint { font-size: var(--an-text-xs); color: var(--an-muted-foreground); }
.apc__sec-tag { font-size: var(--an-text-xs); color: var(--an-muted-foreground); }
/* 身份行住在共用件里（AssistantIdentityRow）：这里只给它留出与旧「基本」块同一档的留白 */
.apc__basic-id { padding: 10px; }
.aid + .apc__row { border-top: 1px solid var(--an-divider, rgba(255, 255, 255, 0.06)); }
/* 笔 = 与「上传图片」同一档的幽灵小胶囊（图标 + 字），不再是浮着的一枚裸图标 */
.apc__edit-btn {
  display: inline-flex; align-items: center; gap: 4px; flex: none; height: 24px; padding: 0 8px;
  border-radius: var(--an-radius-mm); border: 1px solid var(--an-border);
  background: transparent; color: var(--an-muted-foreground);
  font-family: inherit; font-size: var(--an-text-xs); cursor: pointer;
}
.apc__edit-btn:hover:not(:disabled) { color: var(--an-primary, #2d9089); border-color: var(--an-primary, #2d9089); }
.apc__edit-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.apc__edit-ico { display: inline-flex; }
.apc__edit-ico svg { width: 13px; height: 13px; }
/* 节点内嵌态（2026-11-15）：分区头 = 标题（hover 出说明）+ 一行摘要 + 编辑；
   默认只读，点「编辑」才把控件摊开 —— 说明文字一律不再占正文。 */
.apc--compact { gap: 6px; }
.apc--compact .apc__row--head { gap: 8px; }
.apc--compact .apc__sec-tag {
  flex: 1 1 auto; min-width: 0;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  text-align: right;
}
.apc__edit-btn--head { margin-left: 4px; flex: 0 0 auto; }
.apc--compact .apc__row-text > .apc__hint { display: none; }
.apc--compact .apc__row-text > .apc__hint--keep { display: block; }
.apc--compact .apc__profile-foot .apc__hint { display: none; }
.apc--compact .apc__wf-note:not(.is-warn) { display: none; }
/* 人格默认按 Markdown 只读渲染（与聊天正文同一排版），高度封顶、超出可滚 */
.apc__md {
  padding: 8px 10px;
  max-height: 260px;
  overflow-y: auto;
  font-size: var(--an-text-sm);
  line-height: 1.65;
  color: var(--an-card-foreground);
}
.apc__md :deep(p) { margin: 0 0 8px; }
.apc__md :deep(ul), .apc__md :deep(ol) { margin: 0 0 8px; padding-left: 18px; }
.apc__md :deep(h1) { font-size: var(--an-text-lg); }
.apc__md :deep(h2) { font-size: var(--an-text-lg); }
.apc__md :deep(h3) { font-size: var(--an-text-base2); }
.apc__edit-box { display: flex; flex-direction: column; gap: 6px; padding: 0 10px 10px; }
.apc__edit-actions { display: flex; gap: 6px; }
.apc__btn--primary { background: var(--an-primary, #2d9089); color: var(--an-primary-foreground, #ffffff); }
.apc__btn--primary:hover:not(:disabled) { filter: brightness(1.08); }
/* 编辑态：一格一字段，字数读数与上限同排（预览态不摊这些） */
.apc__field { display: flex; flex-direction: column; gap: 6px; padding: 8px 10px; }
.apc__field + .apc__field { border-top: 1px solid var(--an-divider, rgba(255, 255, 255, 0.06)); }
.apc__counter { font-size: var(--an-text-xs); color: var(--an-muted-foreground); align-self: flex-end; }
.apc__profile-foot { display: flex; align-items: center; gap: 8px; padding: 8px 10px; }
.apc__profile-foot .apc__hint { flex: 1; min-width: 0; }
.apc__profile-actions { padding: 0 10px 10px; }
.apc__sec-body { display: flex; flex-direction: column; }
/* 工具分区按目录分组：组头只是标签，不是可点折叠的行（整区的开关在分区标题上） */
.apc__toolgroup + .apc__toolgroup { border-top: 1px solid var(--an-divider, rgba(255, 255, 255, 0.06)); }
.apc__toolgroup-head {
  display: flex; align-items: baseline; gap: 8px;
  padding: 8px 10px 2px;
}
/* 组名比分区标题低一档（分区标题用 .apc__sec-title，同字号会 flatten 层级） */
.apc__toolgroup-name {
  font-size: var(--an-text-xs); font-weight: 600;
  color: var(--an-muted-foreground);
  letter-spacing: 0.02em;
}
.apc__toolgroup-stale { padding: 8px 10px 10px; }
/* 负责的工作流：分区里的说明行（复用既有 token，不新增颜色档位） */
.apc__wf-note { padding: 6px 10px 8px; line-height: 1.55; }
.apc__wf-note code { font-family: var(--font-family-mono); font-size: var(--an-text-xs); }
.apc__wf-note.is-warn { color: var(--an-danger-fg, #b3261e); }
.apc__sec-body .apc__row:first-child { border-top: 1px solid var(--an-divider, rgba(255, 255, 255, 0.06)); }

.apc__input, .apc__textarea, .apc__select {
  padding: 6px 8px; border-radius: var(--an-radius-mm); min-width: 0;
  border: 1px solid var(--an-border);
  background: var(--an-card, #18181a); color: var(--an-card-foreground);
  font-size: var(--an-text-sm); font-family: inherit; outline: none;
}
.apc__textarea { resize: both; line-height: 1.6; width: 100%; }
.apc__input:focus, .apc__textarea:focus, .apc__select:focus { border-color: var(--an-primary, #2d9089); }
.apc__select { max-width: 220px; }

/* 温度那一格只定宽（版面）；盒子/加减钮/彩色滑块全由 .an-number-step 一处画 */
.apc__temperature { width: 200px; flex: 0 0 auto; }

.apc__seg { display: inline-flex; border: 1px solid var(--an-border); border-radius: var(--an-radius-md); overflow: hidden; flex-shrink: 0; }
.apc__seg-btn {
  padding: 4px 12px; border: none; background: transparent; cursor: pointer;
  color: var(--an-muted-foreground); font-size: var(--an-text-xs); font-family: inherit;
}
.apc__seg-btn.is-on { background: var(--an-primary, #2d9089); color: #fff; }


/* 接管角标的宿主容器随身份行搬进共用件 AssistantIdentityRow（它的 .aid__slot 就是那层）。 */
.apc__file { display: none; }
.apc__btn {
  align-self: flex-start; padding: 5px 12px; border-radius: var(--an-radius-mm); font-size: var(--an-text-sm); cursor: pointer;
  border: 1px solid transparent; font-family: inherit;
}
.apc__btn--ghost { border-color: var(--an-border); background: transparent; color: var(--an-card-foreground); }
.apc__btn--ghost:hover { border-color: var(--an-primary, #2d9089); }
.apc__btn:disabled { opacity: 0.5; cursor: not-allowed; }
.apc__pre {
  margin: 0; padding: 8px 10px; border-radius: var(--an-radius-md); max-height: 200px; overflow: auto;
  background: var(--an-input, rgba(255, 255, 255, 0.03)); color: var(--an-muted-foreground);
  font-size: var(--an-text-xs); line-height: 1.5; white-space: pre-wrap; word-break: break-word;
}
.apc__sec-body .apc__pre { border-top: 1px solid var(--an-divider, rgba(255, 255, 255, 0.06)); border-radius: 0; }
.apc__notice { margin: 0; padding: 0 2px; font-size: var(--an-text-xs); color: var(--an-primary, #2d9089); }
</style>
