/**
 * comfy-imagegen-artifact.test.ts — T08 验收：Co UI 生图产物接入 Houdini 数据路线。
 *
 * 覆盖四件事（票面验收口径）：
 *  1) imagegen.artifact Schema 已登记且字段口径取自真实产出（prompt/model/seed/采样参数/输出引用/时间戳）；
 *  2) seed/prompt/model 字段校验：缺必填抛错、类型不符抛错、未知字段抛错；
 *  3) 血缘首跳可反查：lineageOrigin 拿到来源适配器（comfyui-media-run）与产出节点；
 *  4) renderDataTable 列数 = Schema 字段数（只读消费 core-data-view-table，不改它）。
 *
 * 零真进程：编排层依赖注入（now 时间戳注入），不起 ComfyUI、不联网、不落盘。
 */
import { describe, expect, it } from 'vitest'
import { getSchema } from './core-schema-registry.ts'
import { createTypedCarrier } from './core-data-carrier.ts'
import { lineageOrigin, readLineage } from './core-data-lineage.ts'
import { renderDataTable } from './core-data-view-table.ts'
import { IMAGEGEN_ARTIFACT_SCHEMA_NAME, imagegenArtifactSchema } from './schema-imagegen.ts'
import {
  COMFY_IMAGEGEN_LINEAGE_ADAPTER,
  buildImagegenArtifactCarrier,
  buildImagegenArtifactCarriersFromHistory,
  extractImagegenSamplingParams,
} from '../node-packages/comfy/core/comfy-imagegen-artifact.ts'
import { collectHistoryOutputs, collectHistoryOutputsWithNode } from '../node-packages/comfy/core/comfy-media-run.ts'

/** 固定时刻（DI 注入，保证 created_at 可断言） */
const FIXED_NOW = () => Date.parse('2026-12-28T12:34:56.000Z')
const FIXED_ISO = '2026-12-28T12:34:56.000Z'

/** 真实编译图形状：compileMediaPage 的产出（节点 id → {class_type, inputs}）。 */
function compiledFixture() {
  return {
    '4': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'krea2_large.safetensors' } },
    '6': { class_type: 'CLIPTextEncode', inputs: { text: 'a red fox in snow, cinematic light' } },
    '7': { class_type: 'CLIPTextEncode', inputs: { text: 'blurry, lowres, watermark' } },
    '3': {
      class_type: 'KSampler',
      inputs: {
        seed: 123456789,
        steps: 28,
        cfg: 6.5,
        sampler_name: 'dpmpp_2m',
        scheduler: 'karras',
        denoise: 1,
        model: ['4', 0],
        positive: ['6', 0],
        negative: ['7', 0],
      },
    },
    '9': { class_type: 'SaveImage', inputs: { filename_prefix: 'aziya' } },
  }
}

const FILE = { file: 'aziya_00001_.png', kind: 'image', url: '/media/outputs/aziya_00001_.png', path: 'C:/aziya-out/aziya_00001_.png' }

/** history 条目（runMediaWorkflow 轮询到的形状；outputs 以节点 id 为键）。 */
function historyFixture() {
  return {
    status: { status_str: 'success', completed: true },
    outputs: {
      '9': {
        images: [{ filename: 'aziya_00001_.png', subfolder: '', type: 'output' }],
      },
    },
  }
}

describe('imagegen.artifact Schema 登记（字段口径取自真实产出）', () => {
  it('经 defineSchema 登记进共享 registry，可被 getSchema 取回', () => {
    const got = getSchema(IMAGEGEN_ARTIFACT_SCHEMA_NAME)
    expect(got).toBeDefined()
    expect(got!.name).toBe('imagegen.artifact')
    expect(got!.fields.length).toBe(imagegenArtifactSchema.fields.length)
  })

  it('必备字段齐：prompt/model/seed/采样参数/输出引用/时间戳，且必填口径正确', () => {
    const byName = new Map(imagegenArtifactSchema.fields.map((f) => [f.name, f]))
    expect(byName.get('prompt')?.required).toBe(true)
    expect(byName.get('model')?.required).toBe(true)
    expect(byName.get('seed')?.required).toBe(true)
    expect(byName.get('filename')?.required).toBe(true)
    expect(byName.get('created_at')?.required).toBe(true)
    // 采样参数（KSampler 实填控件）
    for (const n of ['steps', 'cfg', 'sampler_name', 'scheduler', 'denoise']) expect(byName.has(n)).toBe(true)
    // 输出引用（history.outputs 三元组 + 归档两面）
    for (const n of ['subfolder', 'type', 'kind', 'url', 'path']) expect(byName.has(n)).toBe(true)
    // 运行上下文
    for (const n of ['prompt_id', 'page', 'negative_prompt']) expect(byName.has(n)).toBe(true)
  })

  it('字段类型全部落在 registry 白名单内', () => {
    const allowed = new Set(['string', 'number', 'boolean', 'json', 'date'])
    for (const f of imagegenArtifactSchema.fields) expect(allowed.has(f.type)).toBe(true)
  })
})

