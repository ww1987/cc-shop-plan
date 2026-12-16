# S2/S3 回归报告（test/p1-s2s3）

- 基线：`main@8fd72f1`
- 前端 `p1/s2-frontend@189f218`：fast-forward 合入
- 后端 `p1/s2s3-backend@e7e83be`：merge **`011d30f`**（当前 HEAD）
- 环境：Node v22.23.4、MySQL 8.0.43（`cc_shop` 已 `db:reset -- --yes` 重建种子）；无 Docker、无 nginx 二进制

## 1. 测试结果

| 项目 | 结果 |
| --- | --- |
| 后端 `npm test` | **43/43 通过** |
| 前端 `npm test`（Vitest） | **16/16 通过**（3 个文件：boarding-rules 7、admin-stores 3、staff-booking-detail 6） |
| 前端 `npm run build` | 成功（7.71s，仅既存 chunk 体积告警） |

## 2. S2 定向回归（实测 API）

| 用例 | 结果 |
| --- | --- |
| 门店缺 `address` | 400（提示地址） |
| 门店 `address` 全空格 | 400 |
| 合法地址创建门店 | 200 |
| 公开 `/api/stores` 过滤空地址历史数据 | 落一条 `address=''` 脏数据后列表不返回 |
| 入住时笼位被占用 | 409，文案「该笼位在 YYYY-MM-DD 已被占用，请更换笼位或调整日期」，**无 `conflict_dates`** |
| 换笼到被占用笼位 | 409，同上文案，**无 `conflict_dates`** |
| 停用有 15 晚占用的笼位 | 409，`data.conflict_dates` 长度 **10**，文案「仍有 15 天占用（前 3 天 等 15 天）」 |
| 删除有占用的笼位 | 409，`conflict_dates` 长度 **10**，文案同停用 |
| 有未来预约时停用门店 | **200（允许）**，无拦截 |
| 删除有房型的门店 | 400「仍有 3 个房型，请先停用或删除房型」 |
| 提前离店房态 | 3 晚预约：下单后 `[2,2,2]`，当日离店后仍 `[2,2,2]`（未回补） |

前端口径：`adminStores.js` 仅在 `status === 404` 时回退公开门店列表；`utils/boarding.js` 按 `conflict_dates` 渲染停用/删除笼位提示。

## 3. S3 静态核对

| 项目 | 结果 |
| --- | --- |
| `docker-compose.yml` 解析 | YAML 解析成功；服务 `api`/`mysql`/`web`；仅 `web` 映射 `${WEB_PORT:-8080}:80`，api/mysql 无宿主端口；`depends_on: service_healthy`；网络 `shop-net`、卷 `mysql-data` |
| `deploy/nginx.conf` 解析 | 花括号配对 7/7；`listen 80`、`/healthz`、`/api/` → `proxy_pass http://api:3000`、gzip、SPA `try_files` 均在位 |
| `server/Dockerfile` | 多阶段 `node:20-alpine`；`npm ci --omit=dev`；`USER node`；HEALTHCHECK 用 Node fetch `/api/health`；CMD 先 `scripts/migrate.js` 再 `src/index.js` |
| `server/.dockerignore` | 排除 node_modules/test/.env/shop.db/*.log/coverage/.git |
| `client/Dockerfile` | node:20-alpine 构建 → `nginx:1.27-alpine`；COPY `deploy/nginx.conf`；EXPOSE 80；wget `/healthz` 探活 |
| 根 `.dockerignore` | 排除 `**/node_modules`、`**/dist`、`.env*`、db 文件、`test-report` |
| `bash -n` | `deploy/backup.sh`、`restore.sh`、`smoke.sh` 全部通过 |
| 生产缺 `JWT_SECRET` | `NODE_ENV=production JWT_SECRET=` 启动 **exit 1**，抛出「生产环境必须配置 JWT_SECRET…」 |
| 迁移重试退出 | `MIGRATE_RETRIES=2` 指向不可达端口：2 次失败后「重试次数耗尽，容器退出」，**exit 1** |

## 4. 主链路回归

| 链路 | 结果 |
| --- | --- |
| 购物 + 售后 | 商品 19.9×2 → 订单 `total_cents=3980` → 支付/发货/完成 → 售后 `item_amount_cents=3980` → 审批 19.9 元 → `refund_cents=1990` |
| 寄养入住离店 | 预约 #4（2 晚）→ 支付 → 入住 → 离店 `balance_cents=13720` → 结清 → 完成 |

## 5. 缺陷

| 编号 | 级别 | 问题与复现 | 影响 |
| --- | --- | --- | --- |
| S2S3-D1 | P2 | 提前离店未回补剩余夜晚房态：建 3 晚预约 → 入住 → 当日离店，房态 `[3,3,3]` 变为 `[2,2,2]` 后不再恢复；`check-out` 只 `releaseCageAssignments`，未调用 `releaseBookingInventory` | 笼位已释放但房态仍占用，房源永久少卖（安全方向，不会超卖） |
| S2S3-D2 | P3 | 清单「入住/换笼 409 带 `conflict_dates`」与实现不符：实际仅返回单日文案；`conflict_dates` 只用于停用/删除笼位（E-04） | 口径需产品确认；前端提示已适配两种形态 |
| S2S3-D3 | P3 | 门店级守卫与笼位不一致：有未来预约时门店可停用（200），删除返回 400（房型/预约守卫文案），并非清单所述 409 + 最多 10 日期 | 需确认门店停用是否应拦截未来预约 |

## 6. 未实测（环境限制）

- `docker compose config` / `docker compose up`、镜像构建与容器健康转 healthy。
- `nginx -t` 与 Nginx 下深链刷新 200（本机无 nginx，仅做配置结构核对）。
- 容器内 `scripts/migrate.js` 等待 MySQL 的真实重试与启动顺序（仅本机模拟不可达端口）。
- `deploy/backup.sh` / `restore.sh` 实际执行（需 mysqldump 与运行中的容器库）。

## 7. 修复复验（786103f）

- 合并：后端 `p1/s2s3-backend@786103f` → merge **`b0fd473`**

| 项目 | 结果 |
| --- | --- |
| 后端 `npm test` | **45/45 通过** |
| 前端 `npm test` | **16/16 通过** |
| 前端 `npm run build` | 成功（7.49s） |
| D1 提前 2 天离店 | 占用时同区间下单 400；离店后 today/+1 两晚房态由 0 回到 1；同区间可再次下单（200） |
| D3 门店停用守卫 | 15 晚预约 → 409、`conflict_dates` 10 项、文案含「未来仍有 15 天预约」；取消预约后停用 200 |
| 入住/换笼 409 契约 | 仍无 `data.conflict_dates`，仅单日文案（与契约一致，D2 按口径保留说明） |
| 购物主链路 | 订单 `total_cents=3980` → 售后审批 19.9 元 → `refund_cents=1990` |
| 寄养主链路 | 预约 #6 入住 → 离店 `balance_cents=17920` → 结清 → `completed` |

S2S3-D1、D3 已修复并复验通过；D2 属契约口径说明，不列为缺陷。未实测清单同第 6 节（Docker/nginx 环境限制未变）。
