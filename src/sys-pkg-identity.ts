/**
 * pkg-identity.ts —— 「出厂那一枚包，就是这一版编出来的那一枚字节」这一维的唯一定义（）。
 *
 * 为什么要单独一叶：三个消费者要说同一句话 —— 构建侧（`build-node-packages.ts`）往清单里**写**身份、
 * 校验侧（`dist-parity.ts` 第④条）按身份**比**两侧、出厂件装箱单（）点名的是**同一份**身份。
 * 各写一遍哈希迟早两边打脸（宪法 §0 硬规则 2）。
 *
 * ⚠ 与 `src/electron/shared/seed-workspace.ts` 的 `contentFingerprint`/`hashTree` 不是同一件事：
 * 那一把量「整棵目录树的内容指纹」，用来决定播种该不该覆盖用户改过的东西；这一把量「单枚包的产物字节」，
 * 用来证明「包里的这枚 = 备料那枚 = 这一版源码编的那枚」。合用一把尺会让播种去判构建的同源，判错方向。
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
/** 一枚**构建产物**的身份（源 → 产物 → 装机，三步比的都是这一格） */
export interface BuiltIdentity {
  slug: string
  /** 入口文件名，缺省 `index.mjs` */
  entry: string
  /** 构建期从源码 manifest 抄下来的版本；抄不到 = 空串（**不猜** `0.0.0`，那是把「没抄到」伪装成「它就叫这个」） */
  version: string
  /** 产物入口字节的 sha256（十六进制）；旧版构建产物没有这一格 = 空串 */
  sha256: string
  /** 它贡献的节点类型名（装箱单按这一格算闭包） */
  types: string[]
}

/** 单枚包产物字节哈希的唯一算法。读不到文件就让异常上抛，由调用方决定怎么如实报。 */
export function sha256File(file: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

/** 读一枚构建产物的清单。缺文件 / 坏 JSON / 连 slug 都没有 ⇒ null（调用方必须点名，不许当 0 枚） */
export function readBuiltManifest(pkgDir: string): BuiltIdentity | null {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8')) as Record<string, unknown>
    const slug = String(j.slug ?? '').trim()
    if (!slug) return null
    return {
      slug,
      entry: String(j.entry ?? '').trim() || 'index.mjs',
      version: String(j.version ?? '').trim(),
      sha256: String(j.sha256 ?? '').trim(),
      types: Array.isArray(j.types) ? j.types.map((t) => String(t)) : [],
    }
  } catch {
    return null
  }
}

/** 两侧名单差集。身份比的是「**是哪几枚**」，不是「有几枚」—— 只比长度会把「A 包换成 B 包」判成绿。 */
export function setDiff(want: Iterable<string>, have: Iterable<string>): { missing: string[]; extra: string[] } {
  const w = new Set([...want].map((s) => String(s)).filter(Boolean))
  const h = new Set([...have].map((s) => String(s)).filter(Boolean))
  return {
    missing: [...w].filter((s) => !h.has(s)).sort(),
    extra: [...h].filter((s) => !w.has(s)).sort(),
  }
}

/** 一枚包的身份差：说清「是哪一枚、差在哪」，不折成一个数字（一条差都不许被汇总句吃掉） */
export interface IdentityGap {
  slug: string
  原因: string
}

/**
 * 按参照根（备料那一份）逐枚比目标根（打进安装包的那一份）。
 * 只比两侧**都有目录**的那些枚；两侧名单差集由 `setDiff` 单独报（别在这里重复算第二份）。
 */
export function identityGaps(refRoot: string, targetRoot: string, slugs: Iterable<string>): IdentityGap[] {
  const out: IdentityGap[] = []
  for (const slug of [...slugs].sort()) {
    const refDir = path.join(refRoot, slug)
    const tgtDir = path.join(targetRoot, slug)
    const refM = readBuiltManifest(refDir)
    const tgtM = readBuiltManifest(tgtDir)
    if (!refM) { out.push({ slug, 原因: '备料侧清单读不出来（重跑 build-node-packages）' }); continue }
    if (!tgtM) { out.push({ slug, 原因: '目标侧没有可读的 package.json（打包漏了这枚）' }); continue }
    const refEntry = path.join(refDir, refM.entry)
    const tgtEntry = path.join(tgtDir, tgtM.entry)
    if (!fs.existsSync(refEntry)) { out.push({ slug, 原因: `备料侧没有入口 ${refM.entry}` }); continue }
    if (!fs.existsSync(tgtEntry)) { out.push({ slug, 原因: `目标侧没有入口 ${tgtM.entry}（清单说有）` }); continue }
    let refHash = ''
    let tgtHash = ''
    try {
      refHash = sha256File(refEntry)
      tgtHash = sha256File(tgtEntry)
    } catch (e) {
      out.push({ slug, 原因: `哈希读不出来：${(e as Error).message.split('\n')[0]}` })
      continue
    }
    if (!tgtM.sha256) out.push({ slug, 原因: '目标侧清单没有 sha256 这一格（上一版构建产物 ⇒ 重跑 dist:prep）' })
    else if (tgtM.sha256 !== tgtHash) out.push({ slug, 原因: `目标侧清单记的哈希与实际不符（记 ${tgtM.sha256.slice(0, 8)} 实 ${tgtHash.slice(0, 8)}）` })
    if (refHash !== tgtHash) out.push({ slug, 原因: `字节与备料不符（备 ${refHash.slice(0, 8)} → 包 ${tgtHash.slice(0, 8)}）⇒ 包是从旧备料打出来的` })
    if (!refM.version || !tgtM.version) out.push({ slug, 原因: '身份里没有版本那一格（备料或包里读不到 version）' })
    else if (refM.version !== tgtM.version) out.push({ slug, 原因: `版本两侧不同（备 ${refM.version} vs 包 ${tgtM.version}）` })
  }
  return out
}
