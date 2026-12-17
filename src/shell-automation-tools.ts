import type { AgentTool } from '../node-packages/tool/core/tool-registry.ts'
import { SHELL_AUTOMATION_TOOLS, type ShellAutomationCommand } from './shell-automation-contract.ts'

export const READ_ONLY_COMMANDS = new Set<ShellAutomationCommand>(['shell_capabilities', 'shell_snapshot', 'shell_workflow_list', 'shell_node_catalog', 'shell_verify', 'shell_git_status', 'shell_git_log', 'shell_widget_temp_list', 'shell_review_run', 'shell_logs_recent', 'shell_slot_slots', 'shell_capability_gaps', 'shell_block_catalog'])

async function execute(command: ShellAutomationCommand, args: Record<string, unknown>, ctx?: { agentId?: string }) {
  if (typeof window !== 'undefined') {
    const runtime = await import('./shell-automation-runtime.ts')
    return runtime.invokeShellAutomation(command, args)
  }
  const port = Number(process.env.MOCK_PORT) || 8201
  const token = process.env.ICESY_TOKEN || 'mock'
  const response = await fetch(`http://127.0.0.1:${port}/api/automation/invoke`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ command, args, by: ctx?.agentId || '' }),
  })
  if (!response.ok) throw new Error(`壳自动化 HTTP ${response.status}`)
  return response.json()
}

export const shellAutomationTools: AgentTool[] = SHELL_AUTOMATION_TOOLS.map((tool) => ({
  name: tool.name,
  description: tool.description,
  parameters: tool.inputSchema as AgentTool['parameters'],
  dangerous: !READ_ONLY_COMMANDS.has(tool.name),
  concurrencySafe: READ_ONLY_COMMANDS.has(tool.name),
  deadlineMs: 60_000,
  async execute(args: Record<string, unknown>, ctx?: { agentId?: string }) {
    return execute(tool.name, args, ctx)
  },
}))
