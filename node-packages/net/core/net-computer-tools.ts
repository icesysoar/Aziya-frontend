/**
 * computer-tools.ts — 桌面操控工具族（2026-10-07，对齐 Qoder CN 电脑操控）。
 * 与 browser_* 的靶子不同：CDP 送进页面里；17 件 computer_* 的靶子是操作系统桌面（屏幕读数/窗口清单/
 * 前台/启动/鼠标/键盘/值输入/截图/次级动作/步骤连跑）。执行路径只有一条：转调 runAutomationAction
 * （auto.os_*）→ runDesktopOp；本文件不 import desktop-control，静态引入 Node-only 模块会让 vite build 失败。
 * 三条运行期事实：只落地 Windows（其它平台点名做不到）· 键鼠是全局的（先 activate_window）·
 * 点击会真挪用户鼠标 ⇒ 每一件动真格的都挂 dangerous，审批闸在前拦。
 */
import type { AgentTool } from '../../tool/core/tool-registry.ts'
// 动作面的调用口经宿主注入（不 import mock 应用代码：rollup 会跟着动态 import 把它打进浏览器包）
import { runAutomation } from '../../automation/core/automation-host.ts'
/** routes-automation 的信封形状（动作层自己的约定：{ok, error?, outputs?}） */
type ActionEnvelope = { ok: boolean; error?: string; outputs?: Record<string, string> }

/**
 * 执行一条 auto.os_* 动作。「动作没成」翻成**抛错**（agent-loop 统一转成 isError 回灌给模型），
 * 工具层不返回假成功（§1.6）。成功就原样交出 outputs —— 键名是那批动作的契约，这一层不改名。
 * ⚠️ 动态 import 的理由见文件头那条。
 */
async function runAction(action: string, params: Record<string, unknown>): Promise<Record<string, string>> {
  return runAutomation(action, params)
}

/** 可选数字：没给 / 空 / 不是数字 ⇒ undefined（让后端按自己的缺省走，这里不写第二份缺省值） */
function num(v: unknown): number | undefined {
  if (v === undefined || v === null || v === '') return undefined
  const n = Number(v)
  return Number.isFinite(n) ? n : undefined
}

/** 去掉值为 undefined/null 的键：「没给这个参数」与「给了空值」是两件事 */
function compact(o: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null) out[k] = v
  return out
}

/**
 * 屏幕坐标必填。缺了就点名拒：后端那侧 `Number(undefined)||0` 会把一次漏传变成
 * 「在屏幕左上角 (0,0) 点了一下」—— 那是最坏的一种静默（动的是用户的真鼠标）。
 */
function needPoint(args: Record<string, unknown>, names = ['x', 'y']): { x: number; y: number } {
  const got = names.map((n) => num(args?.[n]))
  if (got.some((v) => v === undefined)) {
    throw new Error(`${names.join(' / ')} 必须是数字（屏幕像素坐标，可从 computer_screen_info 或 computer_screenshot 上量）`
      + ` —— 收到 ${names.map((n) => `${n}=${JSON.stringify(args?.[n])}`).join('、')}（漏传坐标就等于把鼠标甩到 (0,0)）`)
  }
  return { x: got[0] as number, y: got[1] as number }
}

/** 键鼠类动作共用的一句提醒：焦点决定一切（描述里必须说，否则模型会以为参数里带了窗口名就打到那个窗口） */
const FOCUS_NOTE = '输入落在**此刻拥有键盘焦点**的那个控件上，所以先用 computer_activate_window 把目标窗口带到前台，否则字会打进别的程序里。'

const computerScreenInfoTool: AgentTool = {
  name: 'computer_screen_info',
  description:
    '读屏幕读数：主屏分辨率、虚拟桌面范围（多屏时的总包围盒）与当前鼠标指针位置。无需参数。' +
    '动手之前先拿它定一下坐标范围（只读，不改任何东西）。',
  parameters: { type: 'object', properties: {}, required: [] },
  concurrencySafe: true,
  async execute() {
    return runAction('auto.os_screen', {})
  },
}

