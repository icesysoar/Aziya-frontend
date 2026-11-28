/**
 * channel-bus.ts — 群成员「跨频道那只手」的接口与登记口（判据零条，只是线）
 * 成员原有三件全锁死在当前频道 ⇒ 「把这份反馈转到另一个群」结构上做不到（WQ 群同一份
 * 反馈被轮流贴五遍的代价）。本叶子只给接口、不知 HTTP 形状（一能力一描述源，反向也一条）；
 * 实现在 `mock/routes-channels.ts` 登记（channels / 落盘 / 广播都在那里）。
 * ⚠ 三件全部只动应用内频道数据，不碰本机文件系统；post 另要求发送者是对面频道的在册成员。
 */

export interface CrossChannelRow {
  name: string
  members: string[]
  isDM: boolean
  count: number
  lastAt: string
  lastBody: string
}

export interface ChannelBus {
  /** 这位成员在册的频道（不含她此刻这条轮正在的频道之外的过滤 —— 让她自己挑） */
  list(memberId: string): CrossChannelRow[]
  /** 读某个频道最近几条；不在册 = 拒，且说清缺哪一件 */
  read(memberId: string, channelName: string, limit: number): { ok: boolean; error?: string; lines?: string[] }
  /** 以她自己的身份往另一个频道发一句；落盘 + 广播 + 叫醒那边的成员，三件一起做 */
  post(memberId: string, channelName: string, body: string): { ok: boolean; error?: string; fromChannel?: string }
  /**
   * 主动私聊另一位助手（参照物 `lib/tools/dm-tool.ts` 的 `dm`）：
   * 建/复用同一条私聊、以自己身份落一句、叫醒对面。**每位助手都能调**
   * （2026-10-28 用户裁定：私聊权限平分；判据在实现那一侧）。
   */
  dm(memberId: string, to: string, body: string, task?: string, detail?: string): {
    ok: boolean
    error?: string
    channel?: string
    to?: string
    created?: boolean
    /** 带了 task 时同时建出来的蜂群任务 id（对方在她的任务板上看到并交差） */
    taskId?: string
  }
}

let bus: ChannelBus | null = null

export function setChannelBus(next: ChannelBus | null): void { bus = next }
export function getChannelBus(): ChannelBus | null { return bus }
