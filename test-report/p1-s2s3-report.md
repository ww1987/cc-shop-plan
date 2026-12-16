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

## 8. 最终回归（18521c3 / d9b9640）

- 合并：后端 `p1/s2s3-backend@18521c3` → merge **`6e5c187`**；前端 `p1/s2-frontend@d9b9640` → merge **`5da7794`**

| 项目 | 结果 |
| --- | --- |
| 后端 `npm test` | **48/48 通过** |
| 前端 `npm test` | **18/18 通过** |
| 前端 `npm run build` | 成功（7.35s） |
| SEC-01 空密钥 / `dev-secret` / `dev-only-change-me-please-replace` | 生产启动均 **exit 1**，文案「生产环境必须配置 JWT_SECRET…」 |
| SEC-01 合法随机密钥 | `openssl rand -hex 32` 启动正常，`/api/health` 200 |
| `MIGRATE_RETRIES=abc/0/-1/1.5` | 均启动即 **exit 1**「必须是正整数」 |
| `conflict_total` | 笼位停用/删除、门店停用均 `conflict_total=15`，`conflict_dates` 10 项，文案含「等 15 天」；前端 `conflictTotalOf` 优先取该字段、缺失回退数组长度（Vitest 覆盖） |
| 非 root 库账号 | `cc_app` 仅授权 `cc_shop_app`：`db:migrate` 应用 001/002，`db:seed` 成功（24 商品、2 门店） |
| compose/nginx 静态 | 3 服务；仅 web `8080:8080`；`nginxinc/nginx-unprivileged` 监听 8080；api `USER node`；`MYSQL_USER=${DB_USER}` 非 root；`bash -n` 3 脚本通过 |
| 购物主链路 | 订单 3980 分 → 审批 19.9 元 → `refund_cents=1990` |
| 寄养主链路 | 支付 → 入住 → 离店 → 结清 → `completed` |
| **门店停用 vs 新增预约并发** | **FAIL**：3/3 出现「停用 200 + 新预约 200 + 最终门店 inactive」；顺序执行时新预约 400 |

### 新增缺陷

| 编号 | 级别 | 问题 | 复现 |
| --- | --- | --- | --- |
| S2S3-D4 | P2 | 门店停用与新预约未串行：停用事务锁 `stores` 行并检查未来预约，但下单事务读取 `room_type JOIN stores` 未加锁，两者并发可产生「已停用门店下的新预约」 | 新建门店+房型后并发 `PUT /admin/stores/:id {status:'inactive'}` 与 `POST /boarding/bookings`，3 次均复现；先停用再下单则 400「该房型当前不可预约」 |

### 未实测（环境限制，未变）

- `docker compose config/up`、镜像构建、容器健康转 healthy（本机无 Docker）。
- `nginx -t` 与 Nginx 下深链刷新（本机无 nginx）。
- 容器内迁移等待 MySQL 的真实重试时序（仅本机模拟）。
- `backup.sh` / `restore.sh` 实际执行（缺 mysqldump 与容器库）。

## 9. D4 修复复验（11a4320）

- 合并：后端 `p1/s2s3-backend@11a4320` → merge **`7f9ae5b`**

| 项目 | 结果 |
| --- | --- |
| 后端 `npm test` | **50/50 通过** |
| 前端 `npm test` | **18/18 通过** |
| 前端 `npm run build` | 成功（7.10s） |
| 并发「停用+新预约」3 轮 | 均只出现「停用 200 + 预约 400」或「预约 200 + 停用 409」 |
| 库内不变量 | `inactive` 门店 + 未来有效预约的组合 **0 条** |
| 确定性锁等待 | 手工 `SELECT … FOR UPDATE` 持有门店行锁 700ms，预约请求阻塞至提交后返回 **400**（等待 ≥600ms） |
| 购物+售后主链路 | 订单 3980 分 → 退款 1990 分 |
| 寄养主链路 | 支付 → 入住 → 离店 → 结清 → `completed` |

S2S3-D4 已修复并复验通过；新增自动化用例覆盖并发与锁等待（后端 48→50）。未实测清单不变（Docker/nginx 环境限制）。