const computerListAppsTool: AgentTool = {
  name: 'computer_list_apps',
  description:
    '列出正在运行的程序（APPS = [{name,pids,count,windows}]：进程名、pid、进程数与它的主窗口标题）。无需参数。' +
    '用来判断「那个程序开没开」、以及拿 pid 当 computer_get_window 的 which。',
  parameters: { type: 'object', properties: {}, required: [] },
  concurrencySafe: true,
  async execute() {
    return runAction('auto.os_list_apps', {})
  },
}

const computerListWindowsTool: AgentTool = {
  name: 'computer_list_windows',
  description:
    '列出桌面窗口清单（WINDOWS = [{hwnd,title,class,pid,process,visible,minimized,foreground,x,y,w,h}]）。无需参数。' +
    '随后要针对哪个窗口动手，就把它的 hwnd（或标题片段、进程名）填进 which。',
  parameters: { type: 'object', properties: {}, required: [] },
  concurrencySafe: true,
  async execute() {
    return runAction('auto.os_list_windows', {})
  },
}

const computerGetWindowTool: AgentTool = {
  name: 'computer_get_window',
  description:
    '读单个窗口的信息（标题、类名、pid、是否前台/最小化、屏幕矩形）。which 给窗口句柄 hwnd、pid、' +
    '标题片段或进程名皆可；留空取当前前台窗口。只读。',
  parameters: {
    type: 'object',
    properties: { which: { type: 'string', description: 'hwnd / pid / 标题片段 / 进程名；留空 = 当前前台窗口' } },
    required: [],
  },
  concurrencySafe: true,
  async execute(args: Record<string, unknown>) {
    return runAction('auto.os_get_window', { which: String(args?.which || '').trim() })
  },
}

const computerGetWindowStateTool: AgentTool = {
  name: 'computer_get_window_state',
  description:
    '读一个窗口内的控件树（UI Automation）：回 INFO（窗口本身 + rectsUsable）+ ELEMENTS（[{name,control,depth,x,y,w,h}] 的 JSON 文本）' +
    '与 truncated。which 见上（留空取前台）；max 控制最多几个（缺省 80）。只读。' +
    '要点：ELEMENTS 里 w/h 为 0 的是界外或被虚拟化的节点，坐标不可点，要跳过；' +
    'INFO.rectsUsable=false 表示这批一个真实矩形都没有，此时改用 computer_screenshot 看图 + 窗口矩形估坐标，' +
    '别照 ELEMENTS 的 (0,0) 去点（那会点到别人窗口上）。',
  parameters: {
    type: 'object',
    properties: {
      which: { type: 'string', description: 'hwnd / pid / 标题片段 / 进程名；留空 = 当前前台窗口' },
      max: { type: 'number', description: '最多列几个控件（缺省 80）' },
    },
    required: [],
  },
  concurrencySafe: true,
  async execute(args: Record<string, unknown>) {
    return runAction('auto.os_get_window_state', compact({ which: String(args?.which || '').trim(), max: num(args?.max) }))
  },
}

const computerActivateWindowTool: AgentTool = {
  name: 'computer_activate_window',
  description:
    '把某个窗口带到前台（还原最小化并设为前台窗口），于是随后的键鼠输入才落得进它。' +
    '需要 which（hwnd / pid / 标题片段 / 进程名）—— 不给 which 就是「把前台让给谁」都没说清，当场拒。' +
    '敲字、按键、点控件之前几乎都该先调这一件。',
  parameters: {
    type: 'object',
    properties: { which: { type: 'string', description: 'hwnd / pid / 标题片段 / 进程名' } },
    required: ['which'],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    const which = String(args?.which || '').trim()
    if (!which) throw new Error('which 不能为空 —— 要带哪个窗口到前台得说清楚（先用 computer_list_windows 看清单）')
    return runAction('auto.os_activate_window', { which })
  },
}

