// @ts-nocheck
// T5 路由分片（channels 群聊 REST（列表/导入导出/消息/频道增删改））：自 src/sys-server.ts 按职责拆出，路由顺序/路径/方法/中间件/响应逐条不变
import { makeRouteSend } from './sys-server-route-shared.ts'

export function handleSysServerChannelsRoutes(ctx) {
  const { method, path, q, json, res, req, channelTicker, channels, crypto, markUserRead, persistChannelsNow, removeChannelByName, userUnread, send: baseSend, routeState } = ctx
  const send = makeRouteSend(baseSend, routeState)
  const r = (() => {

  // ---- desk files + fs read (拆至 mock/routes-desk.ts) ----

  // ---- channels 群聊域 + swarm 蜂群任务图 (拆至 mock/routes-channels.ts) ----
  if (method === 'GET' && path === '/api/channels') {
    return send(res, 200, {
      ok: true,
      channels: channels.map((channel: any) => {
        const last = channel.messages?.[channel.messages.length - 1]
        return {
          ...channel,
          lastMessage: String(last?.body || ''),
          lastSender: String(last?.sender || ''),
          lastTimestamp: last?.timestamp || '',
          newMessageCount: userUnread(channel),
          busyMembers: channelTicker.busyMembersIn(String(channel.name || '')),
        }
      }),
      bookmarks: channelTicker.bookmarksJson(),
    })
  }
  if (method === 'GET' && path === '/api/channels/export') {
    return send(res, 200, { kind: 'openaziya.channels', version: 1, exportedAt: new Date().toISOString(), channels })
  }
  if (method === 'POST' && path === '/api/channels/import') {
    const incoming = Array.isArray(json?.channels) ? json.channels : []
    let imported = 0
    for (const raw of incoming) {
      if (!raw || typeof raw !== 'object' || !String(raw.name || '').trim()) continue
      const name = String(raw.name).trim()
      if (channels.some((channel: any) => channel.name === name)) continue
      channels.push({
        ...raw,
        id: String(raw.id || crypto.randomUUID()),
        name,
        members: Array.isArray(raw.members) ? raw.members.map(String) : [],
        messages: Array.isArray(raw.messages) ? raw.messages : [],
        settings: raw.settings && typeof raw.settings === 'object' ? raw.settings : {},
      })
      imported += 1
    }
    persistChannelsNow()
    return send(res, 200, { ok: true, imported })
  }
  const channelRoute = path.match(/^\/api\/channels\/([^/]+)(?:\/([^/]+))?$/)
  if (channelRoute) {
    const name = decodeURIComponent(channelRoute[1])
    const action = channelRoute[2] || ''
    const channel = channels.find((item: any) => item.name === name)
    if (method === 'GET' && !action) {
      if (!channel) return send(res, 404, { ok: false, error: 'not_found' })
      markUserRead(channel)
      return send(res, 200, { ok: true, ...channel, newMessageCount: 0, busyMembers: channelTicker.busyMembersIn(name) })
    }
    if (method === 'POST' && action === 'messages') {
      if (!channel) return send(res, 404, { ok: false, error: 'not_found' })
      const body = String(json?.body || '').trim()
      if (!body) return send(res, 400, { ok: false, error: 'body 不能为空' })
      const message = { id: String(json?.id || crypto.randomUUID()), sender: 'user', body, timestamp: new Date().toISOString() }
      channel.messages = Array.isArray(channel.messages) ? channel.messages : []
      channel.messages.push(message)
      persistChannelsNow()
      channelTicker.arrive(channel)
      return send(res, 200, { ok: true, message, channel })
    }
    if (method === 'GET' && action === 'export') {
      if (!channel) return send(res, 404, { ok: false, error: 'not_found' })
      const markdown = [`# ${channel.name}`, '', ...(channel.messages || []).map((message: any) => `**${message.sender || '?'}** · ${message.timestamp || ''}\n\n${message.body || ''}`)].join('\n\n')
      return send(res, 200, { ok: true, markdown, filename: `${channel.name}.md` })
    }
    if (method === 'PATCH' && !action) {
      if (!channel) return send(res, 404, { ok: false, error: 'not_found' })
      const nextName = String(json?.name || channel.name).trim()
      if (!nextName) return send(res, 400, { ok: false, error: 'name 不能为空' })
      if (nextName !== channel.name) {
        if (channels.some((item: any) => item.name === nextName)) return send(res, 409, { ok: false, error: '频道重名' })
        channelTicker.rename(channel.name, nextName)
        channel.name = nextName
      }
      if (json?.description !== undefined) channel.description = String(json.description)
      if (json?.pinned !== undefined) channel.pinned = json.pinned === true
      if (Array.isArray(json?.members)) channel.members = json.members.map(String)
      if (json?.settings && typeof json.settings === 'object') channel.settings = { ...(channel.settings || {}), ...json.settings }
      if (json?.allowNetwork !== undefined) channel.allowNetwork = json.allowNetwork !== false
      if (json?.allowTools !== undefined) channel.allowTools = json.allowTools !== false
      persistChannelsNow()
      return send(res, 200, { ok: true, channel })
    }
    if (method === 'DELETE' && !action) {
      if (!channel) return send(res, 404, { ok: false, error: 'not_found' })
      channelTicker.forget(name)
      removeChannelByName(name)
      persistChannelsNow()
      return send(res, 200, { ok: true, deleted: true })
    }
  }
  if (method === 'POST' && path === '/api/channels') {
    const name = String(json?.name || '').trim()
    const members = Array.isArray(json?.members) ? json.members.map(String) : []
    if (!name) return send(res, 400, { ok: false, error: 'name 不能为空' })
    if (channels.some((channel: any) => channel.name === name)) return send(res, 409, { ok: false, error: '频道重名' })
    const channel = {
      id: String(json?.id || crypto.randomUUID()), name, description: String(json?.description || ''),
      members, messages: [], pinned: false, settings: json?.settings && typeof json.settings === 'object' ? json.settings : {},
      allowNetwork: json?.allowNetwork !== false, allowTools: json?.allowTools !== false,
    }
    channels.push(channel)
    persistChannelsNow()
    return send(res, 200, { ok: true, channel })
  }

  // ---- knowledge 知识库域 (拆至 mock/routes-knowledge.ts) ----；agentConfigs / channelTicker / takeovers 是 `source:'agents'` 那一档的行来源（Base 卡片当接管屏）：busy 徽标仍只认 ticker 那一个真相源，接管读数仍只从 viewTakeover 出（在 takeover-rows 那一处）

  // ---- novels 小说域 (拆至 mock/routes-novel.ts，一书一家落 data/novels/) ----

  })()
  return r !== undefined || routeState.handled
}
