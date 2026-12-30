# CC Shop

一个宠物垂类（用品 + 宠物档案）的演示电商网站。

## 技术栈

- 前端：Vue 3 + Vite + Vue Router + Pinia + Element Plus + Axios
- 后端：Node.js + Express
- 数据库：MySQL 8.0.30+（mysql2 连接池，原生 SQL）
- 认证：JWT + bcryptjs

运行环境：Node.js >= 18（`server/package.json` 已声明 `engines`），MySQL 8.0.30+。
金额口径：**库内与接口出参均为整数分（`*_cents`）**，请求体金额仍以「元」提交（最多两位小数）。

## 功能

- 用户注册 / 登录 / 退出（JWT 鉴权，路由守卫）；角色：`user` / `staff` / `admin`
- 宠物档案增删改查（昵称、物种、品种、生日、体重、绝育、疫苗到期日、注意事项），严格按用户隔离
- 宠物用品：犬/猫 × 主粮/零食/玩具/清洁/牵引/保健共 12 个类目，商品含适用物种、阶段、品牌、保质期
- 商品列表、关键词搜索、分类筛选、分页、商品详情；上下架与软删除（下架商品不出现在公开列表、不可加购下单）
- 购物车增删改查（库存校验）
- 收货地址簿（S5 P-08 最小版）：地址增删改查、每人 ≤ 20 条、默认地址唯一；删除默认地址后同一事务内把剩余地址中 id 最大的一条自动设为默认
- 下单（地址、库存扣减、清空购物车）、模拟支付、取消订单（库存回补）；下单可传 `addressId`（地址簿快照）或手填 `address`，二选一（同时传 400），均未填有效地址时回退默认地址（无默认地址 400）
- 管理后台：商品 / 分类 / 门店增删改查、订单状态流转；门店店员可只读查看本门店存在预约的宠物档案
- 订单状态：待支付 → 已支付 → 已发货 → 已完成；待支付可取消 → 已取消（终态）
- 用户取消与管理端取消订单都会在事务内回补库存；下单使用事务内条件扣减，库存严格不为负
- 寄养服务：2 家门店、6 个房型、未来 60 天房态日历（房型 × 日期 → 可售数、单晚价格）
- 寄养可订校验（日期 / 房态余量 / 宠物归属 / 疫苗有效期 / 物种匹配）；按「晚」计价，离店日不计费
- 创建预约即在事务内逐晚占用房态（条件扣减 + 唯一约束，严格不超卖），保存逐晚价格快照与定金
- 定金模拟支付（支付窗口 30 分钟）、取消按 48 小时三档退款并释放房态；预约列表与详情按用户隔离
- 管理后台：房态日历查询与批量维护（可售总数、单晚价格）、预约列表、支付超时取消
- 寄养履约：门店确认 / 拒单 / 入住 / 换笼 / 离店 / 尾款结清 / 完成 / 未到店，状态机带守卫，终态不可再流转
- 笼位（Q-B-01 / AC-B-19）：房型下维护具体笼位，入住时必须显式指定笼位（由门店选笼接口获取空闲笼位），占用以 `(cage_id, stay_date)` 逐晚唯一约束兜底；离店 / 拒单 / 取消自动释放，支持换笼；超期离店会延长占用并校验后续日期笼位冲突
- 离店结算：尾款 = 房费总额 − 已付定金 + 超期加收（超期晚数 × 下单快照日价），未结清不可完成；实际离店日期不得晚于今天，超期新增的每一晚同步扣减房型可售数（仅今天及未来判断售满并 409，历史日期只做钳制，不阻断离店）；提前离店在离店事务内回补 `[实际离店日, 原离店日)` 未住夜晚的房态
- 商品库存为「绝对值设置」：`PUT /api/admin/products/:id` 仅在显式提交 `stock` 时覆盖，未提交不改动（避免编辑其他字段回写旧库存）
- 售后凭证 `evidenceUrl` 仅接受 `http/https` 绝对链接（相对路径与 `javascript:`/`data:` 返回 400）
- 门店图片 `image_url` 同样仅接受 `http/https` 绝对链接
- 门店数据范围：staff 只能查看与操作本门店预约；读取宠物档案需该宠物在本门店存在履约预约（跨店统一 404）；房型、笼位与价格日历仅管理员可维护；房态总数不得超过可用笼位数
- 用品售后：按「订单 + 商品行」申请仅退款/退货退款，校验订单状态与完成后 7 天时限（自然日，含第 7 天），同一行未关闭不可重复申请
- 售后闭环：用户撤销、管理员同意（退款金额 ≤ 行实付）/ 拒绝 / 模拟退款；订单详情每个商品行携带售后摘要；用户与后台售后列表均分页

