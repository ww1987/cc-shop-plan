# QA-16 · S5 005 地址簿（P-08）验收测试报告

- 分支：`s5/005-address`，tip `d3529cf`（含 `034771a` BE-20、`d3529cf` FE-14）
- 环境：Windows / Node v26.15.1 / MySQL 8.0.28（本机，测试独立 schema `cc_shop_qa16`，测后已删除）
- 原则：仅验证，未修改任何业务代码或既有测试

## 一、结论

| 项 | 结果 |
|---|---|
| 后端全量测试（`node --test --test-concurrency=1 test/*.test.js`） | 通过 105/105 |
| 前端测试（`npx vitest run`，`NODE_OPTIONS=--localstorage-file=...`） | 通过 64/64 |
| 接口实测（地址簿 + 下单链路，真实 HTTP 300/400/401/404 断言） | 通过 71/71 |
| 迁移幂等（重复 `db:migrate` + 原始 005 SQL 重复执行） | 通过 |
| `migration-verify`（`test/migration-verify.test.js` 独立运行） | 通过 6/6 |
| 额外并发探测 | 初测发现 DEF-01（P2）；`af1c214` 修复后复验 7/7 通过，已关闭 |

**验收结论：通过——主流程与契约行为全部通过；P2 缺陷 DEF-01 已由 `af1c214` 修复，定向复验通过并关闭（详见第五节）。**

## 二、通过清单

### 1. 自动化测试
- 后端：`node --test --test-concurrency=1 test/*.test.js` → `tests 105 / pass 105 / fail 0 / skipped 0`，耗时约 185s。其中 `addresses.test.js` 12 条、`migration-verify.test.js` 6 条全部通过。
- 前端：`$env:NODE_OPTIONS='--localstorage-file=<临时文件>'; npx vitest run` → `Test Files 10 passed (10) / Tests 64 passed (64)`；其中 `address-book.spec.js` 14 条通过。

### 2. 地址簿接口实测（独立 schema + 真实服务 3100 端口）
- 新增/编辑/设默认/重复设默认幂等；列表默认优先、其余 id DESC、默认唯一。
- 删除默认回退到剩余 id 最大者（`default_id` 与列表均正确）；删除非默认默认不变；删除最后一条 `default_id=null`；全部删除后列表为空。
- 跨用户编辑/设默认/删除他人地址均 404 且数据未被破坏；删除不存在地址 404；未登录 401。
- 手机号边界：5 位 400、21 位 400、含字母 400、含 `@#` 400；6 位/20 位/`+86-138-0013-8000` 均 200；PUT 修改同样校验。
- 字段边界：收货人为空/41 字 400、40 字 200；详细地址为空/121 字 400、120 字 200；邮编 11 字 400。
- 上限：第 1~20 条均 200，第 21 条 400「地址数量已达上限（20 条）」，列表保持 20 条且仅 1 条默认。
- 非数字路径参数 `PUT /addresses/not-a-number` 返回 4xx（非 500）；`GET /addresses/:id` 未定义路由返回 404。

### 3. 下单链路实测
- 带 `addressId`：订单写入 `address_id / receiver_name / receiver_phone / address(省市区+详细) / province` 快照，库存扣减正确。
- 不传地址：回退当前默认地址快照；无地址用户传 400「请填写收货地址」，失败后购物车保留、库存不变。
- 同时传 `address` 与 `addressId`：400「addressId 与 address 不能同时传」，购物车与库存不变。
- 跨用户/不存在 `addressId`：400「收货地址不存在」；非整数 `addressId`：400「addressId 不合法」。
- 手填 `address`（旧前端兼容）：`address` 原样、`province` 取入参、`address_id=null`、`receiver_name/receiver_phone` 为空串；201 字拒绝（200 上限）。
- 金额与运费：
  - 无启用模板：`total_cents = goods_cents`，`freight_cents = 0`（2000 + 0 = 2000；1000 + 0 = 1000）。
  - 启用按件模板（首件 8 元 + 续件 3 元，新疆加价 8 元）：
    - 非偏远 2 件：2000 + 1100 = 3100；
    - 新疆 2 件：2000 + (1100 + 800) = 3900，与 `/api/freight/quote` 一致；
    - 不传地址回退默认（福建）：2000 + 1100 = 3100。
  - 取消待支付订单回补库存 +2，订单金额/运费字段不变。
- 历史订单快照：修改并删除地址簿后，订单 `address/receiver_name/receiver_phone` 快照不变，`address_id` 因 `ON DELETE SET NULL` 变为 NULL。