const computerLaunchAppTool: AgentTool = {
  name: 'computer_launch_app',
  description:
    '启动一个程序：target 给可执行路径或系统认得的命令（如 notepad / msedge / 绝对路径），args 是命令行参数原文。' +
    '回 PID。只会按你给的目标启动，不顺手关别的窗口。启动后要看它的窗口就用 computer_get_window（which 给进程名或 pid）。',
  parameters: {
    type: 'object',
    properties: {
      target: { type: 'string', description: '程序名或可执行文件路径' },
      args: { type: 'string', description: '传给程序的命令行参数（可选）' },
    },
    required: ['target'],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    const target = String(args?.target || '').trim()
    if (!target) throw new Error('target 不能为空（启动程序必须给出程序名或路径）')
    return runAction('auto.os_launch_app', compact({ target, args: String(args?.args || '').trim() }))
  },
}

const computerMoveMouseTool: AgentTool = {
  name: 'computer_move_mouse',
  description:
    '把系统鼠标指针移到屏幕坐标 (x, y)。需要两个数字坐标（像素，取自 computer_screen_info 的分辨率或截图）。' +
    '只挪指针、不按键；要点击用 computer_click。',
  parameters: {
    type: 'object',
    properties: {
      x: { type: 'number', description: '屏幕 x 坐标（像素）' },
      y: { type: 'number', description: '屏幕 y 坐标（像素）' },
    },
    required: ['x', 'y'],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    return runAction('auto.os_move_mouse', needPoint(args))
  },
}

const computerClickTool: AgentTool = {
  name: 'computer_click',
  description:
    '在屏幕坐标 (x, y) 上真点一下：会先把**用户屏幕上的那只鼠标指针挪过去**再按（不是后台发消息），' +
    'button=left|right|middle，clicks=2 即双击。需要数字 x/y。' +
    '点之前通常需要 computer_activate_window 把目标窗口带到前台。',
  parameters: {
    type: 'object',
    properties: {
      x: { type: 'number', description: '屏幕 x 坐标（像素）' },
      y: { type: 'number', description: '屏幕 y 坐标（像素）' },
      button: { type: 'string', description: 'left（缺省）/ right / middle' },
      clicks: { type: 'number', description: '点击次数，2 = 双击（缺省 1）' },
    },
    required: ['x', 'y'],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    const p = needPoint(args)
    return runAction('auto.os_click', compact({ ...p, button: String(args?.button || '').trim(), clicks: num(args?.clicks) }))
  },
}

const computerDragTool: AgentTool = {
  name: 'computer_drag',
  description:
    '从屏幕坐标 (x1,y1) 按住拖到 (x2,y2)（真鼠标按下-移动-释放，中间步数 steps 可调，缺省 12）。' +
    '需要四个数字坐标。目标控件的矩形从 computer_get_window_state 的 ELEMENTS 里取。',
  parameters: {
    type: 'object',
    properties: {
      x1: { type: 'number', description: '起点 x（像素）' },
      y1: { type: 'number', description: '起点 y（像素）' },
      x2: { type: 'number', description: '终点 x（像素）' },
      y2: { type: 'number', description: '终点 y（像素）' },
      steps: { type: 'number', description: '中间移动步数（越多越像人手 slow drag，缺省 12）' },
    },
    required: ['x1', 'y1', 'x2', 'y2'],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    const a = needPoint(args, ['x1', 'y1'])
    const b = needPoint(args, ['x2', 'y2'])
    return runAction('auto.os_drag', compact({ x1: a.x, y1: a.y, x2: b.x, y2: b.y, steps: num(args?.steps) }))
  },
}

