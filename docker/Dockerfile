# Aziya Web Shell
# ---------------------------------------------------------------------------
# 纯静态渲染层：内容来自前端构建产物 dist/，没有后端、
# 没有 node-packages、没有 Electron 能力。
#
# 构建上下文由 CI 准备（docker/context）：
#   dist/          前端产物（优先取 Release 资产 aziya-dist-*.tar.gz，
#                  回退到 Windows 安装包 app.asar 提取）
#   nginx.conf     站点配置
#   web-config.js  运行时配置
# 本地构建方式见 docker/README.md。

FROM nginx:1.27-alpine

ARG APP_VERSION=dev
ARG VCS_REF=unknown
ARG BUILD_DATE=unknown

LABEL org.opencontainers.image.title="Aziya Web Shell" \
      org.opencontainers.image.description="Static Aziya renderer extracted from the Windows installer; no backend, no node packages." \
      org.opencontainers.image.version="${APP_VERSION}" \
      org.opencontainers.image.revision="${VCS_REF}" \
      org.opencontainers.image.created="${BUILD_DATE}" \
      org.opencontainers.image.source="https://github.com/icesysoar/Aziya-frontend" \
      org.opencontainers.image.licenses="Proprietary"

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY dist/ /usr/share/nginx/html/
COPY web-config.js /usr/share/nginx/html/web-config.js

# 构建期自检：缺文件、引用没注入、配置写错，都在构建阶段红掉，
# 不把坏镜像推到 registry 再等人发现。
RUN set -eux; \
    test -f /usr/share/nginx/html/index.html; \
    test -f /usr/share/nginx/html/web-config.js; \
    grep -q 'web-config.js' /usr/share/nginx/html/index.html; \
    nginx -t

EXPOSE 80
STOPSIGNAL SIGQUIT

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O - http://127.0.0.1/healthz >/dev/null || exit 1