### 4. 迁移幂等与 migration-verify
- 全新 schema 首次 `npm run db:migrate`：应用 001~005；第二次：`已记录 5 个，待应用 0 个`，无 DDL 变更。
- 数据存在时再次 `npm run db:migrate`：全部表行数前后完全一致（`unchanged=True`）。
- 直接重复执行 `005_s5_address.sql` 两次：均成功且 schema 快照（列/约束/索引/外键删除规则）前后一致。
- 结构核对：`user_addresses` 字段与生成列 `default_flag`、唯一 `uk_user_addresses_default(user_id, default_flag)`、CHECK 约束、`fk_user_addresses_user` 均存在；`orders.address` 为 `varchar(300)`，`receiver_name/receiver_phone/address_id` 存在，`fk_orders_address` 为 `SET NULL`。
- `node --test test/migration-verify.test.js`：6/6 通过（16 表行数对账、金额逐行、只读 verify、非空库拒绝、差异检出、001 历史库升级补跑 002~005）。

### 5. 额外并发探测（通过的项）
- 并发 3 个请求切换不同默认地址（含 PUT `isDefault`）：均 200，最终默认地址唯一。
- 并发「删除默认 + 新增地址」：均 200，最终 2 条且默认唯一。

## 三、失败/缺陷清单

### DEF-01（P2 / 中）并发新增地址可突破「每人最多 20 条」上限
- 现象：用户已有 19 条地址时，并发发起 5 个 `POST /api/addresses`，5 个全部返回 200，最终地址数变为 24 条（超过 20）。
- 原因分析：[addresses.js](file:///E:/workspaces/claudecode/AICoding/cc-shop-plan/server/src/routes/addresses.js#L88-L99) 在事务内 `SELECT COUNT(*)` 后直接 `INSERT`，未对用户维度加锁（无 `FOR UPDATE` / 用户行锁），并发事务都读到 19 并各自通过上限校验；数据库也无对应 CHECK 约束兜底。
- 影响范围：仅并发窗口下可突破上限（正常串行点击第 21 条会被拒）；会导致单用户地址数超过产品约束，无默认唯一性问题（实测默认仍唯一）。
- 复现步骤：
  1. 启动 API 指向测试库，注册用户并串行创建 19 条地址；
  2. 并发发送 5 个 `POST /api/addresses`（同一 token）；
  3. 调用 `GET /api/addresses` 统计条数。
- 证据（实测输出）：
  ```
  PROBE1 statuses: [ 200, 200, 200, 200, 200 ]
  PROBE1 final count: 24 (expected <= 20)
  PROBE1 default count: 1
  ```
- 建议修复方向：事务内以 `SELECT id FROM users WHERE id = ? FOR UPDATE`（或对用户地址行加锁）串行化同一用户的新增计数校验，必要时补充并发用例回归。

## 四、备注
- 首轮接口脚本因未在互斥/跨用户下单用例前加购导致 4 条假失败（购物车为空），修正测试脚本并重建独立 schema 后 71/71 全部通过，非产品缺陷。
- 测试使用的 `cc_shop_qa16` schema 与 3100 端口服务已清理/停止；未改动任何业务代码或既有测试文件。

## 五、DEF-01 修复复验（commit `af1c214`）

- 修复内容：`addresses.js` 在 POST/PUT/设默认/DELETE 四个写事务入口执行 `SELECT id FROM users WHERE id = ? FOR UPDATE`，同一用户地址写操作串行化；新增 2 条并发回归用例。
- 自动化测试：`node --test --test-concurrency=1 test/addresses.test.js test/migration-verify.test.js` → **20/20 通过**（addresses 14 条含 2 条新增并发用例；migration-verify 6 条）。
- 真实服务定向复验（独立 schema `cc_shop_qa16`，7/7 通过）：
  - 19 条时并发 5 个 `POST /api/addresses`：连续两轮均恰 1 个 200、4 个 400「地址数量已达上限（20 条）」，最终 20 条、默认唯一（原 DEF-01 场景不再复现）。
  - 4 条并发设默认：全部 200，最终仅 1 条默认；并发混合设默认 + PUT `isDefault` 同样仅 1 条默认。
  - 19 条时并发「删除默认 + 新增」：均 200，最终 19 条、默认唯一；20 条时并发「删除默认 + 新增」：删除 200，新增或 200（最终 20 条）或 400（最终 19 条），绝不超 20 且默认唯一。
  - CRUD 抽查 + 同用户并发 PUT/设默认/删除：无 500/死锁，最终 1 条且默认唯一。
- 接口回归：71/71 通过（地址簿 CRUD/越权/边界/删除回退 + 下单三路地址解析/金额运费/快照不变）。
- 未发现新问题；**DEF-01 关闭**。