describe('extractImagegenSamplingParams（从编译图取真实控件值）', () => {
  it('prompt 按 positive/negative 连线解析，model/seed/采样参数逐项对上', () => {
    const p = extractImagegenSamplingParams(compiledFixture())
    expect(p.prompt).toBe('a red fox in snow, cinematic light')
    expect(p.negativePrompt).toBe('blurry, lowres, watermark')
    expect(p.model).toBe('krea2_large.safetensors')
    expect(p.seed).toBe(123456789)
    expect(p.steps).toBe(28)
    expect(p.cfg).toBe(6.5)
    expect(p.samplerName).toBe('dpmpp_2m')
    expect(p.scheduler).toBe('karras')
    expect(p.denoise).toBe(1)
    expect(p.samplerNodeId).toBe('3')
  })

  it('KSamplerAdvanced 的 noise_seed 也认（两代口径）', () => {
    const p = extractImagegenSamplingParams({
      a: { class_type: 'KSamplerAdvanced', inputs: { noise_seed: 777, steps: 20, cfg: 4, sampler_name: 'euler', scheduler: 'normal', denoise: 0.8 } },
    })
    expect(p.seed).toBe(777)
    expect(p.steps).toBe(20)
  })

  it('图里没有采样器/文本件时不猜值（留 undefined，交给必填校验说话）', () => {
    const p = extractImagegenSamplingParams({
      x: { class_type: 'VAEDecode', inputs: { samples: ['3', 0] } },
    })
    expect(p.seed).toBeUndefined()
    expect(p.prompt).toBeUndefined()
    expect(p.model).toBeUndefined()
  })
})

describe('buildImagegenArtifactCarrier：seed/prompt/model 字段校验', () => {
  it('合法输入 → 类型化载体落 detail/0，值与真实产出对齐', () => {
    const carrier = buildImagegenArtifactCarrier({
      compiled: compiledFixture(),
      file: FILE,
      nodeId: '9',
      page: 'imagegen-demo',
      promptId: 'prompt-abc',
      now: FIXED_NOW,
    })
    expect(carrier.schemaRef).toBe('imagegen.artifact')
    const rec = carrier.levels.detail![0]
    expect(rec.prompt).toBe('a red fox in snow, cinematic light')
    expect(rec.model).toBe('krea2_large.safetensors')
    expect(rec.seed).toBe(123456789)
    expect(rec.steps).toBe(28)
    expect(rec.cfg).toBe(6.5)
    expect(rec.filename).toBe('aziya_00001_.png')
    expect(rec.kind).toBe('image')
    expect(rec.url).toBe('/media/outputs/aziya_00001_.png')
    expect(rec.path).toBe('C:/aziya-out/aziya_00001_.png')
    expect(rec.prompt_id).toBe('prompt-abc')
    expect(rec.page).toBe('imagegen-demo')
    expect(rec.created_at).toBe(FIXED_ISO)
  })

  it('缺 seed（图里没有采样器）→ 缺必填字段抛错', () => {
    // prompt/model 齐、只缺采样器 ⇒ 必填校验落在 seed 上（字段序 prompt→model→seed 逐个隔离）
    expect(() => buildImagegenArtifactCarrier({
      compiled: {
        '4': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'm.safetensors' } },
        '6': { class_type: 'CLIPTextEncode', inputs: { text: 'hi' } },
      },
      file: FILE,
      now: FIXED_NOW,
    })).toThrow(/缺少必填字段「seed」/)
  })

  it('缺 prompt（图里没有文本件）→ 缺必填字段抛错', () => {
    expect(() => buildImagegenArtifactCarrier({
      compiled: {
        k: { class_type: 'KSampler', inputs: { seed: 1, steps: 2, cfg: 3, sampler_name: 'euler', scheduler: 'normal', denoise: 1 } },
      },
      file: FILE,
      now: FIXED_NOW,
    })).toThrow(/缺少必填字段「prompt」/)
  })

  it('缺 model（图里没有 ckpt_name）→ 缺必填字段抛错', () => {
    // prompt/seed 齐、只缺 ckpt_name ⇒ 必填校验落在 model 上
    expect(() => buildImagegenArtifactCarrier({
      compiled: {
        t: { class_type: 'CLIPTextEncode', inputs: { text: 'hi' } },
        k: { class_type: 'KSampler', inputs: { seed: 1, steps: 2, cfg: 3, sampler_name: 'euler', scheduler: 'normal', denoise: 1, positive: ['t', 0] } },
      },
      file: FILE,
      now: FIXED_NOW,
    })).toThrow(/缺少必填字段「model」/)
  })

  it('seed 类型不符（字符串）→ createTypedCarrier 抛类型不符', () => {
    expect(() => createTypedCarrier(imagegenArtifactSchema, {
      prompt: 'x', model: 'm', seed: '12345', filename: 'f.png', created_at: FIXED_ISO,
    })).toThrow(/类型不符/)
  })

  it('prompt 类型不符（数字）→ 抛类型不符', () => {
    expect(() => createTypedCarrier(imagegenArtifactSchema, {
      prompt: 42, model: 'm', seed: 1, filename: 'f.png', created_at: FIXED_ISO,
    })).toThrow(/类型不符/)
  })

  it('未知字段 → 抛未知字段（Schema 外键不进载体）', () => {
    expect(() => createTypedCarrier(imagegenArtifactSchema, {
      prompt: 'x', model: 'm', seed: 1, filename: 'f.png', created_at: FIXED_ISO, gpu: 'RTX',
    })).toThrow(/未知字段/)
  })
})

