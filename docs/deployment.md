# 部署说明（Docker Compose）

面向单机部署：Nginx 托管前端 `dist` 并反代 `/api`，Express API 与 MySQL 只在内网 `shop-net` 中可达，对外仅暴露一个 Web 端口（默认 8080）。

对应任务：OPS-01~09（D-01~D-06），验收标准 AC-DEP-01~13。文档中的命令可直接复制执行（在仓库根目录）。

## 1. 前置条件

| 项 | 要求 |
| ---- | ---- |
| Docker | 24+（含 Compose v2，`docker compose` 子命令可用） |
| 内存 | ≥ 2 GB（MySQL 约占 400 MB） |
| 磁盘 | ≥ 3 GB（两个镜像 + MySQL 数据卷 + 备份） |
| 端口 | 宿主 `WEB_PORT`（默认 8080）空闲；3306/3000 不需要开放 |
| 网络 | 首次部署需能拉取 `node:20-alpine`、`nginx:1.27-alpine`、`mysql:8.0` |

镜像内不包含 Node 源码级依赖的前端构建产物以外的内容：前端运行镜像仅 Nginx + `dist`，后端运行镜像仅生产依赖 + `src/`、`migrations/`、`scripts/migrate.js`。

## 2. 文件清单

| 文件 | 作用 |
| ---- | ---- |
| `docker-compose.yml` | 三服务编排：`mysql` / `api` / `web` |
| `.env.example` | 环境变量样例，`cp` 后修改 |
| `server/Dockerfile` | 后端多阶段镜像（`npm ci --omit=dev`、非 root、HEALTHCHECK、迁移重试） |
| `server/.dockerignore` | 排除 `test/`、`.env`、`shop.db*` 与本地依赖 |
| `client/Dockerfile` | 前端多阶段镜像（Node 构建 → `nginx:1.27-alpine`） |
| `.dockerignore` | 根构建上下文排除 `node_modules`、`dist`、`.env`、`.git` |
| `deploy/nginx.conf` | SPA 回退、`/api` 反代、`/healthz`、缓存与 gzip |
| `deploy/smoke.sh` | 冒烟脚本（5 项断言） |
| `deploy/backup.sh` / `deploy/restore.sh` | 备份 / 恢复 |
| `server/scripts/migrate.js` | 容器启动迁移入口（MySQL 未就绪时重试） |

## 3. 变量与端口清单

| 变量 | 默认值 | 必填 | 影响 |
| ---- | ---- | ---- | ---- |
| `WEB_PORT` | `8080` | 否 | 宿主唯一对外端口（映射到容器 80） |
| `MYSQL_ROOT_PASSWORD` | 无 | **是** | MySQL root 密码；缺失时 compose 直接报错 |
| `MYSQL_DATABASE` | `cc_shop` | 否 | 业务库名，同时作为 API 的 `DB_NAME` |
| `DB_USER` | `root` | 否 | API 连接用户，需建表/改表权限 |
| `DB_PASSWORD` | 无 | **是** | API 连接密码，需与 `MYSQL_ROOT_PASSWORD` 一致 |
| `JWT_SECRET` | 空 | 生产**必填** | 缺失或为默认值时 `NODE_ENV=production` 的 API 直接退出（AC-DEP-08） |
| `CORS_ORIGIN` | `http://localhost:8080` | 否 | 跨域白名单；同源部署可保持默认 |

容器内固定值（compose 已设，无需在 `.env` 覆盖）：`NODE_ENV=production`、`PORT=3000`、`DB_HOST=mysql`、`DB_PORT=3306`、`TZ=Asia/Shanghai`、`MIGRATE_RETRIES=30`、`MIGRATE_RETRY_DELAY_MS=2000`；MySQL 以 `utf8mb4` / `utf8mb4_0900_ai_ci` / `--default-time-zone=+00:00` 启动。

端口矩阵：

| 服务 | 容器端口 | 宿主端口 | 说明 |
| ---- | ---- | ---- | ---- |
| `web` | 80 | `${WEB_PORT}` | 唯一对外入口 |
| `api` | 3000 | 不映射 | 仅 `shop-net` 内可达 |
| `mysql` | 3306 | 不映射 | 仅 `shop-net` 内可达 |

## 4. 首次部署

```bash
git clone <repo-url> cc-shop-plan && cd cc-shop-plan

# 1) 生成 .env 并替换两个密码与 JWT 密钥
cp .env.example .env
sed -i "s/^MYSQL_ROOT_PASSWORD=.*/MYSQL_ROOT_PASSWORD=$(openssl rand -hex 16)/" .env
sed -i "s/^DB_PASSWORD=.*/DB_PASSWORD=$(grep '^MYSQL_ROOT_PASSWORD=' .env | cut -d= -f2)/" .env
sed -i "s/^JWT_SECRET=.*/JWT_SECRET=$(openssl rand -hex 32)/" .env

# 2) 构建并启动（首次会拉取基础镜像）
docker compose up -d --build

# 3) 等待三个容器 healthy
docker compose ps

# 4) 冒烟
bash deploy/smoke.sh
curl -s http://localhost:8080/api/health
```

