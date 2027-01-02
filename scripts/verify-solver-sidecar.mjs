#!/usr/bin/env node
/**
 * verify-solver-sidecar.mjs — 验证 native/solver-core 纯 std NDJSON sidecar（Issue #26 / T03）。
 *
 * 流程：
 *  1. 用 cargo 离线构建 release `solver-sidecar`（CARGO_TARGET_DIR 指向 Temp，不在仓内落 target/）。
 *  2. spawn 持久 sidecar 子进程，按行收发 NDJSON（id 配对 / 字符串与数字 id）。
 *  3. 用黄金样本 4 步 `step_particles` + `canonical_hash` 验证 goldenHash=6dab94b2c624d608。
 *  4. 连续 10 帧 `step_dop` + 10 帧 `step_particles` 与独立 JS 参考公式逐点比对（TS 语义口径：
 *     点属性键 `id/age/v/P/weight/life/Cd`，P += v*dt、age += dt、weight 线性衰减、age+dt>=life 移除、
 *     dop.step 每次 +1、dop.time += dt），并重跑一轮验证确定性；穿插非法 JSON / 未知 op / 非法 dt
 *     断言 ok:false 且后续请求不受影响。
 *  5. 只 kill 自己 spawn 的子进程并等 exit，输出 SIDECAR_PARITY=... 行。
 */
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const NATIVE_DIR = path.join(ROOT, 'native', 'solver-core')
const GOLDEN_HASH = '6dab94b2c624d608'
const EPS = 1e-12

/** Git Bash 下 CARGO_TARGET_DIR 可能是 /c/Users/...，Windows Node 需转成 C:/Users/... */
function normalizeWinPath(p) {
  if (!p) return p
  const m = p.match(/^\/([a-zA-Z])\/(.*)$/)
  if (m) return `${m[1].toUpperCase()}:/${m[2]}`
  return p
}

function fnv1a64Hex(str) {
  let hash = 0xcbf29ce484222325n
  const prime = 0x100000001b3n
  const mask = 0xffffffffffffffffn
  for (const byte of Buffer.from(str, 'utf8')) {
    hash ^= BigInt(byte)
    hash = (hash * prime) & mask
  }
  return hash.toString(16).padStart(16, '0')
}

function numBitsHex(n) {
  const buf = new ArrayBuffer(8)
  new DataView(buf).setFloat64(0, n, false)
  const dv = new DataView(buf)
  return dv.getBigUint64(0, false).toString(16).padStart(16, '0')
}

/** 与 lib.rs canonical_bits_rs 同口径，独立复核 sidecar canonical_hash 返回值 */
function refCanonicalBits(points, detailCount) {
  let out = `${detailCount}:`
  points.forEach((p, i) => {
    if (i > 0) out += '|'
    const fields = [
      p.id, p.age, p.v[0], p.v[1], p.v[2], p.P[0], p.P[1], p.P[2],
      p.weight, p.life, p.Cd[0], p.Cd[1], p.Cd[2],
    ]
    for (const f of fields) out += numBitsHex(f)
  })
  return out
}

// ─── TS core-particle-solver.ts / core-dop-solver.ts 独立参考公式（输入输出均为 plain point JSON）───
function finiteOr(v, fallback) {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback
}

function vec3Or(v, fallback) {
  return Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n))
    ? [...v]
    : [...fallback]
}

function normLife(v) {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null
}

function refStepParticles(points, dt, defaultLife = 10) {
  if (!Number.isFinite(dt) || dt < 0) throw new Error('ref dt invalid')
  if (dt === 0) return points.map((p) => ({ ...p, v: [...p.v], P: [...p.P], Cd: [...p.Cd] }))
  const out = []
  for (const p of points) {
    const age = Math.max(0, finiteOr(p.age, 0))
    const nextAge = age + dt
    const life = normLife(p.life) ?? defaultLife
    if (nextAge >= life) continue
    const weight = finiteOr(p.weight, 1)
    const before = Math.max(0, 1 - age / life)
    const baseWeight = before > 0 ? weight / before : weight
    const v = vec3Or(p.v, [0, 0, 0])
    const pos = vec3Or(p.P, [0, 0, 0])
    out.push({
      id: finiteOr(p.id, 0),
      age: nextAge,
      v,
      P: [pos[0] + v[0] * dt, pos[1] + v[1] * dt, pos[2] + v[2] * dt],
      weight: baseWeight * Math.max(0, 1 - nextAge / life),
      life: normLife(p.life),
      Cd: vec3Or(p.Cd, [0, 0, 0]),
    })
  }
  return out
}