describe('血缘：首跳可反查', () => {
  it('recordLineage 挂上来源适配器，lineageOrigin 反查命中', () => {
    const carrier = buildImagegenArtifactCarrier({
      compiled: compiledFixture(),
      file: FILE,
      nodeId: '9',
      now: FIXED_NOW,
    })
    const origin = lineageOrigin(carrier)
    expect(origin).not.toBeNull()
    expect(origin!.adapter).toBe(COMFY_IMAGEGEN_LINEAGE_ADAPTER)
    expect(origin!.node).toBe('9')
    expect(Date.parse(String(origin!.at))).toBe(FIXED_NOW())
    expect(readLineage(carrier)).toHaveLength(1)
  })

  it('没给产出节点时回退到采样器节点（仍是首跳可反查）', () => {
    const carrier = buildImagegenArtifactCarrier({ compiled: compiledFixture(), file: FILE, now: FIXED_NOW })
    const origin = lineageOrigin(carrier)
    expect(origin!.adapter).toBe(COMFY_IMAGEGEN_LINEAGE_ADAPTER)
    expect(origin!.node).toBe('3')
  })

  it('血缘不污染属性键：Object.keys 看不到 __lineage__，表格投影不受影响', () => {
    const carrier = buildImagegenArtifactCarrier({ compiled: compiledFixture(), file: FILE, nodeId: '9', now: FIXED_NOW })
    expect(Object.keys(carrier)).not.toContain('__lineage__')
    expect(renderDataTable(carrier).rows).toHaveLength(1)
  })
})

describe('history.outputs 路线（产物按节点归档）', () => {
  it('collectHistoryOutputsWithNode 保留产出节点 id，且与 collectHistoryOutputs 同口径', () => {
    const withNode = collectHistoryOutputsWithNode(historyFixture())
    expect(withNode).toHaveLength(1)
    expect(withNode[0]).toMatchObject({ nodeId: '9', filename: 'aziya_00001_.png', subfolder: '', type: 'output', kind: 'image' })
    const plain = collectHistoryOutputs(historyFixture())
    expect(plain).toHaveLength(1)
    expect(plain[0]).toEqual({ filename: 'aziya_00001_.png', subfolder: '', type: 'output', kind: 'image' })
  })

  it('从 history 条目造载体：血缘节点 = 产出节点，字段齐', () => {
    const carriers = buildImagegenArtifactCarriersFromHistory({
      compiled: compiledFixture(),
      historyEntry: historyFixture(),
      page: 'imagegen-demo',
      promptId: 'prompt-xyz',
      now: FIXED_NOW,
    })
    expect(carriers).toHaveLength(1)
    const c = carriers[0]
    expect(lineageOrigin(c)!.node).toBe('9')
    const rec = c.levels.detail![0]
    expect(rec.filename).toBe('aziya_00001_.png')
    expect(rec.seed).toBe(123456789)
    expect(rec.created_at).toBe(FIXED_ISO)
  })
})

describe('renderDataTable：列数 = Schema 字段数', () => {
  it('列名/列序与 Schema 一致，行数 = detail 记录数', () => {
    const carrier = buildImagegenArtifactCarrier({
      compiled: compiledFixture(),
      file: FILE,
      nodeId: '9',
      page: 'imagegen-demo',
      promptId: 'prompt-abc',
      now: FIXED_NOW,
    })
    const view = renderDataTable(carrier)
    expect(view.columns).toHaveLength(imagegenArtifactSchema.fields.length)
    expect(view.columns.map((c) => c.name)).toEqual(imagegenArtifactSchema.fields.map((f) => f.name))
    expect(view.rows).toHaveLength(1)
    expect(view.rows[0].prompt).toBe('a red fox in snow, cinematic light')
    expect(view.rows[0].model).toBe('krea2_large.safetensors')
    expect(view.rows[0].seed).toBe(123456789)
    expect(view.rows[0].created_at).toBe(FIXED_ISO)
  })

  it('多产物 → 每产出一份载体，各自一列不差的表格行', () => {
    const carriers = buildImagegenArtifactCarriersFromHistory({
      compiled: compiledFixture(),
      historyEntry: {
        outputs: {
          '9': {
            images: [
              { filename: 'a.png', subfolder: '', type: 'output' },
              { filename: 'b.png', subfolder: 'sub', type: 'output' },
            ],
          },
        },
      },
      now: FIXED_NOW,
    })
    expect(carriers).toHaveLength(2)
    for (const c of carriers) {
      const view = renderDataTable(c)
      expect(view.columns).toHaveLength(imagegenArtifactSchema.fields.length)
      expect(view.rows).toHaveLength(1)
    }
    expect(carriers.map((c) => c.levels.detail![0].filename)).toEqual(['a.png', 'b.png'])
  })
})