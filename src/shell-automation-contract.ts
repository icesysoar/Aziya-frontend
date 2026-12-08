export const SHELL_AUTOMATION_VERSION = 2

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
    description: 'Add a node to the current canvas using the same node factory as the UI.',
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
    description: 'Connect two nodes using the same edge writer as the canvas.',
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
    name: 'shell_app_layout_reset',
    description: 'Reset the application-state dock layout to the shell default (zone-balance rebuild; stashed nodes are kept).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
] as const

export type ShellAutomationCommand = (typeof SHELL_AUTOMATION_TOOLS)[number]['name']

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
    if (!value.widgets && !value.position) errors.push('widgets 与 position 至少给一个')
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
  if (command === 'shell_batch') {
    if (!Array.isArray(value.operations) || !value.operations.length) errors.push('operations 必须是非空数组')
    else for (const [index, operation] of value.operations.entries()) {
      if (!operation || typeof operation !== 'object' || Array.isArray(operation)) { errors.push(`operations[${index}] 必须是对象`); continue }
      if (!isShellAutomationCommand((operation as { command?: unknown }).command)) errors.push(`operations[${index}].command 未知`)
    }
  }
  return errors
}