预期：

- 无需手工建库或执行 SQL：`api` 启动时先跑 `server/scripts/migrate.js`（版本化 DDL），再由 `src/index.js` 迁移 + 幂等种子；MySQL 未就绪时按 `MIGRATE_RETRIES × MIGRATE_RETRY_DELAY_MS`（默认 60 秒）重试，耗尽即退出并被重启（AC-DEP-09）。
- 种子账号：`admin/admin123`、`demo/demo123`、`staff/staff123`。重启不会重复灌种子（`seed_meta` 记录）。
- 浏览器访问 `http://<host>:8080`，深链（如 `/boarding/store/1`）刷新返回 200。
- 首次登录后立即修改演示密码（安全基线，见 §10）。

## 5. 升级

```bash
# 1) 先备份
bash deploy/backup.sh

# 2) 拉代码并重建（迁移随容器启动执行）
git pull
docker compose up -d --build

# 3) 复核
docker compose ps
bash deploy/smoke.sh
docker compose logs --tail=100 api
```

迁移失败时 API 容器会退出而非带病启动，先在日志中定位（`docker compose logs api`），修好后重试。注意 MySQL 的 DDL 会自动提交且迁移脚本不含 `IF NOT EXISTS`，半失败必须按 `README.md` 的「迁移半失败恢复」处理。

## 6. 日常运维

```bash
docker compose ps                      # 状态与健康
docker compose logs -f --tail=100 api  # API 日志（json-file，10m × 3 轮转）
docker compose restart api             # 仅重启 API
docker compose down                    # 停止，保留数据卷
docker compose down -v                 # 停止并清空数据库（会重新迁移 + 种子）
```

健康检查：`web` 用 `wget /healthz`，`api` 用 Node `fetch('/api/health')`（含 DB ping），`mysql` 用 `mysqladmin ping`。

## 7. 备份与恢复

```bash
# 备份到 backups/mysql-<时间戳>.sql.gz（宿主目录）
bash deploy/backup.sh

# 恢复（会覆盖当前库，必须显式确认）
bash deploy/restore.sh backups/mysql-20261216-120000.sql.gz --yes
# 或：CONFIRM=yes bash deploy/restore.sh <file>
```

建议用宿主机 cron 每日执行备份，并把 `backups/` 复制到宿主之外的存储（`backups/` 已被 `.gitignore` 忽略）。恢复后脚本会自动 `docker compose restart api` 重建连接池，再跑 `deploy/smoke.sh` 复核。

## 8. 回滚

默认 24 小时窗口（与 README 的迁移方案一致）：

| 级别 | 触发条件 | 动作 |
| ---- | ---- | ---- |
| **R1 代码回滚** | 上线后尚未产生新业务数据 | `git checkout <上一个稳定 tag/commit>` → `docker compose up -d --build`；如数据库已迁移，再 `bash deploy/restore.sh <上线前备份> --yes` 回到旧结构。目标 30 分钟内恢复 |
| **R2 数据回滚** | 已产生少量新数据，必须退回 SQLite | 停止写入 → 用迁移脚本的 `--verify` 对比备份差异 → 人工导出为 SQLite（尽力而为）→ 业务签字确认丢失范围。窗口 24 小时内 |
| **R3 前滚修复** | 超过 24 小时或数据量大 | 不回 SQLite：修复缺陷 + 数据订正脚本前滚，订正语句留审计记录（写入团队变更单） |

镜像回滚也可不切代码，直接用上一版构建产物：`docker compose build api web` 前先 `git checkout <commit>`，或用 `docker save/load` 保留的旧镜像 + `docker compose up -d --no-build`。

## 9. 常见故障

| 现象 | 排查 | 处理 |
| ---- | ---- | ---- |
| `api` 反复重启 | `docker compose logs api` 出现 `ECONNREFUSED` / `Access denied` | 检查 `DB_PASSWORD` 与 `MYSQL_ROOT_PASSWORD` 是否一致；确认 `mysql` 容器 healthy |
| `api` 启动即退出并提示 `必须配置 JWT_SECRET` | `.env` 中 `JWT_SECRET` 为空 | 执行 `openssl rand -hex 32` 写入 `.env` 后 `docker compose up -d` |
| 页面 502 | `api` 不健康或未启动 | `docker compose ps` 确认 api healthy；`curl localhost:8080/api/health` |
| 深链刷新 404 | `deploy/nginx.conf` 未生效或镜像未重建 | 确认 `try_files $uri $uri/ /index.html` 存在，`docker compose up -d --build web` |
| 发版后仍是旧页面 | `index.html` 被缓存 | 确认响应头 `Cache-Control: no-store`；`/assets/` 为 immutable 长缓存属正常 |
| `/api/not-exist` 返回 HTML | Nginx 把 API 404 回退成 index | 保留 `location /api/` 反代，不要在其内部使用 `try_files`；API 侧已统一返回 `{code:404}` |
| 时间差 8 小时 | MySQL 时区或容器 `TZ` 被改 | 保持 `--default-time-zone=+00:00` 与 `TZ=Asia/Shanghai`，业务日期由 SQL/服务层按上海日期计算 |
| 上传图片 413 | 请求体超过 2 MB | 调整 `deploy/nginx.conf` 的 `client_max_body_size` 与 `src/app.js` 的 JSON limit |

