import { describe, expect, it, vi } from 'vitest'
import { validateNodeDef } from './node-def-schema.ts'
import {
  adaptLegacyExecutor,
  adaptNodeDefinition,
  createNodeRuntimeSnapshot,
  DEFAULT_NETWORK_CONTEXT,
} from './node-runtime-contract.ts'

describe('node runtime contract', () => {
  it('adapts legacy ports, parameters, context and capability flags', () => {
    const definition = adaptNodeDefinition('legacy/node', {
      name: 'legacy/node',
      display_name: 'Legacy Node',
      version: 3,
      context: 'dag',
      cacheable: true,
      timeDependent: true,
      input: {
        required: { IN: ['DATA', { widget_type: 'none' }] },
        optional: { label: ['STRING', { default: 'hello' }] },
      },
      output_name: ['OUT'],
      input_port_types: { IN: 'DATA' },
      output_port_types: { OUT: 'STRING' },
      input_order: { required: ['IN'], optional: ['label'] },
      port_cardinality: { IN: 'multiple' },
      port_accepts: { IN: ['source/a'] },
      zones: { IN: 'top' },
    }, {
      data: { widgetValues: { label: 'changed' } },
    })
    expect(definition).toMatchObject({
      type: 'legacy/node',
      name: 'Legacy Node',
      contextIds: ['dag'],
      cacheable: true,
      timeDependent: true,
      definitionVersion: 3,
    })
    expect(definition.ports).toEqual([
      { name: 'IN', direction: 'input', type: 'DATA', cardinality: 'multiple', required: true, accepts: ['source/a'], zone: 'top' },
      { name: 'OUT', direction: 'output', type: 'STRING', cardinality: 'single', required: false },
    ])
    expect(definition.parameters).toEqual([
      { key: 'label', type: 'STRING', default: 'hello', source: { kind: 'value', value: 'changed' } },
    ])
  })

  it('keeps unknown legacy definitions minimal and non-cacheable', () => {
    const definition = adaptNodeDefinition('unknown', null, { data: { widgetValues: { custom: 1 } } })
    expect(definition).toEqual({
      type: 'unknown',
      contextIds: [],
      ports: [],
      parameters: [{ key: 'custom', type: 'ANY', source: { kind: 'value', value: 1 } }],
      cacheable: false,
      timeDependent: false,
      definitionVersion: 1,
    })
  })

  it('creates a dirty runtime snapshot with the generic DAG context', () => {
    const snapshot = createNodeRuntimeSnapshot('legacy/node', {
      input: { required: {}, optional: { value: ['NUMBER', { default: 2 }] } },
    }, { data: { widgetValues: {} } })
    expect(snapshot.context).toEqual(DEFAULT_NETWORK_CONTEXT)
    expect(snapshot.parameters).toEqual({ value: 2 })
    expect(snapshot.dirty).toEqual({ parameterDirty: true, inputDirty: true, definitionDirty: true })
    expect(snapshot.evaluation).toMatchObject({ outputs: {}, status: 'idle', cookCount: 0, revision: 0 })
  })

  it('validates runtime capability fields on legacy node definitions', () => {
    const base = {
      name: 'pure/node',
      display_name: 'Pure Node',
      category: 'test',
      description: 'pure',
      color: '#ffffff',
      input: { required: {}, optional: {} },
      output: [],
      output_name: [],
    }
    expect(validateNodeDef({ ...base, cacheable: true, timeDependent: false, definitionVersion: 2, context: 'dag', contexts: ['dag'] }).valid).toBe(true)
    expect(validateNodeDef({ ...base, cacheable: 'yes' }).valid).toBe(false)
    expect(validateNodeDef({ ...base, definitionVersion: 0 }).valid).toBe(false)
    expect(validateNodeDef({ ...base, contexts: [1] }).valid).toBe(false)
  })

  it('adapts a legacy executor without changing its argument shape', async () => {
    const legacy = vi.fn((inputs: Record<string, unknown>, widgets: Record<string, unknown>, ctx: unknown) => ({
      OUT: [inputs.IN, widgets.value, ctx],
    }))
    const runtime = adaptLegacyExecutor(legacy)
    const ctx = { marker: true }
    expect(runtime({ IN: 'in' }, { value: 'widget' }, ctx)).toEqual({
      OUT: ['in', 'widget', ctx],
    })
    expect(legacy).toHaveBeenCalledWith({ IN: 'in' }, { value: 'widget' }, ctx)
  })
})
