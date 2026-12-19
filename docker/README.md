# Aziya Web Shell（Docker 版）

把 Windows 安装包里的渲染层原样搬进 nginx，得到一个纯静态的 Web 版 Aziya。
没有后端、没有 node-packages、没有 Electron 能力。

## 和 Windows 版怎么保持同步

镜像里的 `dist/` **不是**在 CI 里重新构建的，而是直接从对应版本的
`Aziya-<version>-Windows-x64.exe` 里解出 `app.asar`、再取出 `dist/`。

```
Release v0.1.14
  └─ Aziya-0.1.14-Windows-x64.exe
       └─ app.asar
            └─ dist/  ──►  docker/context/dist/  ──►  镜像 /usr/share/nginx/html
```

所以：

- Windows 版发什么版本，Docker 版就是什么版本，前端代码逐字节一致；
- 不需要在 Docker 侧再跑一次 `npm run build`，也就不存在"两边构建产物对不上"；
- 公开仓库的 `node-packages/` 只有骨架（5 个文件），本来也构建不出完整前端，
  走安装包提取是唯一可靠路径。

## 发版流程

1. 改 `package.json` 版本号（`npm run version:bump -- --set=x.y.z`）；
2. 推 tag：`git tag vx.y.z && git push origin vx.y.z`；
3. `Release` workflow 在 Windows runner 上打包并创建 Release；
4. Release 发布完成后，`Publish Docker image` 自动触发：
   - 下载该版本的 exe
   - 解出 `dist/`
   - 构建 amd64 镜像并跑冒烟测试
   - 通过后构建 `linux/amd64,linux/arm64` 双架构并推送
   - 校验 manifest 里两个架构都在

镜像 tag：

| tag | 含义 |
|---|---|
| `x.y.z` | 精确版本 |
| `x.y.z-web` | 同上，保留历史命名习惯 |
| `latest` | 最新正式版（预发布版本不会覆盖） |

给历史版本补镜像：Actions 里手动跑 `Publish Docker image`，填版本号即可
（前提是该版本的 Release 已存在）。

## 本地构建

```bash
# 1. 准备构建上下文（需要本机有该版本的 exe）
mkdir -p docker/context
7z x Aziya-0.1.14-Windows-x64.exe -o/tmp/nsis -y
npx @electron/asar extract /tmp/nsis/resources/app.asar /tmp/asar
cp -R /tmp/asar/dist docker/context/dist
cp docker/Dockerfile docker/nginx.conf docker/web-config.js docker/.dockerignore docker/context/

# 2. 补 web-config.js 引用（如果 index.html 里没有）
#    见 .github/workflows/docker-publish.yml 里的 node 片段

# 3. 构建 + 冒烟测试
docker build -t aziya-web:local docker/context
bash docker/smoke-test.sh aziya-web:local
```

多架构本地构建：

```bash
docker buildx build \
  --platform linux/amd64,linux/arm64 \
  -t aziya-web:local \
  --load docker/context   # 多架构不能用 --load，改成 --push 或 --output type=oci
```

## 运行

```bash
docker run -d --name aziya-web -p 8081:80 --restart unless-stopped \
  ghcr.io/icesysoar/aziya-frontend:latest
```

或者用 `docker/docker-compose.yml`。

## 接口语义（重要）

Web Shell 没有后端，所以：

| 路径 | 行为 |
|---|---|
| `/healthz` | 200 `ok` |
| `/api/node-packages` | 200 空包列表，让渲染层以 external 模式启动 |
| `/api/*` 其他 | 404 + JSON，**不会**回落到 index.html |
| `/ws/*` | 404 |

`/api/` 绝不能回落 index.html：200 的 HTML 会被前端当接口数据解析，启动直接崩。

## 已知边界

- 右上角"浏览器"按钮不可用。它依赖 Electron 的 `BrowserWindow` / `webview` /
  `WebContentsView` / 调试协议，纯静态 Web 环境没有这些能力。
- 节点包、自动化、MCP 工具链都不可用，这些需要桌面端后端。
- 需要完整功能请用 Windows 桌面版。

## 挂载宿主机目录时的权限

镜像内文件属主是 root、权限 644，nginx worker 能正常读。
如果你把 `dist` 挂载到宿主机目录（btrfs / 某些 NAS 文件系统），
nginx worker 用户可能读不到，表现为全站 403。此时在 `nginx.conf` 顶部加：

```nginx
user root;
```

（仅挂载场景需要，镜像内不需要。）