## 文档索引

| 文档 | 路径 | 说明 |
| ---- | ---- | ---- |
| 原始需求 | [pet-store-requirements.html](docs/requirements/pet-store-requirements.html) | P0 业务范围、角色、验收口径 |
| 下一阶段需求 | [next-stage-requirements.html](docs/requirements/next-stage-requirements.html) | S1~S6 需求、业务规则与 AC |
| 下一阶段任务拆分 | [next-stage-task-breakdown.html](docs/requirements/next-stage-task-breakdown.html) | BE/FE/QA/OPS 任务与依赖、冻结默认值 |
| API 契约 v2 | [api-contract-v2.html](docs/contracts/api-contract-v2.html) | 金额整数分与 MySQL 迁移基线 |
| API 契约 v3 · S4 | [api-contract-v3-s4.html](docs/contracts/api-contract-v3-s4.html) | 运营闭环接口（通知/日报/疫苗/附加服务/运费/低库存/售后/店员账号） |

## 启动

前置：本机有 Docker（推荐）或已运行的 MySQL 8.0.30+。

### 一键部署（Docker Compose）

```bash
cp .env.example .env          # 设置 MYSQL_ROOT_PASSWORD / DB_PASSWORD，并生成 JWT_SECRET（留空会被 compose 拒绝）
docker compose up -d --build  # Nginx(前端 dist + /api 反代) + API + MySQL
docker compose ps             # 三个容器均应为 healthy
bash deploy/smoke.sh          # 5 项冒烟：healthz / API / 深链 / 静态资源 / gzip
```

访问 `http://localhost:8080`（端口由 `WEB_PORT` 控制）。MySQL 与 API 不映射宿主端口，API 使用仅授权本库的 `DB_USER` 应用账号，迁移与种子在 API 启动时自动完成。完整说明（变量清单、升级、备份恢复、回滚、故障排查、AC-DEP 对照）见 [docs/deployment.md](docs/deployment.md)。

### 本地开发（不用容器跑前后端）

```bash
# 1. 启动 MySQL（首次会创建命名卷）
cd server
npm install
cp .env.example .env   # 按需修改 DB_PASSWORD / DB_NAME
npm run db:up          # docker compose up -d mysql；也可用本机 MySQL

# 2. 建表 + 种子数据（幂等，可重复执行）
npm run db:migrate
npm run db:seed

# 3. 启动 API（http://localhost:3000）
npm run dev
```

```bash
# 另一个终端：前端（http://localhost:5173）
cd client
npm install
npm run dev
```

`npm run dev` 启动时会先执行版本化迁移、再执行种子数据，然后监听端口；迁移失败直接退出，避免空表对外服务。

常用脚本：

| 命令 | 说明 |
| ---- | ---- |
| `npm run db:up` / `db:down` | 启动 / 停止本地 MySQL 容器 |
| `npm run db:migrate` | 执行 `migrations/*.sql`（按版本、幂等） |
| `npm run db:seed` | 迁移后写入幂等种子数据 |
| `npm run db:reset -- --yes` | 删库重建 + 迁移 + 种子（破坏性操作，必须显式确认） |
| `npm run db:migrate:sqlite` | 旧 SQLite 数据迁移 / `--verify` 只读对账（见下节） |
| `npm test` | API、迁移对账与部署守卫用例（10 个文件、50 个用例），每个测试文件独立 schema |

#### 测试前置（M-07）

`npm test` 需要可用的 MySQL 8.0.30+，且账号具备 `CREATE/DROP DATABASE` 权限（每个测试文件会建独立 schema 并在结束时删除）：

```bash
cd server
cp .env.example .env
npm run db:up          # 或使用本机 MySQL，并在 .env 中配置连接
npm test
```

