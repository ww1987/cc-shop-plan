# 后端生产镜像：Node 20 Alpine，多阶段（依赖层 + 运行层），非 root
FROM node:20-alpine AS deps
WORKDIR /app
COPY package*.json ./
# 仅生产依赖；better-sqlite3 已移除，镜像内无原生编译
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

FROM node:20-alpine AS runner
ENV NODE_ENV=production
WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY package*.json ./
COPY src ./src
COPY migrations ./migrations
# SQLite→MySQL 一次性迁移脚本依赖 SQLite 驱动，不进入运行镜像
COPY scripts/migrate.js ./scripts/migrate.js

USER node
EXPOSE 3000

# Alpine 无 curl，用 Node 内置 fetch 探活（与 /api/health 的 DB ping 对齐）
HEALTHCHECK --interval=10s --timeout=3s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# 先等待 MySQL 并执行版本化迁移，再启动 API（种子由 index.js 幂等完成）
CMD ["sh", "-c", "node scripts/migrate.js && node src/index.js"]