const computerScrollTool: AgentTool = {
  name: 'computer_scroll',
  description:
    '在屏幕坐标 (x, y) 上滚滚轮（amount 为格数，正数向上、负数向下，缺省 3）。' +
    '需要数字 x/y —— 滚轮落在坐标所在的那个控件上，所以位置要对着目标窗口。',
  parameters: {
    type: 'object',
    properties: {
      x: { type: 'number', description: '屏幕 x 坐标（像素）' },
      y: { type: 'number', description: '屏幕 y 坐标（像素）' },
      amount: { type: 'number', description: '滚动格数：正数向上、负数向下（缺省 3）' },
    },
    required: ['x', 'y'],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    const p = needPoint(args)
    return runAction('auto.os_scroll', compact({ ...p, amount: num(args?.amount) }))
  },
}

const computerTypeTextTool: AgentTool = {
  name: 'computer_type_text',
  description:
    `往当前焦点控件敲入一段文本（SendInput 的 Unicode 路径，中文与符号原样进，不碰系统剪贴板）。需要 text。` + FOCUS_NOTE +
    '它只负责「把字打进去」，不改字段真值、也不清空原有内容 —— 要替换现有值用 computer_set_value。',
  parameters: {
    type: 'object',
    properties: { text: { type: 'string', description: '要输入的文本' } },
    required: ['text'],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    const text = String(args?.text ?? '')
    if (!text) throw new Error('text 为空 —— 没有要输入的文本，别让它回一句「已输入」')
    return runAction('auto.os_type_text', { text })
  },
}

const computerPressKeyTool: AgentTool = {
  name: 'computer_press_key',
  description:
    '按一个键或组合键（Enter / Tab / Esc / Alt+Tab / Ctrl+S / Win+D 这类）。需要 combo。' + FOCUS_NOTE +
    '它按的是全局键盘，不校验「这个快捷键会不会改掉用户的东西」—— 快捷键的后果由你在调用前确认。',
  parameters: {
    type: 'object',
    properties: { combo: { type: 'string', description: '键名或组合键，如 Enter / Alt+F4 / Ctrl+Shift+Esc' } },
    required: ['combo'],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    const combo = String(args?.combo || '').trim()
    if (!combo) throw new Error('combo 不能为空（要给键名，如 Enter / Ctrl+A / Alt+F4）')
    return runAction('auto.os_press_key', { combo })
  },
}

const computerSetValueTool: AgentTool = {
  name: 'computer_set_value',
  description:
    '把值写进屏幕坐标 (x, y) 处那个输入框：先点它拿焦点，再 Ctrl+A + Delete 清掉原值，然后输入 text。' +
    '需要数字 x/y 与 text（清空就给空串）。比 computer_type_text 更适合「改一个字段的现有内容」，' +
    '但它会真覆盖原值 —— 位置点错就等于往别的框里写。',
  parameters: {
    type: 'object',
    properties: {
      x: { type: 'number', description: '输入框所在的屏幕 x 坐标（像素）' },
      y: { type: 'number', description: '输入框所在的屏幕 y 坐标（像素）' },
      text: { type: 'string', description: '要写进去的文本（空串 = 清空该框）' },
    },
    required: ['x', 'y', 'text'],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    const p = needPoint(args)
    if (args?.text === undefined || args?.text === null) throw new Error('text 不能缺（想清空就显式给空串）—— 不猜你要写什么')
    return runAction('auto.os_set_value', { ...p, text: String(args.text) })
  },
}

const computerScreenshotTool: AgentTool = {
  name: 'computer_screenshot',
  description:
    '截一张屏幕图并落 png，回 PATH。which 给窗口（hwnd/pid/标题片段）就只截那个窗口，留空截整个虚拟桌面；' +
    'path 想指定就得是绝对路径，留空由驱动落到它自己的临时目录。' +
    '需要看桌面现状时用它是对的，但读控件比它便宜（computer_get_window_state）。',
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'png 落盘的绝对路径；留空 = 驱动自己的临时落点' },
      which: { type: 'string', description: '只截这个窗口：hwnd / pid / 标题片段 / 进程名；留空 = 整屏' },
    },
    required: [],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    return runAction('auto.os_screenshot', compact({ path: String(args?.path || '').trim(), which: String(args?.which || '').trim() }))
  },
}

