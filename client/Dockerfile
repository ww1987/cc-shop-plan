# 前端生产镜像：Node 构建 dist → nginx-unprivileged（非 root，监听 8080）
# 构建上下文为仓库根目录（需要同时拷贝 client/ 与 deploy/nginx.conf）
FROM node:20-alpine AS build
WORKDIR /app
COPY client/package*.json ./
RUN npm ci --no-audit --no-fund
COPY client/ ./
# 接口基址保持同源 /api，不注入绝对 API 域名
RUN npm run build

# nginxinc/nginx-unprivileged 默认以 UID 101 运行，无需 root 绑定 80
FROM nginxinc/nginx-unprivileged:1.27-alpine AS runtime
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --retries=5 \
  CMD wget -q -O- http://127.0.0.1:8080/healthz || exit 1
