# Aziya Web Shell（Docker 版）

把 Aziya 前端构建产物原样搬进 nginx，得到一个纯静态的 Web 版 Aziya。
没有后端、没有 node-packages、没有 Electron 能力。

## 发版模型：Docker 版独立维护

Docker 版**不跟随 Windows 打包链路**，有自己的发布通道：

```
本地构建 dist/  ──►  aziya-dist-<version>.tar.gz
                          │
                          ▼
              Release docker-v<version>（资产）
                          │
                          ▼
        GitHub Actions: Publish Docker image
                          │
                          ▼
        ghcr.io/icesysoar/aziya-frontend:<version>
        （linux/amd64 + linux/arm64）
```

CI 取 `dist/` 的优先级：

1. **Release 资产 `aziya-dist-<version>.tar.gz`**（推荐，Docker 专用）
2. 回退：`Aziya-<version>-Windows-x64.exe` 里的 `app.asar → dist/`（兼容旧流程）

公开仓库的 `node-packages/` 只有骨架，CI 里无法独立构建前端，
所以 dist 由维护方在本地构建后作为 Release 资产上传。

## 发版流程（一键）

```bash
export GITHUB_TOKEN=ghp_xxx        # 需要 repo + workflow 权限
./docker/release-docker.sh 0.1.14
```

脚本会：构建 dist → 注入 web-config.js → 打包 → 创建/更新
`docker-v<version>` Release → 上传资产。Release 发布后 Actions 自动构建镜像。

手动补发：Actions 页面跑 `Publish Docker image`，填版本号即可。

镜像 tag：

| tag | 含义 |
|---|---|
| `x.y.z` | 精确版本 |
| `x.y.z-web` | 同上，保留历史命名习惯 |
| `latest` | 最新正式版（预发布版本不会覆盖） |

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