const computerSecondaryActionTool: AgentTool = {
  name: 'computer_secondary_action',
  description:
    '主点击之外的那批动作，一个口子收：action = right_click / double_click / middle_click / scroll_up / scroll_down / ' +
    'move_mouse / read_elements。坐标类要 x（+y，read_elements 用 which 与 max）。' +
    '与专用件的分工是「少一次往返」：一条动作序列里只想点右键就直接调这里，不必先 move 再 click。',
  parameters: {
    type: 'object',
    properties: {
      action: { type: 'string', description: 'right_click | double_click | middle_click | scroll_up | scroll_down | move_mouse | read_elements' },
      x: { type: 'number', description: '屏幕 x 坐标（坐标类动作必填）' },
      y: { type: 'number', description: '屏幕 y 坐标（坐标类动作必填）' },
      amount: { type: 'number', description: 'scroll_up / scroll_down 的格数（缺省 3）' },
      which: { type: 'string', description: 'read_elements 用：hwnd / pid / 标题片段；留空 = 前台窗口' },
      max: { type: 'number', description: 'read_elements 用：最多几个控件（缺省 80）' },
    },
    required: ['action'],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    const action = String(args?.action || '').trim()
    if (!action) {
      throw new Error('action 不能为空（可用：right_click / double_click / middle_click / scroll_up / scroll_down / move_mouse / read_elements）')
    }
    return runAction('auto.os_secondary_action', compact({
      action,
      x: num(args?.x), y: num(args?.y), amount: num(args?.amount),
      which: String(args?.which || '').trim(), max: num(args?.max),
    }))
  },
}

const computerRunStepsTool: AgentTool = {
  name: 'computer_run_steps',
  description:
    '把一串桌面动作按顺序跑完（一次调用办完一件小事）。steps = [{op,args}] 的数组，op 取值：' +
    'screen / list_apps / list_windows / get_window / get_window_state / activate_window / launch_app / move_mouse / ' +
    'click / drag / scroll / type_text / press_key / set_value / screenshot / secondary_action，args 与各专用件同参数。' +
    '某一步失败就**停下并回「停在第几步、为什么」**，不假装全做完了 —— 所以别把不可逆的动作排在后面还指望回滚。',
  parameters: {
    type: 'object',
    properties: {
      steps: {
        type: 'array',
        description: '步骤数组 [{op,args}]，逐个按 runDesktopOp 的参数口径给（如 {"op":"click","args":{"x":100,"y":200}}）',
      },
    },
    required: ['steps'],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    const raw = args?.steps
    if (!Array.isArray(raw) || !raw.length) {
      throw new Error('steps 必须是非空数组（形状 [{"op":"activate_window","args":{"which":"记事本"}},{"op":"type_text","args":{"text":"你好"}}]）')
    }
    return runAction('auto.os_run_steps', { steps: JSON.stringify(raw) })
  },
}

/**
 * 桌面操控族（17 件）。顺序按用法排：**先读（屏幕/程序/窗口/控件）→ 再带前台 → 然后动鼠标键盘 →
 * 最后截图与成串步骤**。只读五件在前是有意的（模型对靠前的工具更敏感，先看清再动手才是想要的路径）；
 * 动真格的 12 件全部挂 dangerous，审批闸在前面拦，跨平台边界由驱动层点名「做不到」而不是返回空表。
 * 名册与运行期事实的真相源在这里；中文名/分组/只读在 `tool-catalog.ts`，两边由契约锁对账。
 */
export const computerTools: AgentTool[] = [
  computerScreenInfoTool, computerListAppsTool, computerListWindowsTool, computerGetWindowTool,
  computerGetWindowStateTool, computerActivateWindowTool, computerLaunchAppTool, computerMoveMouseTool,
  computerClickTool, computerDragTool, computerScrollTool, computerTypeTextTool, computerPressKeyTool,
  computerSetValueTool, computerScreenshotTool, computerSecondaryActionTool, computerRunStepsTool,
]
