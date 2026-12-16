# 前端生产镜像：Node 构建 dist → nginx:1.27-alpine，运行镜像不含 Node 与源码
# 构建上下文为仓库根目录（需要同时拷贝 client/ 与 deploy/nginx.conf）
FROM node:20-alpine AS build
WORKDIR /app
COPY client/package*.json ./
RUN npm ci --no-audit --no-fund
COPY client/ ./
# 接口基址保持同源 /api，不注入绝对 API 域名
RUN npm run build

FROM nginx:1.27-alpine AS runtime
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=10s --timeout=3s --retries=5 \
  CMD wget -q -O- http://127.0.0.1/healthz || exit 1