常见错误：`ECONNREFUSED` 表示 MySQL 未启动；`Access denied` 表示 `DB_USER/DB_PASSWORD` 无建库权限；`Unknown database` 只会在手工执行迁移脚本时出现，测试会自行建库。

注意：`npm test` 使用独立 schema，**不会升级开发库 `cc_shop`**。拉取包含新迁移文件的代码后（例如 `002_money_unsigned_checks`），必须先对已有库执行 `npm run db:migrate`，否则库结构仍是旧的（如 `order_items.unit_price_cents` 保持有符号）。

### 环境变量

| 变量 | 默认值 | 说明 |
| ---- | ------ | ---- |
| `PORT` | `3000` | 后端监听端口 |
| `JWT_SECRET` | `dev-secret` | JWT 密钥。`NODE_ENV=production` 时缺失、为空、`dev-secret` 或示例占位值都拒绝启动（`openssl rand -hex 32` 生成） |
| `CORS_ORIGIN` | `http://localhost:5173` | 允许的跨域来源，多个用英文逗号分隔 |
| `DB_HOST` | `127.0.0.1` | MySQL 主机 |
| `DB_PORT` | `3306` | MySQL 端口 |
| `DB_USER` | `cc_shop` | API 连接 MySQL 的应用账号，仅授权 `DB_NAME` 本库；`backup.sh`/`restore.sh` 使用的 root 仅用于备份恢复（MySQL 官方镜像不允许 `MYSQL_USER=root`） |
| `DB_PASSWORD` | 空 | MySQL 密码 |
| `DB_ALLOW_PUBLIC_KEY_RETRIEVAL` | `true` | MySQL 8 `caching_sha2_password` 在无 TLS 内网需获取 RSA 公钥；连外部库建议启用 TLS 或设为 `false` |
| `DB_NAME` | `cc_shop` | 数据库名；测试会按进程派生独立 schema |
| `DB_POOL_SIZE` | `10` | 连接池上限；MySQL `max_connections` 建议 ≥ 进程数 × 10 + 5 |
| `DB_TIMEZONE` | `+00:00` | 驱动与会话共用的时区来源；时间戳仍由 `UTC_TIMESTAMP()` 生成并按 UTC 存储，通常无需修改 |
| `LOW_STOCK_THRESHOLD` | `10` | 低库存预警全局阈值；单品可用 `products.low_stock_threshold` 覆盖（`stock ≤ 阈值` 即预警） |

样例见 `server/.env.example`；`.env` 不入库。SQLite 的 `DB_PATH` 已移除。容器部署另用仓库根目录 `.env.example`（`WEB_PORT`、`MYSQL_*`、`DB_*`、`JWT_SECRET`），见 [docs/deployment.md](docs/deployment.md)。

### 旧数据迁移（SQLite → MySQL）

维护窗口内执行，步骤：

1. 停止后端写入，备份 `shop.db`、`shop.db-wal`、`shop.db-shm` 并记录校验和；
2. 准备空库：`npm run db:reset -- --yes`（或确认目标库为空）；
3. 预检：`npm run db:migrate:sqlite -- --sqlite ./shop.db --dry-run`
   - 输出 16 张表行数与告警清单（金额超过两位小数、非法日期/时间等），不连接目标库；
4. 正式迁移：`npm run db:migrate:sqlite -- --sqlite ./shop.db`
   - 保留原 ID、金额转分、日期/时间归一化、每批 500 行；
   - 非空目标库会直接报错，确认覆盖时才加 `--force`（会先清空 16 张表）；
   - 结束后自动执行对账（16 表行数、关键金额逐行、孤儿外键、负值），FAIL 即非零退出；
5. 只读复核（可随时执行，不写库、不要求空库）：
   `npm run db:migrate:sqlite -- --sqlite ./shop.db --verify`
   - `--verify` 不能与 `--force` / `--dry-run` 组合；
6. 启动后端，跑 `npm test` 与演示脚本。

迁移脚本要求 Node 22.5+（内置 `node:sqlite`）；低版本可临时安装 `better-sqlite3` 读取源库。

#### 迁移半失败恢复（M-01）

