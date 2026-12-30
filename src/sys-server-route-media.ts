// @ts-nocheck
// T5 路由分片（语音/资产/媒体输入输出、geo3d、Krea2 样式、模型目录与二进制媒体）：自 src/sys-server.ts 按职责拆出，路由顺序/路径/方法/中间件/响应逐条不变
import { makeRouteSend } from './sys-server-route-shared.ts'

export function handleSysServerMediaRoutes(ctx) {
  const { method, path, q, json, res, req, ASSETS_ROOT, COMFY_MODEL_TYPES, MEDIA_ROOT, MEDIA_URL_PREFIX, adoptIntoStore, adoptMany, collectOutputVideo, comfyUpstreamBase, contentTypeFor, copyIntoComfyInput, filesForType, fs, handleEnvRoutes, handleVoiceRoutes, hash8, listMediaDocs, listStoreContents, llmRt, loadComfySettings, mediaAbsOf, mediaContentType, mediaUrlPath, ourModelsRoot, pathMod, providersStore, readAsset, readKrea2Styles, resolveComfyRoot, resolveUnder, resolveVideoInputDir, resolveVideoOutputDir, resolveVideoTempDir, sanitizeMediaName, saveAsset, saveInputDoc, scanComfyModels, send: baseSend, routeState } = ctx
  const send = makeRouteSend(baseSend, routeState)
  const r = (() => {
  if (handleEnvRoutes({ method, path, q, res, send, contextLimitOf: (m, p) => llmRt.contextLimitOf(m, p), contextLimitForCrop: (m, p) => llmRt.contextLimitForCrop(m, p) })) return true
  if (path === '/api/voice/capability' || path === '/api/voice/transcribe'
    || path === '/api/voice/model' || path === '/api/voice/model/state'
    || path === '/api/voice/model/download' || path === '/api/voice/model/cancel'
    || path.startsWith('/api/tts/')) {
    void handleVoiceRoutes({ method, path, res, send, json, providers: providersStore })
      .then((handled) => { if (!handled) send(res, 404, { ok: false, error: '这条语音口没被认出来' }) })
      .catch((e) => send(res, 500, { ok: false, error: `语音这一口自己坏了：${String((e as Error)?.message || e)}` }))
    return true
  }
  // ── 多 Agent 中枢（registry 读写 + CDP 探测/投递）：整体外移 routes-agent-hub.ts，行为零改动 ──；---- platform-04-1 V3: 生成产物登记最小版（04-4 media-assets 归位时替换宿主）----
  if (method === 'POST' && path === '/api/assets') {
    const r = saveAsset(ASSETS_ROOT, json.name, json.dataBase64)
    return send(res, r.ok ? 200 : 400, r)
  }
  if (method === 'GET' && path.startsWith('/api/assets/')) {
    let rel = ''
    try {
      rel = decodeURIComponent(path.slice('/api/assets/'.length))
    } catch { /* 畸形编码 → not_found */ }
    const a = rel ? readAsset(ASSETS_ROOT, rel) : null
    if (!a) return send(res, 404, { ok: false, error: 'not_found' })
    res.writeHead(200, { 'Content-Type': a.contentType, 'Cache-Control': 'no-store' })
    return res.end(a.buf)
  }
  // 输入文档：上传即归档 inputDir（真相源）+ 拷贝一份进 ComfyUI input/（运行副本）；输出文档：SaveVideo 产物从 ComfyUI output/ 经 /view 取回归档 outputDir；── 静态取图：`/media/inputs/<file>` 与 `/media/outputs/<file>` ──；前端 `archivedInputUrl`（comfy-media-url.ts:100）一直在拼这两个地址；它只能退到 `/api/comfy/proxy/view`（转发 ComfyUI 8188）⇒ ComfyUI 没跑就还是空
  if (method === 'GET' && (path.startsWith('/media/inputs/') || path.startsWith('/media/outputs/'))) {
    const inputs = path.startsWith('/media/inputs/')
    const prefix = inputs ? '/media/inputs/' : '/media/outputs/'
    const dir = inputs
      ? resolveVideoInputDir(process.env, loadComfySettings()).dir
      : resolveVideoOutputDir(process.env, loadComfySettings()).dir
    let name = ''
    try { name = decodeURIComponent(path.slice(prefix.length)) } catch { name = path.slice(prefix.length) }
    // 平铺的旧口径照旧（上传与归档都落平铺名），但**允许一层有界的相对子目录**：安全性走单一判据：`sanitizeMediaName`（最后一段）+ `resolveUnder`（根内与穿越），这一格不再自己写一遍；以前这一格是把 `..` 默默丢掉再解析 —— 合法路径（`video/xxx.mp4`）两边一样，只有越权输入变了
    const segs = name.replace(/\\/g, '/').split('/').filter(Boolean)
    if (!segs.length) return send(res, 400, { ok: false, error: 'bad_name' })
    const safe = sanitizeMediaName(segs[segs.length - 1])
    if (!safe) return send(res, 400, { ok: false, error: 'bad_name' })
    const file = resolveUnder(dir, [...segs.slice(0, -1), safe.file].join('/'))
    if (!file) return send(res, 400, { ok: false, error: 'bad_path' })
    let buf
    try { buf = fs.readFileSync(file) } catch (e) {
      return send(res, 404, { ok: false, error: 'not_found', message: String((e as Error)?.message || e), dir })
    }
    res.writeHead(200, {
      'Content-Type': mediaContentType(safe.file),
      'Content-Length': String(buf.length),
      // 图片内容按 URL 说话（带文件名），缓存一分钟 —— 拖进来同名覆盖时要能刷出来
      'Cache-Control': 'private, max-age=60',
    })
    return res.end(buf)
  }

  // 目录解析：env > comfy-settings.json inputDir/outputDir > 默认 data/media/inputs|outputs。
  if (method === 'GET' && path === '/api/media/inputs') {
    const r = resolveVideoInputDir(process.env, loadComfySettings())
    return send(res, 200, { ok: true, ...r, ...(listMediaDocs(r.dir, r.source, r.servedByMedia) as object) })
  }
  if (method === 'GET' && path === '/api/media/outputs') {
    const r = resolveVideoOutputDir(process.env, loadComfySettings())
    return send(res, 200, { ok: true, ...r, ...(listMediaDocs(r.dir, r.source, r.servedByMedia) as object) })
  }
  if (method === 'POST' && path === '/api/media/input/upload') {
    const inDir = resolveVideoInputDir(process.env, loadComfySettings())
    try { fs.mkdirSync(inDir.dir, { recursive: true }) } catch { /* saveInputDoc 内再兜底 */ }
    const saved = saveInputDoc(inDir.dir, json.name, json.dataBase64)
    if (!saved.ok) return send(res, 400, saved)
    // 拷贝运行副本进 ComfyUI input/（LoadImage/LoadVideo 只认那份）；ComfyUI 根不可用则如实降级 ——；data/ 里真相源已落盘，拷贝失败不回滚（消费方可手拷，错误带人话原因）
    const comfyRoot = resolveComfyRoot(process.env, loadComfySettings())
    // 源目录用**刚落盘的那一份**（inDir.dir），别让拷贝方再解析一遍设置 ——；两份口径不一致会出现「落在 data/ 却从 .aziya/ 去拷」，图永远进不了 ComfyUI input
    const copied = comfyRoot.exists
      ? copyIntoComfyInput(comfyRoot.root, String(saved.file), process.env, inDir.dir)
      : { ok: false as const, error: 'comfy_root_missing', message: `ComfyUI 根不存在: ${comfyRoot.root}` }
    return send(res, 200, {
      ok: true,
      file: saved.file,
      path: saved.path,
      url: saved.url,
      bytes: saved.bytes,
      dir: inDir.dir,
      comfyCopy: copied.ok ? { ok: true, file: copied.file, path: copied.path } : copied,
      comfyName: copied.ok ? copied.file : '',
    })
  }
  // P2 geo3d：浏览器本地出 glTF 字节后按内容寻址落盘（画布只拿 `<prefix>-<hash8>.<ext>` 句柄）；只做加法：不接管既有 /api/run/node，老前端仍可走旧通道
  if (method === 'POST' && path === '/api/media/geo3d/put') {
    const prefix = String(json?.prefix || 'geo3d-out').replace(/[^\w\-]/g, '_').slice(0, 40) || 'geo3d-out'
    const ext = String(json?.ext || 'glb').trim().toLowerCase()
    if (ext !== 'glb' && ext !== 'gltf') {
      return send(res, 400, { ok: false, error: 'bad_ext', message: `只收 glb / gltf（收到 ${ext || '(空)'}）` })
    }
    const b64 = String(json?.dataBase64 || '')
    if (!b64) return send(res, 400, { ok: false, error: 'empty_body', message: 'dataBase64 为空' })
    let bytes: Buffer
    try {
      bytes = Buffer.from(b64, 'base64')
    } catch (e) {
      return send(res, 400, { ok: false, error: 'bad_base64', message: String((e as Error)?.message || e) })
    }
    if (bytes.length > 20 * 1024 * 1024) {
      return send(res, 413, { ok: false, error: 'too_large', message: `产物 ${bytes.length} 字节超过 20MB 上限` })
    }
    const dir = pathMod.join(MEDIA_ROOT, 'geo3d')
    try {
      fs.mkdirSync(dir, { recursive: true })
    } catch {
      /* writeFile 会再报 */
    }
    const file = `${prefix}-${hash8(bytes)}.${ext}`
    const abs = pathMod.join(dir, file)
    try {
      fs.writeFileSync(abs, bytes)
    } catch (e) {
      return send(res, 500, { ok: false, error: 'write_failed', message: String((e as Error)?.message || e) })
    }
    return send(res, 200, { ok: true, file, path: abs, url: mediaUrlPath(`geo3d/${file}`), bytes: bytes.length })
  }
  // P3 geo3d：外部 Blender 把 .blend/.fbx/.abc 转成内容寻址 .glb（只做**可选外部进程**桥）；只做加法：不接管既有加载链路；浏览器拿到 glb 句柄后仍走自己的 geo/import-gltf 解析；没装 Blender 时返回 200 + ok:false + code=BLENDER_UNAVAILABLE（UI 出人话，不伪造结果）
  if (method === 'POST' && path === '/api/geo3d/convert') {
    void import('../node-packages/geo3d/geo-blender-node.ts')
      .then((m) =>
        m.convertAssetToGlbNode({
          asset: String(json?.asset || ''),
          blender: String(json?.blender || ''),
          timeoutMs: Number(json?.timeout_s || 300) * 1000,
        }),
      )
      .then((r) => send(res, 200, r))
      .catch((e) => send(res, 500, { ok: false, error: 'convert_failed', message: String((e as Error)?.message || e) }))
    return true
  }
  if (method === 'POST' && path === '/api/media/outputs/collect') {
    const outDir = resolveVideoOutputDir(process.env, loadComfySettings())
    // handle 是同步函数 → fire-and-forget 异步回包（与 /api/comfy/deps 同款约定）
    void collectOutputVideo({
      outputDir: outDir.dir,
      // 产物先落临时目录再进输出目录（半截下载不污染真相源；解析与输入/输出同构）
      tempDir: resolveVideoTempDir(process.env, loadComfySettings()).dir,
      saveRef: (json.saveRef && typeof json.saveRef === 'object' ? json.saveRef : json) as Record<string, unknown>,
      comfyUpstream: comfyUpstreamBase(),
    })
      .then((got) => send(res, got.ok ? 200 : 400, got))
      .catch((e) => send(res, 500, { ok: false, error: 'collect_failed', message: String((e as Error)?.message || e) }))
    return true
  }
  // ---- nodes-06-7: Krea2 样式库只读端（降级结构化，不抛；数据不入库见 mock/krea2-styles.ts 头注）----
  if (method === 'GET' && path === '/api/krea2/styles') {
    return send(res, 200, readKrea2Styles())
  }
  // ---- platform-30 (M3): ComfyUI 本地模型设置 + 只读枚举（fs 全在 mock 侧；渲染进程零枚举）----；（comfyUI-llama-TE/nodes.py:205-208），所以「哪枚是投影件」必须由后端一处算完再给前端 ——；前端自己再写一遍正则，就是下一颗「图片档拿不到视觉塔」的成因。判据在 comfy-models.ts；我们自己的模型目录读数（设置页「选模型那个位置」下面那一格）；`reachable` 才是「这颗现在真拿得到」—— 指针指向的文件被挪走/删了会当场露出来
  if (method === 'GET' && path === '/api/models/store') {
    const storeRoot = ourModelsRoot()
    const { files, refs } = listStoreContents(storeRoot)
    const comfy = resolveComfyRoot(process.env, loadComfySettings())
    return send(res, 200, {
      ok: true,
      root: storeRoot,
      // 说清这一格是从哪来的：env 改过 ⇒ 整块目录可以指到别的盘；没改 ⇒ 隐私根下的默认位置
      rootSource: process.env.AZIYA_MODELS_DIR ? 'env' : 'default',
      comfyRoot: comfy.root,
      comfyExists: comfy.exists,
      files,
      refs,
    })
  }
  // 把一枚模型收进我们的目录。默认**只登记指针**（本机实测跨盘 link=EXDEV、symlink=EPERM；而复制一份 16.5GB 是凭空多占盘），`copy:true` 才是明确要实体文件。回包里 `mode` 说的是；实际做到的那一步**，不是请求做的那一步
  if (method === 'POST' && path === '/api/models/store/adopt') {
    const kind = String(json?.kind || '')
    const name = String(json?.name || '')
    const sourcePath = String(json?.sourcePath || '')
    if (!kind || !name || !sourcePath) return send(res, 400, { ok: false, error: 'bad_request', message: 'kind / name / sourcePath 三者都得给' })
    const r = adoptIntoStore({ kind, name, sourcePath, copy: json?.copy === true })
    return send(res, r.ok ? 200 : 400, { ...r, root: ourModelsRoot() })
  }
  // 整类收编 —— 把「现在只能从 ComfyUI 目录读到的那些」一次性登记进我们的目录；这就是用户那句「你把对应的模型读取出来，放到一个文件夹里」的落点：登记不占盘；之后模型放哪、ComfyUI 装没装，都不再影响我们的图能不能找到它
  if (method === 'POST' && path === '/api/models/store/adopt-comfy') {
    const kind = String(json?.kind || 'llm')
    const scan = scanComfyModels(process.env, loadComfySettings())
    if (!scan.ok) return send(res, 400, { ok: false, error: scan.reason, message: `ComfyUI 目录读不到（${scan.root}），没什么可收编` })
    const modelsDir = scan.modelsDir
    // 类型键 → 该去 models/ 下哪个目录：判据只有 COMFY_MODEL_TYPES 那一份，这里查表不另写
    const spec = COMFY_MODEL_TYPES.find((t) => t.key === kind)
    if (!spec) return send(res, 400, { ok: false, error: 'unknown_kind', message: `模型类型表里没有这一类：${kind}` })
    const items = filesForType(scan, kind).map((f) => ({ name: f.name, sourcePath: pathMod.join(modelsDir, f.dir, ...f.name.split('/')) }))
    const results = adoptMany({ kind, items, copy: json?.copy === true })
    const count = (m: string) => results.filter((x) => x.mode === m).length
    return send(res, 200, {
      ok: true,
      root: ourModelsRoot(),
      kind,
      total: results.length,
      // 五种模式各多少：界面上「收进来了」必须分得清是实体、链接还是指针，别报成一个数
      link: count('link'), symlink: count('symlink'), junction: count('junction'), copy: count('copy'), pointer: count('pointer'), already: count('already'),
      note: count('pointer') > 0 ? '其中只登记了指针（链接不可用且未开复制），模型文件仍在原处；要实体请带 copy:true 再收一次' : '',
    })
  }
  // 把「本机 models/LLM 里那颗 .gguf（+ 配套投影件）」在**我们自己的** 8190 上拉起来；（comfyUI-llama-TE/nodes.py:1085-1232，并按 mmproj 建视觉 chat_handler :1156-1173）；图片档更是被上游一句 `image input is not supported - hint: provide the mmproj` 挡死；起不再有独立二进制：模型的装载/卸载全归内置引擎（llama-inproc.ts）；空闲卸载那一格：GET 看现在设成几分钟，POST 改它（0 = 载上就一直占着，不睡眠）；节点族依赖自检（声明在节点包内；fs 口径常得、上游口径仅 ComfyUI 在跑时得）；泛化：?package=minimax-h3 分发到对应包的依赖表（缺省 krea2，老消费方零改动）；handle 是同步函数 → fire-and-forget 异步回包（保持"已处理"返回值约定不被 Promise 污染）；ComfyUI 运行时状态 / 启停（生命周期在 comfy-runtime.ts；handle 同步 → fire-and-forget 回包）；status: deep=1 才做 python 深探（约 10 秒，spawnSync 阻塞一瞬）；start: 幂等，可能等 120 秒（前端超时已放宽）；---- platform-26: 二进制媒体服务（头像等二进制资产）----；契约：GET /media/<kind>/[<id>/]<file>，物理根 = data/media/（见 mock/runtime-data.ts）；鉴权沿用 main 里的 token 门：`<img src>` 无法带 Authorization 头，前端由；resolveAvatarSrc() 以 `?token=` 查询参数带上（authTokenFromReq 已支持该通道）；不做 token 豁免** —— 后端 host 可为非回环，豁免等于把头像对局域网开放；不走 send()：该函数恒发 no-store 且 JSON 化，二进制与长缓存都要求独立响应头
  if (method === 'GET' && path.startsWith(MEDIA_URL_PREFIX)) {
    let rel = ''
    try {
      rel = decodeURIComponent(path.slice(MEDIA_URL_PREFIX.length))
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({ error: 'bad_request', message: '路径编码非法' }))
    }
    // media/user/*          → .aziya/media/    （真人头像）；media/<其它>          → data/media/      （ComfyUI 上传/产出，共享）；URL 形状与配置里存的值**逐字节不变**（mediaUrlPath 未改），只是物理根不同 ——；前端 resolveAvatarSrc 与已落库的 /media/... 路径因此零迁移
    const abs = mediaAbsOf(rel)
    if (!abs) {
      res.writeHead(403, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({ error: 'forbidden', message: '路径越权' }))
    }
    let buf
    try {
      buf = fs.readFileSync(abs)
    } catch {
      res.writeHead(404, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({ error: 'not_found', path: rel }))
    }
    res.writeHead(200, {
      'Content-Type': contentTypeFor(abs),
      'Content-Length': buf.length,
      // 文件名内含内容 hash → 换图即换 URL，可放心长缓存
      'Cache-Control': 'public, max-age=31536000, immutable',
    })
    return res.end(buf)
  }
  })()
  return r !== undefined || routeState.handled
}