function refStepDop(points, dt, defaultLife, dopStep, dopTime) {
  const nextPoints = dt === 0 ? points.map((p) => ({ ...p })) : refStepParticles(points, dt, defaultLife)
  return {
    points: nextPoints,
    dop_step: finiteOr(dopStep, 0) + 1,
    dop_time: finiteOr(dopTime, 0) + dt,
  }
}

class SidecarClient {
  constructor(exePath) {
    this.child = spawn(exePath, [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    this.stderrText = ''
    this.child.stderr.on('data', (d) => { this.stderrText += d.toString('utf8') })
    this.exitPromise = new Promise((resolve) => {
      this.child.once('exit', (code, signal) => resolve({ code, signal }))
    })
    this.exited = false
    this.child.once('exit', () => { this.exited = true })
    this.pending = []
    this.rl = readline.createInterface({ input: this.child.stdout, crlfDelay: Infinity })
    this.rl.on('line', (line) => this.onLine(line))
    this.child.once('exit', () => {
      const err = new Error(`sidecar 提前退出: ${this.stderrText.slice(-500)}`)
      for (const p of this.pending.splice(0)) {
        clearTimeout(p.timer)
        p.reject(err)
      }
    })
  }

  onLine(line) {
    if (this.pending.length === 0) return
    const p = this.pending.shift()
    clearTimeout(p.timer)
    try {
      p.resolve(JSON.parse(line))
    } catch (err) {
      p.reject(new Error(`sidecar 输出非合法 JSON: ${line} (${err.message})`))
    }
  }

  sendRaw(line, timeoutMs = 15000) {
    if (this.exited) return Promise.reject(new Error('sidecar 已退出'))
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.pending.findIndex((p) => p.timer === timer)
        if (idx >= 0) this.pending.splice(idx, 1)
        reject(new Error(`sidecar 响应超时: ${line.slice(0, 120)} stderr=${this.stderrText.slice(-300)}`))
      }, timeoutMs)
      this.pending.push({ resolve, reject, timer })
      this.child.stdin.write(line + '\n')
    })
  }

  async request(obj) {
    const resp = await this.sendRaw(JSON.stringify(obj))
    if (resp === null || typeof resp !== 'object') throw new Error(`响应不是对象: ${JSON.stringify(resp)}`)
    return resp
  }

  async close() {
    for (const p of this.pending.splice(0)) clearTimeout(p.timer)
    try { this.rl.close() } catch { /* ignore */ }
    if (!this.exited) {
      try { this.child.stdin.end() } catch { /* ignore */ }
      const graceful = await Promise.race([
        this.exitPromise.then(() => true),
        new Promise((r) => setTimeout(() => r(false), 1500)),
      ])
      if (!graceful && !this.exited) {
        try { this.child.kill('SIGKILL') } catch { /* ignore */ }
      }
    }
    if (!this.exited) {
      await Promise.race([this.exitPromise, new Promise((r) => setTimeout(r, 3000))])
    }
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(`断言失败: ${msg}`)
}

function pointsEqual(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const x = a[i]
    const y = b[i]
    if (x.id !== y.id || x.age !== y.age || x.weight !== y.weight) return false
    if (normLife(x.life) !== normLife(y.life)) return false
    for (const k of ['P', 'v', 'Cd']) {
      if (!Array.isArray(x[k]) || !Array.isArray(y[k])) return false
      for (let j = 0; j < 3; j++) {
        if (x[k][j] !== y[k][j] && Math.abs(x[k][j] - y[k][j]) > EPS) return false
      }
    }
  }
  return true
}

function smallGoldenPoints() {
  return [
    { id: 1, age: 0, v: [1, 0, 0], P: [0, 0, 0], weight: 1, life: 1, Cd: [0, 0, 0] },
    { id: 2, age: 0, v: [0, 1, 0], P: [0, 0, 0], weight: 0.5, life: 2, Cd: [0, 0, 0] },
    { id: 3, age: 0.5, v: [2, -4, 0.5], P: [1, 2, 3], weight: 0.8, life: null, Cd: [0, 0, 0] },
  ]
}