MySQL 的 DDL 会自动提交，而 `migrations/*.sql` 不含 `IF NOT EXISTS`；如果迁移在「建到一半」时失败：

1. 该版本不会写入 `schema_migrations`，但已执行的 `CREATE TABLE` / `ALTER TABLE` 不会回滚；
2. 直接重跑会在「表已存在」处再次失败，**不能原地重试**；
3. 空库/可重建环境：执行 `npm run db:reset -- --yes` 重新建库后再迁移；
4. 已有业务数据（如 002 迁移失败）：先备份，再由 DBA 手工清理本次半建的表/约束，或按备份在新库重放，确认 `schema_migrations` 与结构一致后再启动；
5. 恢复后务必执行 `npm run db:migrate:sqlite -- --sqlite ./shop.db --verify` 复核数据。

### 回滚（默认 24 小时窗口）

不保留 SQLite 双驱动，回滚依赖「版本回退 + 数据备份」：

- **R1 代码回滚**（尚未产生新业务数据）：回退到上一个稳定提交/镜像并重建（`git checkout <commit> && docker compose up -d --build`），必要时用上线前备份恢复数据库；目标 30 分钟内恢复。
- **R2 数据回滚**（已产生少量数据且必须退回 SQLite）：按备份差异人工导出（MySQL → SQLite，尽力而为），需业务签字确认丢失范围。
- **R3 前滚修复**（超过 24 小时或数据量大）：不再回 SQLite，按缺陷修复 + 数据订正脚本前滚，订正留审计记录。

容器环境的具体命令（备份、恢复、镜像回退、常见故障）见 [docs/deployment.md](docs/deployment.md)。


## 演示账号

| 角色   | 用户名 | 密码     |
| ------ | ------ | -------- |
| 管理员 | admin  | admin123 |
| 普通用户 | demo | demo123  |
| 门店店员 | staff | staff123 |

## 目录

```
server/            Express API
  migrations/      版本化 DDL（schema_migrations 记录版本）
  scripts/         SQLite → MySQL 一次性迁移脚本
  src/db.js        mysql2 连接池与 all/get/run/withTransaction
  src/db-config.js 连接配置与环境变量
  src/migrate.js   迁移执行器
  src/seed.js      种子数据（宠物类目、用品、演示账号）
  src/routes/      auth / products / categories / cart / orders / pets / staff / admin
  src/services/    订单状态流转、库存回补、寄养与售后
client/            Vue 3 前端
  src/views/       页面（含 admin/ 管理后台）
  src/stores/      Pinia（auth / cart）
deploy/            nginx.conf、smoke.sh、backup.sh、restore.sh
docs/              deployment.md（部署与运维说明）
docker-compose.yml 三服务编排（web / api / mysql）
```

## API 概览

响应约定：成功为 `{ code: 0, data }`，失败为 `{ code: <HTTP 状态码>, message }`；列表分页统一为 `data: { list, total, page, pageSize }`。
金额约定：**响应中的所有金额字段均为整数分并以 `_cents` 结尾**（如 `price_cents`、`total_cents`、`unit_price_cents`、`refund_cents`）；请求体金额仍为元（最多两位小数）。

