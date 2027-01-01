export const SHELL_AUTOMATION_VERSION = 7

export const SHELL_AUTOMATION_TOOLS = [
  {
    name: 'shell_capabilities',
    description: 'Discover the Aziya shell automation version, available commands, mounted canvas state and current workflow.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'shell_snapshot',
    description: 'Read the current workflow graph: all nodes, widget values, positions and edges.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'shell_workflow_list',
    description: 'List workflows available in the current application shell.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'shell_workflow_open',
    description: 'Open a workflow by its exact type or id.',
    inputSchema: {
      type: 'object',
      properties: { workflow: { type: 'string', minLength: 1 } },
      required: ['workflow'],
      additionalProperties: false,
    },
  },
  {
    name: 'shell_node_catalog',
    description: 'List available node types with their input/output ports and widget schema.',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string' } },
      additionalProperties: false,
    },
  },
  {
    name: 'shell_node_add',
    description: 'Add a node to the current canvas using the same node factory as the UI. This only changes in-memory state: call shell_save to persist, otherwise the node is lost on reload.',
    inputSchema: {
      type: 'object',
      properties: {
        type: { type: 'string', minLength: 1 },
        x: { type: 'number' },
        y: { type: 'number' },
        widgets: { type: 'object' },
      },
      required: ['type'],
      additionalProperties: false,
    },
  },
  {
    name: 'shell_node_update',
    description: 'Update node widget values and/or canvas position.',
    inputSchema: {
      type: 'object',
      properties: {
        nodeId: { type: 'string', minLength: 1 },
        widgets: { type: 'object' },
        boardOnly: { type: 'boolean' },
        position: {
          type: 'object',
          properties: { x: { type: 'number' }, y: { type: 'number' } },
          required: ['x', 'y'],
          additionalProperties: false,
        },
      },
      required: ['nodeId'],
      additionalProperties: false,
    },
  },
  {
    name: 'shell_node_remove',
    description: 'Remove a node and all edges attached to it.',
    inputSchema: {
      type: 'object',
      properties: { nodeId: { type: 'string', minLength: 1 } },
      required: ['nodeId'],
      additionalProperties: false,
    },
  },
  {
    name: 'shell_edge_connect',
    description: 'Connect two nodes using the same edge writer as the canvas. Handles accept either the exact handle id (type:port:PTYPE) or a bare port name; errors list the available handles.',
    inputSchema: {
      type: 'object',
      properties: {
        source: { type: 'string', minLength: 1 },
        target: { type: 'string', minLength: 1 },
        sourceHandle: { type: 'string' },
        targetHandle: { type: 'string' },
      },
      required: ['source', 'target'],
      additionalProperties: false,
    },
  },
  {
    name: 'shell_edge_disconnect',
    description: 'Remove one edge by id.',
    inputSchema: {
      type: 'object',
      properties: { edgeId: { type: 'string', minLength: 1 } },
      required: ['edgeId'],
      additionalProperties: false,
    },
  },
  {
    name: 'shell_run',
    description: 'Run the current graph or a selected node plus its ancestors through the existing execution engine.',
    inputSchema: {
      type: 'object',
      properties: { targetIds: { type: 'array', items: { type: 'string' } } },
      additionalProperties: false,
    },
  },
  {
    name: 'shell_save',
    description: 'Save the current workflow through the existing UI persistence path.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'shell_undo',
    description: 'Undo the last canvas change.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'shell_redo',
    description: 'Redo the last undone canvas change.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'shell_verify',
    description: 'Validate node ids, edge endpoints, port handles, duplicate edges and graph cycles without executing the graph.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'shell_graph_export',
    description: 'Export the current canvas as a plain JSON graph document (nodes, positions, widget values and edges) for scenario export checks.',
    inputSchema: {
      type: 'object',
      properties: { pretty: { type: 'boolean' } },
      additionalProperties: false,
    },
  },
  {
    name: 'shell_batch',
    description: 'Run several shell automation commands in order. Stops on the first error by default.',
    inputSchema: {
      type: 'object',
      properties: {
        operations: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            properties: {
              command: { type: 'string', minLength: 1 },
              args: { type: 'object' },
            },
            required: ['command'],
            additionalProperties: false,
          },
        },
        stopOnError: { type: 'boolean', default: true },
      },
      required: ['operations'],
      additionalProperties: false,
    },
  },
  {
    name: 'shell_node_enable',
    description: 'Enable or disable a node on the current canvas. Disable writes data.bypass=true (short-circuits edges, does not delete data or edges).',
    inputSchema: {
      type: 'object',
      properties: {
        nodeId: { type: 'string', minLength: 1 },
        enabled: { type: 'boolean' },
      },
      required: ['nodeId', 'enabled'],
      additionalProperties: false,
    },
  },
  {
    name: 'shell_app_block_move',
    description: 'Move an application-state block (node panel) to a column: left, right, main (center) or bottom.',
    inputSchema: {
      type: 'object',
      properties: {
        nodeId: { type: 'string', minLength: 1 },
        zone: { type: 'string', enum: ['left', 'right', 'main', 'bottom'] },
      },
      required: ['nodeId', 'zone'],
      additionalProperties: false,
    },
  },
  {
    name: 'shell_app_column_resize',
    description: 'Resize an application-state column (left, right or main) in pixels.',
    inputSchema: {
      type: 'object',
      properties: {
        column: { type: 'string', enum: ['left', 'right', 'main'] },
        width: { type: 'number', minimum: 80 },
      },
      required: ['column', 'width'],
      additionalProperties: false,
    },
  },
  {
    name: 'shell_app_panel_resize',
    description: 'Resize an app-mode dock panel by title or id: width adjusts its inner column, height adjusts its stacked group; returns the measured bounding box. Use shell_app_layout_reset to restore.',
    inputSchema: {
      type: 'object',
      properties: {
        panel: { type: 'string', minLength: 1 },
        width: { type: 'number', minimum: 80 },
        height: { type: 'number', minimum: 80 },
      },
      required: ['panel'],
      additionalProperties: false,
    },
  },
  {
    name: 'shell_app_layout_reset',
    description: 'Reset the application-state dock layout to the shell default (zone-balance rebuild; stashed nodes are kept).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'shell_ui_click',
    description: 'Click a visible element in the shell window: locate by CSS selector or by visible text (buttons/tabs/labels).',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string' },
        text: { type: 'string' },
        index: { type: 'number', minimum: 0 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'shell_ui_read',
    description: 'Read visible UI state: overall window text and clickable buttons, or elements matched by a CSS selector.',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string' },
        limit: { type: 'number', minimum: 1 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'shell_ui_type',
    description: 'Type text into a visible input, textarea or contenteditable element in the shell window: locate by CSS selector, by x/y coordinates, or fall back to the focused element; clear=true empties existing text first, submit=true presses Enter (and submits the enclosing form unless the keydown was prevented). Returns { ok, typed, submitted }.',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string' },
        x: { type: 'number' },
        y: { type: 'number' },
        text: { type: 'string', minLength: 1 },
        submit: { type: 'boolean' },
        clear: { type: 'boolean' },
      },
      required: ['text'],
      additionalProperties: false,
    },
  },
  {
    name: 'shell_node_ports',
    description: 'List the exact connect handles of a node: by canvas nodeId or by type. Returns outputs/inputs with name, port type, required flag and the handle id to pass to shell_edge_connect.',
    inputSchema: {
      type: 'object',
      properties: {
        nodeId: { type: 'string' },
        type: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'shell_edge_chain',
    description: 'Connect canvas nodes in series (A→B→C…) auto-resolving ports when unambiguous; when ambiguous it stops with the exact handle list to use in shell_edge_connect.',
    inputSchema: {
      type: 'object',
      properties: {
        nodeIds: { type: 'array', minItems: 2, items: { type: 'string', minLength: 1 } },
      },
      required: ['nodeIds'],
      additionalProperties: false,
    },
  },
  {
    name: 'shell_node_def',
    description: 'Read one node type full definition from the capability registry: title/category/widgets schema/ports/defaults/app-layout declaration; read-only, works before any canvas is mounted.',
    inputSchema: {
      type: 'object',
      properties: { type: { type: 'string', minLength: 1 } },
      required: ['type'],
      additionalProperties: false,
    },
  },
  {
    name: 'shell_pkg_info',
    description: 'List registered node types grouped with package name and app-layout declaration (zone/standalone); read-only snapshot of what is loaded in this shell.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'shell_shell_restart',
    description: 'Restart the Aziya shell process and wait for the automation bridge to be ready. Returns an ack immediately; the actual restart runs asynchronously.',
    inputSchema: { type: 'object', properties: { reason: { type: 'string' } }, additionalProperties: false },
  },
  {
    name: 'shell_app_status_strip',
    description: 'Set the app-mode panel tab strip placement to top/bottom/left/right or hidden; omit panel to apply to all strips. Returns the placement and measured rect.',
    inputSchema: {
      type: 'object',
      properties: {
        panel: { type: 'string' },
        placement: { type: 'string', enum: ['top', 'bottom', 'left', 'right', 'hidden'] },
      },
      required: ['placement'],
      additionalProperties: false,
    },
  },
  {
    name: 'shell_git_status',
    description: 'Read-only git status scoped to the folder bound to a chat session (git status --porcelain=v1 -b); sessionId required, optional cwd is a relative subfolder of that folder only.',
    inputSchema: { type: 'object', properties: { sessionId: { type: 'string' }, cwd: { type: 'string' } }, required: ['sessionId'], additionalProperties: false },
  },
  {
    name: 'shell_git_log',
    description: 'Read-only git log scoped to the folder bound to a chat session; sessionId required, optional cwd is a relative subfolder, limit defaults to 10 and is capped at 50.',
    inputSchema: { type: 'object', properties: { sessionId: { type: 'string' }, cwd: { type: 'string' }, limit: { type: 'number' } }, required: ['sessionId'], additionalProperties: false },
  },
  {
    name: 'shell_widget_temp_list',
    description: 'List registered temp widgets (upgrade candidates for the official control catalog); read-only review list for the shell-side promotion process.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'shell_review_run',
    description: 'Run the shell self-review: contract version consistency, command-count sync, rule-copy freshness, package states, and shell-boundary spot checks; Agent must call this after changing shell or package code and must not ship on FAIL.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'shell_logs_recent',
    description: 'Read recent event-log entries (ts/level/type/nodeId/page/message): node run errors and package blocks land here automatically with no toggle to flip; args: limit (default 50, max 200), level filter (error/warn/info).',
    inputSchema: { type: 'object', properties: { limit: { type: 'number' }, level: { type: 'string' } }, additionalProperties: false },
  },
  {
    name: 'shell_ui_screenshot',
    description: 'Capture the main window as a PNG data URL (see what the user sees; verify layout/visual bugs without asking the user for screenshots). Returns { ok, w, h, dataUrl }.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'shell_node_inspect',
    description: 'Inspect one node for debugging: existence, widget values, fixed 8-state run status (等待/运行/完成/错误/停止/缓存/冻结/绕过 in status; raw UI status in statusRaw, engine runtime status in runtimeStatus), last error text, last outputs — the same status the tile and run bar show, readable by agents; args: nodeId (required).',
    inputSchema: { type: 'object', properties: { nodeId: { type: 'string' } }, required: ['nodeId'], additionalProperties: false },
  },
  {
    name: 'shell_slot_slots',
    description: 'Author-base query: list official menu slots (mode/context/slot) and all registered package menu contributions; read-only snapshot for verifying slot declarations without reading source.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'shell_capability_gaps',
    description: 'Author-base query: list open capability gaps (kind/key/status/reason/apply entry) and the review list (pending/adopted/declined); read-only, one judgment source with the contract gate.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'shell_block_catalog',
    description: 'Author-base query: list official app-block catalog definitions (kind/fields/render contract/zone) and the enabled set; read-only. Empty enabled set means first batch is not chosen yet.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
] as const

export type ShellAutomationCommand = (typeof SHELL_AUTOMATION_TOOLS)[number]['name']
export type StatusStripPlacement = 'top' | 'bottom' | 'left' | 'right' | 'hidden'

const TOOL_BY_NAME = new Map<string, (typeof SHELL_AUTOMATION_TOOLS)[number]>(SHELL_AUTOMATION_TOOLS.map((tool) => [tool.name, tool]))

export function isShellAutomationCommand(value: unknown): value is ShellAutomationCommand {
  return typeof value === 'string' && TOOL_BY_NAME.has(value)
}

export function shellAutomationTool(name: string) {
  return TOOL_BY_NAME.get(name) || null
}

export function checkShellAutomationArgs(command: ShellAutomationCommand, args: unknown): string[] {
  if (args === undefined) return []
  if (!args || typeof args !== 'object' || Array.isArray(args)) return ['args 必须是对象']
  const value = args as Record<string, unknown>
  const errors: string[] = []
  const needString = (key: string): void => {
    if (typeof value[key] !== 'string' || !String(value[key]).trim()) errors.push(`${key} 必须是非空字符串`)
  }
  if (command === 'shell_workflow_open') needString('workflow')
  if (command === 'shell_node_add') needString('type')
  if (command === 'shell_node_update') {
    needString('nodeId')
    if (value.boardOnly !== undefined && typeof value.boardOnly !== 'boolean') errors.push('boardOnly 必须是布尔值')
    if (!value.widgets && !value.position && value.boardOnly === undefined) errors.push('widgets、position 与 boardOnly 至少给一个')
  }
  if (command === 'shell_graph_export') {
    if (value.pretty !== undefined && typeof value.pretty !== 'boolean') errors.push('pretty 必须是布尔值')
  }
  if (command === 'shell_node_remove') needString('nodeId')
  if (command === 'shell_edge_connect') { needString('source'); needString('target') }
  if (command === 'shell_edge_disconnect') needString('edgeId')
  if (command === 'shell_node_enable') {
    needString('nodeId')
    if (typeof value.enabled !== 'boolean') errors.push('enabled 必须是布尔值')
  }
  if (command === 'shell_app_block_move') {
    needString('nodeId')
    if (value.zone !== 'left' && value.zone !== 'right' && value.zone !== 'main' && value.zone !== 'bottom') errors.push('zone 必须是 left/right/main/bottom 之一')
  }
  if (command === 'shell_app_column_resize') {
    if (value.column !== 'left' && value.column !== 'right' && value.column !== 'main') errors.push('column 必须是 left/right/main 之一')
    if (typeof value.width !== 'number' || !Number.isFinite(value.width) || value.width < 80) errors.push('width 必须是不小于 80 的有限数字（像素）')
  }
  if (command === 'shell_app_panel_resize') {
    if (typeof value.panel !== 'string' || !value.panel.trim()) errors.push('panel 必填：面板标题或面板 id')
    const hasW = value.width != null
    const hasH = value.height != null
    if (!hasW && !hasH) errors.push('width 与 height 至少给一个')
    if (hasW && (typeof value.width !== 'number' || !Number.isFinite(value.width) || value.width < 80)) errors.push('width 必须是不小于 80 的有限数字（像素）')
    if (hasH && (typeof value.height !== 'number' || !Number.isFinite(value.height) || value.height < 80)) errors.push('height 必须是不小于 80 的有限数字（像素）')
  }
  if (command === 'shell_ui_click') {
    const hasSelector = typeof value.selector === 'string' && !!value.selector.trim()
    const hasText = typeof value.text === 'string' && !!value.text.trim()
    if (!hasSelector && !hasText) errors.push('selector 与 text 至少给一个')
    if (value.index !== undefined && (typeof value.index !== 'number' || !Number.isFinite(value.index) || value.index < 0)) errors.push('index 必须是不小于 0 的数字')
  }
  if (command === 'shell_ui_type') {
    if (typeof value.text !== 'string' || !value.text.trim()) errors.push('text 必须是非空字符串')
    if (value.selector !== undefined && (typeof value.selector !== 'string' || !value.selector.trim())) errors.push('selector 必须是非空字符串')
    const hasX = value.x !== undefined
    const hasY = value.y !== undefined
    if (hasX !== hasY) errors.push('x 与 y 必须同时给出')
    if (hasX && (typeof value.x !== 'number' || !Number.isFinite(value.x))) errors.push('x 必须是有限数字')
    if (hasY && (typeof value.y !== 'number' || !Number.isFinite(value.y))) errors.push('y 必须是有限数字')
    if (value.submit !== undefined && typeof value.submit !== 'boolean') errors.push('submit 必须是布尔值')
    if (value.clear !== undefined && typeof value.clear !== 'boolean') errors.push('clear 必须是布尔值')
  }
  if (command === 'shell_ui_read') {
    if (value.selector !== undefined && (typeof value.selector !== 'string' || !value.selector.trim())) errors.push('selector 必须是非空字符串')
    if (value.limit !== undefined && (typeof value.limit !== 'number' || !Number.isFinite(value.limit) || value.limit < 1)) errors.push('limit 必须是不小于 1 的数字')
  }
  if (command === 'shell_node_ports') {
    const hasNode = typeof value.nodeId === 'string' && !!value.nodeId.trim()
    const hasType = typeof value.type === 'string' && !!value.type.trim()
    if (!hasNode && !hasType) errors.push('nodeId 与 type 至少给一个')
  }
  if (command === 'shell_edge_chain') {
    if (!Array.isArray(value.nodeIds) || value.nodeIds.length < 2 || !value.nodeIds.every((x) => typeof x === 'string' && !!x.trim())) errors.push('nodeIds 必须是至少 2 个非空字符串的数组')
  }
  if (command === 'shell_node_def') needString('type')
  if (command === 'shell_shell_restart' && value.reason !== undefined && typeof value.reason !== 'string') errors.push('reason 必须是字符串')
  if (command === 'shell_app_status_strip') {
    if (value.panel !== undefined && (typeof value.panel !== 'string' || !value.panel.trim())) errors.push('panel 必须是非空字符串')
    if (value.placement !== 'top' && value.placement !== 'bottom' && value.placement !== 'left' && value.placement !== 'right' && value.placement !== 'hidden') errors.push('placement 必须是 top/bottom/left/right/hidden 之一')
  }
  if (command === 'shell_git_log') {
    if (typeof value.sessionId !== 'string' || !value.sessionId.trim()) errors.push('sessionId 必须是非空字符串：Git 工具以当前对话绑定的文件夹为作用域')
    if (value.limit !== undefined && (typeof value.limit !== 'number' || !Number.isFinite(value.limit) || value.limit < 1 || value.limit > 50)) errors.push('limit 必须是 1–50 的数字')
  }
  if (command === 'shell_git_status' && (typeof value.sessionId !== 'string' || !value.sessionId.trim())) errors.push('sessionId 必须是非空字符串：Git 工具以当前对话绑定的文件夹为作用域')
  if (command === 'shell_batch') {
    if (!Array.isArray(value.operations) || !value.operations.length) errors.push('operations 必须是非空数组')
    else for (const [index, operation] of value.operations.entries()) {
      if (!operation || typeof operation !== 'object' || Array.isArray(operation)) { errors.push(`operations[${index}] 必须是对象`); continue }
      if (!isShellAutomationCommand((operation as { command?: unknown }).command)) errors.push(`operations[${index}].command 未知`)
    }
  }
  return errors
}