## 10. 安全基线

- 不改默认演示密码（`admin/admin123` 等）不得对外提供服务。
- 生产必须设置随机 `JWT_SECRET`；缺失或使用默认值时 API 拒绝启动。
- MySQL 与 API 不映射宿主端口；仅 Web 端口对外。
- `server_tokens off`、`X-Content-Type-Options`、`X-Frame-Options`、`Referrer-Policy` 已由 Nginx 统一下发。
- `.env` 与 `backups/` 不入库；`.env` 权限建议 `chmod 600`。
- 本期不包含 HTTPS 自动化：对外部署请在宿主或上层网关终结 TLS。

## 11. 无 Docker 的开发路径

部署不绑定容器，本地开发保持两条独立进程（仅需本机 MySQL 8.0.30+）：

```bash
# 后端
cd server && npm install && cp .env.example .env
npm run db:migrate && npm run db:seed && npm run dev   # http://localhost:3000

# 前端（另一个终端）
cd client && npm install && npm run dev                # http://localhost:5173，vite 代理 /api → 3000
```

后端测试同样只依赖 MySQL：`cd server && npm test`（每个测试文件用独立 schema）。

## 12. 验收对照（AC-DEP）

| AC | 操作 | 预期 |
| ---- | ---- | ---- |
| AC-DEP-01 | `cp .env.example .env && docker compose up -d --build` | 一次成功，三容器 healthy，无需手工建库 |
| AC-DEP-02 | 首次启动后看 `api` 日志与库表 | 自动迁移 + 种子，演示账号可登录，重启不重复灌种子 |
| AC-DEP-03 | 浏览器访问 `/boarding/store/1` 并刷新 | 200 且渲染页面 |
| AC-DEP-04 | `curl -i localhost:8080/api/products` | `{code:0,...}`、`Cache-Control: no-store`，与直连 3000 一致 |
| AC-DEP-05 | `curl -I localhost:8080/assets/<hash>.js`、`/index.html` | 资源 `immutable, max-age=31536000`；入口 `no-store` |
| AC-DEP-06 | `curl -H 'Accept-Encoding: gzip' -I ...` | 主 JS 与 `/api/products` 返回 `Content-Encoding: gzip`；<1KB 响应不压缩 |
| AC-DEP-07 | `down` 再 `up -d` / `down -v` 再 `up -d` | 前者数据保留，后者清空并重新种子 |
| AC-DEP-08 | `.env` 清空 `JWT_SECRET` 后启动 api | 容器退出并打印「必须配置 JWT_SECRET」 |
| AC-DEP-09 | 只启动 api（MySQL 未就绪） | 迁移重试而非崩溃；MySQL healthy 后完成迁移并转为 healthy |
| AC-DEP-10 | 推送含 Dockerfile 变更的提交 | CI 的 `deploy` job 执行构建 + `compose config -q` + 容器冒烟，失败阻断合并 |
| AC-DEP-11 | `docker run --rm --entrypoint sh <web-image> -c 'ls /usr/share/nginx/html; command -v node || echo no-node'`（`/app` 不存在同样说明无源码） | 仅 `dist` 静态产物与 nginx 配置，输出 `no-node`，无 `node_modules`、无 `src/` |
| AC-DEP-12 | 按本文档从零操作 | 30 分钟内完成部署并走通「登录 → 预约 → 下单」 |
| AC-DEP-13 | `curl -i localhost:8080/api/not-exist` | JSON `{code:404}`，不被回退成 index.html |

## 13. 演练与验证记录（2026-12-16）

| 项 | 方式 | 结果 |
| ---- | ---- | ---- |
| 后端测试 | `cd server && npm test`（本机 MySQL 8.0.43） | 43/43 通过（含部署守卫：缺 JWT_SECRET 退出、迁移重试） |
| 前端构建 | `cd client && npm ci && npm run build` | 成功，产出带 hash 的 `/assets/*.js` |
| compose 静态解析 | PyYAML 解析 + 断言（三服务、仅 web 暴露端口、healthcheck、named volume、`shop-net`、日志轮转、变量插值） | 通过 |
| Dockerfile 静态核对 | 逐行核对 `FROM/COPY/--from/USER/HEALTHCHECK`、构建上下文文件存在性、`.dockerignore` 排除项 | 通过 |
| 备份/恢复脚本语法 | `bash -n deploy/*.sh` | 通过 |
| 容器构建与运行、`nginx -t`、镜像体积、healthcheck 实测 | 需 Docker 环境，本开发沙箱无 Docker/nginx | **未实测**，由 CI `deploy` job 与首次部署执行 |