| 方法 | 路径 | 说明 | 权限 |
| ---- | ---- | ---- | ---- |
| GET | /api/health | 健康检查（DB ping，不鉴权） | 公开 |
| POST | /api/auth/register | 注册 | 公开 |
| POST | /api/auth/login | 登录 | 公开 |
| GET | /api/auth/me | 当前用户 | 登录 |
| GET | /api/products?search=&category=&page=&pageSize= | 商品列表（仅上架） | 公开 |
| GET | /api/products/:id | 商品详情（下架返回 404） | 公开 |
| GET | /api/categories | 分类列表（product_count 仅计上架） | 公开 |
| GET/POST | /api/cart | 购物车查询 / 添加（下架商品拒绝） | 登录 |
| PUT/DELETE | /api/cart/:id | 修改数量 / 删除 | 登录 |
| GET/POST | /api/addresses | 我的地址列表（默认优先，其余按 id 倒序）/ 新增（每人 ≤ 20 条；单条查询不提供路由，`GET /api/addresses/:id` 返回 404） | 登录 |
| PUT/DELETE | /api/addresses/:id | 修改（`isDefault=true` 切换默认）/ 删除（跨用户或不存在 404「地址不存在」） | 登录 |
| POST | /api/addresses/:id/default | 设为默认地址（幂等，已是默认仍 200） | 登录 |
| GET/POST | /api/pets | 我的宠物列表 / 新增 | 登录 |
| GET/PUT/DELETE | /api/pets/:id | 宠物详情 / 修改 / 删除 | 登录 |
| GET | /api/staff/pets/:id | 门店侧宠物档案（含健康备注） | staff / admin |
| GET | /api/stores | 可售门店列表（房型数、最低日价） | 公开 |
| GET | /api/stores/:id、/api/stores/:id/room-types | 门店详情（含房型）/ 门店房型列表 | 公开 |
| GET | /api/room-types/:id | 房型详情（含门店摘要） | 公开 |
| GET | /api/room-types/:id/calendar?from=&to= | 房态日历（房型 × 日期可售数与价格，最多 60 天） | 公开 |
| GET | /api/boarding/availability?roomTypeId=&petId=&checkIn=&checkOut= | 寄养可订校验（日期/房态/疫苗/物种） | 登录 |
| GET/POST | /api/boarding/bookings | 我的预约列表（分页）/ 创建预约（占用房态、价格快照） | 登录 |
| GET | /api/boarding/bookings/:id | 预约详情（含逐晚明细与取消政策） | 登录 |
| GET | /api/boarding/bookings/:id/cancel-quote | 取消前退款预览（48 小时三档） | 登录 |
| POST | /api/boarding/bookings/:id/pay、/cancel | 支付定金 / 取消（分档退款并释放房态，仅待支付与已确认可取消） | 登录 |
| GET | /api/staff/boarding/bookings?page=&pageSize=&status=&from=&to= | 门店预约列表（staff 限本门店） | staff / admin |
| GET | /api/staff/boarding/bookings/:id | 门店预约详情（含笼位历史、入住与结算信息） | staff / admin |
| POST | /api/staff/boarding/bookings/:id/confirm、/reject | 门店确认（记录时间）/ 拒单（必填原因，退定金并释放房态） | staff / admin |
| POST | /api/staff/boarding/bookings/:id/check-in、/change-cage | 入住登记（疫苗校验 + 分配/换笼位） | staff / admin |
| POST | /api/staff/boarding/bookings/:id/check-out、/settle-balance、/complete、/no-show | 离店结算（尾款 + 超期加收）/ 尾款结清 / 完成 / 未到店 | staff / admin |
| GET | /api/admin/boarding/room-types?storeId= | 房型列表（含笼位数与未结束预约数） | 管理员 |
| POST/PUT | /api/admin/boarding/room-types、/api/admin/boarding/room-types/:id | 新增房型（自动生成笼位并开放房态）/ 修改房型 | 管理员 |
| GET/POST | /api/admin/boarding/cages?roomTypeId=、/api/admin/boarding/cages | 笼位列表（含当前占用）/ 新增笼位（同步房态） | 管理员 |
| PUT/DELETE | /api/admin/boarding/cages/:id | 修改笼位状态（同步房态）/ 删除无历史占用笼位 | 管理员 |
| GET | /api/admin/after-sales?page=&pageSize=&status= | 全部售后单（分页，含用户与订单号） | 管理员 |
| POST | /api/admin/after-sales/:id/approve | 审批通过（退款金额 ≤ 行实付） | 管理员 |
| POST | /api/admin/after-sales/:id/reject | 拒绝（必填原因） | 管理员 |
| POST | /api/admin/after-sales/:id/refund | 执行模拟退款 | 管理员 |
| POST | /api/orders | 下单（`addressId` 与手填 `address` 二选一，同时传 400；`addressId` 无效返回 400「收货地址不存在」；均未填有效地址时回退默认地址，无默认地址 400「请填写收货地址」；订单落地址文本快照，地址簿后续修改不影响历史订单） | 登录 |
| GET | /api/orders?page=&pageSize=&status= | 订单列表（分页） | 登录 |
| GET | /api/orders/:id | 订单详情（每个商品行含售后摘要） | 登录 |
| POST | /api/after-sales | 申请售后（订单行、类型、原因、凭证） | 登录 |
| GET | /api/after-sales?page=&pageSize=&status= | 我的售后列表（分页） | 登录 |
| GET | /api/after-sales/:id | 售后详情（本人隔离） | 登录 |
| POST | /api/after-sales/:id/cancel | 撤销售后申请（仅待处理） | 登录 |
| POST | /api/orders/:id/pay、/cancel | 模拟支付 / 取消（回补库存） | 登录 |
| GET | /api/admin/products?page=&pageSize=&status= | 全部商品（含下架/已删除） | 管理员 |
| POST | /api/admin/products | 新增商品（垂类属性可选） | 管理员 |
| PUT/DELETE | /api/admin/products/:id | 修改 / 软删除商品 | 管理员 |
| POST | /api/admin/categories | 新增分类 | 管理员 |
| PUT/DELETE | /api/admin/categories/:id | 修改 / 删除分类（有商品时 409） | 管理员 |
| GET | /api/admin/orders?page=&pageSize=&status= | 全部订单（分页） | 管理员 |
| PUT | /api/admin/orders/:id/status | 订单状态流转（取消回补库存） | 管理员 |
| GET/POST | /api/admin/stores | 门店列表（含已停用，附房型/店员数）/ 新增门店 | 管理员 |
| PUT/DELETE | /api/admin/stores/:id | 修改 / 删除门店（删除时有关联房型、预约或店员归属 400；停用存在未来预约 409 + conflict_dates） | 管理员 |
| GET | /api/notifications?page=&pageSize=&unread=、/unread-count | 站内通知列表 / 未读数（按用户隔离） | 登录 |
| GET | /api/notifications/:id | 通知详情（跨用户 404） | 登录 |
| POST | /api/notifications/:id/read、/read-all | 单条已读 / 全部已读（幂等） | 登录 |
| GET | /api/boarding/services?species= | 启用的附加服务目录（按物种过滤） | 登录 |
| GET | /api/boarding/bookings/:id/daily-reports | 本人预约的每日日报（日期倒序） | 登录 |
| GET/POST | /api/staff/boarding/bookings/:id/daily-reports | 门店查看 / 填写日报（照片 URL，补写最近 3 天） | staff / admin |
| PUT | /api/staff/boarding/bookings/:id/daily-reports/:reportId | 修改 3 天内日报 | staff / admin |
| GET/POST | /api/admin/boarding/services | 附加服务目录（含停用）/ 新增 | 管理员 |
| PUT/DELETE | /api/admin/boarding/services/:id | 修改 / 软下架附加服务 | 管理员 |
| GET/POST | /api/admin/freight-templates | 运费模板（按件/按重量/满额包邮 + 偏远加价）/ 新增 | 管理员 |
| PUT/DELETE | /api/admin/freight-templates/:id | 修改 / 软停用运费模板 | 管理员 |
| GET | /api/admin/stock-alerts、/stock-alerts/summary | 低库存预警列表（含每日汇总通知）/ 角标数量 | 管理员 |
| GET/POST | /api/admin/staff | 店员列表 / 新增店员（绑定门店） | 管理员 |
| PUT/DELETE | /api/admin/staff/:id | 修改店员（门店、状态、密码）/ 软停用 | 管理员 |
| POST | /api/admin/staff/:id/reset-password | 重置店员密码 | 管理员 |
| POST | /api/after-sales/:id/return-tracking | 退货退款单填写退货物流 | 登录 |
| POST | /api/admin/after-sales/:id/confirm-receipt、/close | 确认收货自动退款并关闭 / 关闭已退款售后 | 管理员 |
| GET | /api/freight/quote?province=&goodsCents=&count=&weightGram= | 运费实时报价（只读；按启用模板返回运费/是否包邮/偏远标记，未配置模板时免运费） | 公开 |
| POST | /api/orders | 下单（按启用模板计算运费并落 freight_cents，total_cents = 商品金额 + 运费） | 登录 |

接口契约详见共享目录 `pet-store/api-contract-v3-s4.html`（v3：S4 运营闭环，增量兼容 v2）；v2 契约（金额整数分与 MySQL 迁移）见 `pet-store/api-contract-v2.html`。