function parityScenarioPoints() {
  return [
    { id: 101, age: 0, v: [1.5, -0.5, 2], P: [0.25, 1.5, -2], weight: 1, life: 30, Cd: [0.1, 0.2, 0.3] },
    { id: 102, age: 0.4, v: [-0.75, 0.25, 0], P: [3, -1, 0.5], weight: 0.8, life: 2.0, Cd: [0.4, 0.5, 0.6] },
    { id: 103, age: 0.2, v: [0, 2.25, -1.25], P: [-1, 0, 4], weight: 1, life: null, Cd: [0.7, 0.8, 0.9] },
    { id: 104, age: 0, v: [0.125, 0.375, -0.625], P: [5, 6, 7], weight: 0.6, life: 3.25, Cd: [0.2, 0.3, 0.4] },
  ]
}

async function main() {
  const cargoDir = path.join(process.env.USERPROFILE || os.homedir(), '.cargo', 'bin')
  const pathKey = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') || 'PATH'
  const envPath = `${cargoDir}${path.delimiter}${process.env[pathKey] || ''}`
  const tempTarget = normalizeWinPath(process.env.CARGO_TARGET_DIR) || path.join(os.tmpdir(), 'aziya-solver-target')
  fs.mkdirSync(tempTarget, { recursive: true })

  const build = spawnSync('cargo', ['build', '--release', '--bin', 'solver-sidecar'], {
    cwd: NATIVE_DIR,
    env: { ...process.env, [pathKey]: envPath, CARGO_TARGET_DIR: tempTarget },
    encoding: 'utf8',
  })
  if (build.error || build.status !== 0) {
    throw new Error(
      `cargo build 失败 status=${build.status} error=${build.error ? build.error.message : 'none'}\n` +
      `stdout:\n${build.stdout || ''}\nstderr:\n${build.stderr || ''}`,
    )
  }
  process.stderr.write(build.stderr || '')

  const exeName = process.platform === 'win32' ? 'solver-sidecar.exe' : 'solver-sidecar'
  const exePath = path.join(tempTarget, 'release', exeName)
  assert(fs.existsSync(exePath), `编译产物不存在: ${exePath}`)

  const client = new SidecarClient(exePath)
  let goldenHash = ''
  let mismatchCount = 0
  try {
    // 1. 黄金哈希：small_carrier 连续 4 步 step_particles（dt=0.25, default_life=1.0），再算 canonical_hash
    let goldenPoints = smallGoldenPoints()
    for (let s = 0; s < 4; s++) {
      const r = await client.request({
        id: `golden-step-${s + 1}`,
        op: 'step_particles',
        dt: 0.25,
        default_life: 1.0,
        points: goldenPoints,
      })
      assert(r.ok === true, `golden step ${s + 1} ok=true: ${JSON.stringify(r)}`)
      goldenPoints = r.points
    }
    const gh = await client.request({ id: 'golden-hash', op: 'canonical_hash', points: goldenPoints })
    assert(gh.ok === true && typeof gh.hash === 'string', `canonical_hash 响应有效: ${JSON.stringify(gh)}`)
    goldenHash = gh.hash
    assert(goldenHash === GOLDEN_HASH, `goldenHash 应等于 ${GOLDEN_HASH}，实际 ${goldenHash}`)
    const expectedHash = fnv1a64Hex(refCanonicalBits(
      refStepParticles(refStepParticles(refStepParticles(refStepParticles(smallGoldenPoints(), 0.25, 1.0), 0.25, 1.0), 0.25, 1.0), 0.25, 1.0)
        .map((p) => ({ ...p, life: p.life === null ? NaN : p.life })),
      1,
    ))
    assert(goldenHash === expectedHash, `JS 独立 FNV-1a 复核一致 (${expectedHash})`)

    // 2. 连续 10 帧 step_dop + 10 帧 step_particles，与 JS 参考公式逐点比对，再重跑验证确定性
    const runSequence = async (tag) => {
      let dopPoints = parityScenarioPoints()
      let dopStep = 0
      let dopTime = 0
      let plainPoints = parityScenarioPoints()
      const snapshots = []
      for (let frame = 1; frame <= 10; frame++) {
        const reqId = frame % 2 === 0 ? `dop-${tag}-${frame}` : 1000 + frame
        const r = await client.request({
          id: reqId,
          op: 'step_dop',
          dt: 0.25,
          default_life: 10,
          points: dopPoints,
          dop_step: dopStep,
          dop_time: dopTime,
        })
        if (r.ok !== true || r.id !== reqId) mismatchCount++
        const ref = refStepDop(dopPoints, 0.25, 10, dopStep, dopTime)
        const okPoints = pointsEqual(r.points, ref.points)
        const okClock = r.dop_step === ref.dop_step && r.dop_time === ref.dop_time
        if (!okPoints || !okClock) mismatchCount++
        if (!okPoints || !okClock || r.ok !== true || r.id !== reqId) {
          console.error(`[mismatch] step_dop frame=${frame} okPoints=${okPoints} okClock=${okClock}`, JSON.stringify(r), JSON.stringify(ref))
        }
        dopPoints = r.points
        dopStep = r.dop_step
        dopTime = r.dop_time
        snapshots.push(JSON.stringify(r.points))

        const pid = `pp-${tag}-${frame}`
        const rp = await client.request({
          id: pid,
          op: 'step_particles',
          dt: 0.25,
          default_life: 10,
          points: plainPoints,
        })
        const refP = refStepParticles(plainPoints, 0.25, 10)
        if (rp.ok !== true || rp.id !== pid || !pointsEqual(rp.points, refP)) {
          mismatchCount++
          console.error(`[mismatch] step_particles frame=${frame}`, JSON.stringify(rp), JSON.stringify(refP))
        }
        // 活性断言：位置/年龄在推进（有存活点时）
        if (rp.points.length > 0) {
          assert(rp.points[0].age > (plainPoints.find((p) => p.id === rp.points[0].id)?.age ?? 0), `age 递增 frame=${frame}`)
        }
        plainPoints = rp.points
      }
      return snapshots
    }
    const pass1 = await runSequence('a')
    const pass2 = await runSequence('b')
    assert(JSON.stringify(pass1) === JSON.stringify(pass2), '两轮 10 帧确定性重放一致')

    // 3. 异常韧性：非法 JSON、未知 op、非法 dt 均返回 ok:false，后续请求仍正常
    const badJsonResp = await client.sendRaw('{"id":"broken","op":"step_dop",')
    assert(badJsonResp && badJsonResp.ok === false, `非法 JSON 返回 ok:false: ${JSON.stringify(badJsonResp)}`)

    const badOpResp = await client.request({ id: 'unknown-op', op: 'not_exist', dt: 0.1, points: [] })
    assert(badOpResp.ok === false && badOpResp.id === 'unknown-op' && typeof badOpResp.error === 'string' && badOpResp.error.length > 0,
      `未知 op 返回 ok:false: ${JSON.stringify(badOpResp)}`)

    const badDtResp = await client.request({ id: 'bad-dt', op: 'step_particles', dt: -0.5, points: [] })
    assert(badDtResp.ok === false && badDtResp.id === 'bad-dt', `负 dt 返回 ok:false: ${JSON.stringify(badDtResp)}`)

    const afterErr = await client.request({
      id: 'after-error',
      op: 'step_dop',
      dt: 0.25,
      points: [{ id: 7, age: 0, v: [1, 2, 3], P: [10, 20, 30], weight: 1, life: 5, Cd: [1, 1, 1] }],
      dop_step: 41,
      dop_time: 10,
    })
    assert(afterErr.ok === true && afterErr.id === 'after-error', '报错后后续请求正常')
    assert(pointsEqual(afterErr.points, refStepParticles([{ id: 7, age: 0, v: [1, 2, 3], P: [10, 20, 30], weight: 1, life: 5, Cd: [1, 1, 1] }], 0.25, 10)),
      `报错后步进数值正确: ${JSON.stringify(afterErr.points)}`)
    assert(afterErr.dop_step === 42 && afterErr.dop_time === 10.25, `报错后 dop 记账正确: ${afterErr.dop_step}/${afterErr.dop_time}`)
  } finally {
    await client.close()
  }

  const pass = goldenHash === GOLDEN_HASH && mismatchCount === 0
  console.log(`SIDECAR_PARITY=${pass ? 'OK' : 'FAIL'} goldenHash=${goldenHash} mismatchCount=${mismatchCount}`)
  if (!pass) process.exitCode = 1
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : String(err))
  process.exitCode = 1
})
