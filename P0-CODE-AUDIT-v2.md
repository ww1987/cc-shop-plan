# cc-shop-plan P0 代码审计报告（第二轮复审）

- 复审日期：2026-12-16
- 复审对象：宠物商城 P0（切片 1–4）审计修复后的集成状态
- 复审基线：
  - 上一版报告：`P0-CODE-AUDIT.md`（3 阻断 / 9 重要 / 13 一般）
  - 集成树：`test/p0-integration` @ `400f885`（第四轮验收报告提交）
  - 后端：`trae/agent-6dfb844e79515dbd` @ `e0cc6f3`（含 `30adbdb` 审计修复）
  - 前端：`trae/agent-e9793af406e5bdda` @ `17ac046`
  - 差异说明：本仓库为浅克隆，无法直接 merge 两条远端分支；经 `git diff 400f885 17ac046 -- client` 核对，`400f885` 的前端源码与 `17ac046` 仅差 `Orders.vue`、`OrderManage.vue` 两个文件的分页增强（集成侧更新），其余完全一致。本轮按 `400f885`（后端 `e0cc6f3` + 前端 `17ac046` + 上述分页改动）审计。
- 审计依据：
  - `/trae/shared/agv2_1172947814693cd0b71554007e7527c73a19c2d5/pet-store/pet-store-requirements.html`
  - `api-contract-slice1.html` ~ `api-contract-slice4.html`
  - `README.md`（`400f885` 已重写为 UTF-8）、`test-report/p0-acceptance-report-v4.md`
- 审计方式：修复 diff 逐项对照 + 静态代码审阅 + 契约条款核对 + 数据约束/事务边界推演。
- 边界说明：本轮未重复执行运行时与 UI 回归（由测试工程师负责）。`p0-acceptance-report-v4.md` 的 53/53 + 85/85 + 9/9 结论未独立复跑，其脚本位于 `/tmp`、未入库，因此本报告对“全绿”仅作参考，不作为关闭依据。

## 1. 结论摘要

上一版 3 个阻断项全部关闭，且修复方式与契约要求一致；9 个重要项中 8 项关闭，仅 I-08（自动化测试/CI）仍未闭环；13 个一般项中 10 项关闭、2 项部分关闭、1 项未修复。

本轮未发现新的阻断问题，但 B-01 的修复带出一处业务不变量缺口（超期延长后房型可售数未同步），与 I-08 一并列为重要；另有若干一般级的健壮性、契约文案与文档同步问题。

| 级别 | 数量 | 说明 |
| --- | --- | --- |
| 阻断 | 0 | 无 |
| 重要 | 2 | N-01 超期延长未同步房型可售数（BR-11）；I-08 仍无自动化测试与 CI |
| 一般 | 10 | 边界守卫、种子幂等残留、死分支、契约/文档同步等 |

关闭统计：

| 上一版分级 | 数量 | 已关闭 | 部分关闭 | 未修复 |
| --- | --- | --- | --- | --- |
| 阻断（B-01~B-03） | 3 | 3 | 0 | 0 |
| 重要（I-01~I-09） | 9 | 8 | 0 | 1（I-08） |
| 一般（G-01~G-13） | 13 | 10 | 2（G-08、G-13） | 1（G-12） |

## 2. 上一版问题关闭核对

### 2.1 阻断项（3/3 关闭）

| 编号 | 结论 | 证据与说明 |
| --- | --- | --- |
| B-01 超期离店未延长占用、不校验后续冲突 | 关闭 | 离店事务内先 `extendCageAssignment` 再结算，新增日期逐晚写入占用，冲突由唯一约束抛 409 且整事务回滚：[staffBoarding.js:329-342](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/staffBoarding.js#L329-L342)、[boarding.js:275-298](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/boarding.js#L275-L298)。AC-B-23 的“占用延长”体现为 `boarding_cage_assignments.check_out_date` 被更新为实际离店日（释放后仍可追溯），AC-B-24 返回 409 且状态不变。残留见 N-01。 |
| B-02 后台价格日历缺 `cage_count` | 关闭 | 后端 `room_type` 同时返回 `cage_count`、`max_total_count`：[admin.js:556-561](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L556-L561)；前端兼容回退到房型接口，并在笼位数未知/为 0 时阻止提交：[InventoryCalendar.vue:29-90](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/admin/InventoryCalendar.vue#L29-L90)。后端仍强制 `totalCount <= activeCageCount`：[admin.js:590-596](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L590-L596)。 |
| B-03 staff 宠物档案跨店越权 | 关闭 | 非 admin 必须存在“本门店 + 履约状态”的预约，否则统一 404：[staff.js:10-59](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/staff.js#L10-L59)；返回字段最小化，去掉 `user_id`/创建时间，仅保留 `owner.username`。 |

### 2.2 重要项（8/9 关闭）

| 编号 | 结论 | 证据与说明 |
| --- | --- | --- |
| I-01 笼位占用缺数据库唯一兜底 | 关闭 | 新增 `boarding_cage_occupancy` 逐晚表与 `UNIQUE(cage_id, stay_date)`：[db.js:212-221](file:///workspace/cc-shop-plan-cubog4ex/server/src/db.js#L212-L221)；入住/换笼/延期统一在事务内写逐晚行，冲突映射 409：[boarding.js:238-298](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/boarding.js#L238-L298)。`boarding_cage_assignments` 仍无区间约束，但所有写入路径均走 `insertCageAssignment`，逐晚唯一索引足以兜底 BR-11/AC-B-18。 |
| I-02 支付超时文案不符契约 | 关闭 | `cancel_reason === '支付超时自动取消'` 时返回“支付已超时，预约已取消”，主动取消仍返回原文案：[routes/boarding.js:342-356](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/boarding.js#L342-L356)；`expirePendingBookings` 写入的原因值一致：[boarding.js:394-417](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/boarding.js#L394-L417)。前端支付失败后按本地截止时间兜底提示：[BookingDetail.vue:84-105](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/boarding/BookingDetail.vue#L84-L105)。 |
| I-03 商品编辑全量回写库存 | 关闭 | 后端库存改为“仅在显式提交时更新 + `WHERE stock = ?` 条件更新 + 409”：[admin.js:161-225](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L161-L225)；前端编辑仅提交变化字段：[ProductManage.vue:116-147](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/admin/ProductManage.vue#L116-L147)、[api/admin.js:46-57](file:///workspace/cc-shop-plan-cubog4ex/client/src/api/admin.js#L46-L57)。残留见 N-04。 |
| I-04 种子按房型名强行开放 60 天 | 关闭（房态部分） | 仅对“种子创建的门店+房型”且“该房型完全无房态记录”时开放，总数取真实启用笼位数：[seed.js:167-206](file:///workspace/cc-shop-plan-cubog4ex/server/src/seed.js#L167-L206)。后台新建房型（`openDays=0`）重启后不再被重新打开。残留见 N-03。 |
| I-05 `completed_at` 为空视为无限期 | 关闭 | 每次启动兜底回填 `completed_at`：[db.js:286-293](file:///workspace/cc-shop-plan-cubog4ex/server/src/db.js#L286-L293)；申请售后时缺失完成时间保守拒绝：[afterSales.js:78-87](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/afterSales.js#L78-L87)、[afterSale.js:37-42](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/afterSale.js#L37-L42)。 |
| I-06 凭证 URL 可注入伪协议 | 关闭 | 后端仅接受 `http/https` 绝对链接：[afterSales.js:32-46](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/afterSales.js#L32-L46)；前端统一协议白名单并在历史脏数据上降级为不可点击文本：[url.js:1-17](file:///workspace/cc-shop-plan-cubog4ex/client/src/utils/url.js#L1-L17)、[AfterSaleDetail.vue:165-179](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/AfterSaleDetail.vue#L165-L179)、[AfterSaleManage.vue:362-375](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/admin/AfterSaleManage.vue#L362-L375)。 |
| I-07 门店管理 A-02 缺失 | 关闭 | 新增 `GET/POST/PUT/DELETE /api/admin/stores`：[admin.js:300-420](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L300-L420)；后台新增门店管理页与路由：[StoreManage.vue](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/admin/StoreManage.vue)、[router/index.js:87-96](file:///workspace/cc-shop-plan-cubog4ex/client/src/router/index.js#L87-L96)。停用门店后公开门店/房型/下单均按 `store_status` 拦截。门店删除对房型/预约/店员归属做了引用保护。 |
| I-08 无自动化测试与 CI | **未闭环** | 仓库仍无 `test` 目录、`*.test.js`、`test` 脚本与 CI：[server/package.json:5-9](file:///workspace/cc-shop-plan-cubog4ex/server/package.json#L5-L9)、[client/package.json:6-10](file:///workspace/cc-shop-plan-cubog4ex/client/package.json#L6-L10)。评估与建议见第 4 节。 |
| I-09 入住/未到店缺日期守卫 | 关闭 | 入住校验 `shanghaiToday() >= check_in_date`（同日提前允许）：[staffBoarding.js:242-245](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/staffBoarding.js#L242-L245)；`no_show` 同样校验：[staffBoarding.js:406-412](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/staffBoarding.js#L406-L412)。前端离店/到店日期选择器与后端口径一致。 |

### 2.3 一般项（10 关闭 / 2 部分 / 1 未修）

| 编号 | 结论 | 证据与说明 |
| --- | --- | --- |
| G-01 待支付取消被要求勾选“当日不退款” | 关闭 | `needAck` 改为 `tier === 'none'`，待支付为 `tier='unpaid'`：[BookingDetail.vue:120](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/boarding/BookingDetail.vue#L120)、[boarding.js:132-145](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/boarding.js#L132-L145)；退款比例/扣除在待支付时显示“—”。 |
| G-02 我的预约筛选不全 | 关闭 | 补齐 8 种状态，与后端 `BOOKING_STATUSES` 完全一致：[utils/boarding.js:21-31](file:///workspace/cc-shop-plan-cubog4ex/client/src/utils/boarding.js#L21-L31)、[boarding.js:10-21](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/boarding.js#L10-L21)。 |
| G-03 后台商品列表固定 100 条 | 关闭 | 前端改为每页 10 条 + 状态筛选 + 分页：[ProductManage.vue:16-80](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/admin/ProductManage.vue#L16-L80)；后端 `GET /admin/products` 支持 `status` 与分页。 |
| G-04 登录不返回 `store_id` | 关闭 | `publicUser` 返回 `store_id`：[auth.js:11-20](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/auth.js#L11-L20)；工作台优先级使用门店名，缺失时回退预约数据：[Workbench.vue:24-30](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/staff/Workbench.vue#L24-L30)。 |
| G-05 生日/“今天”时区不一致 | 关闭 | 后端改用 `shanghaiToday()`：[pets.js:33-37](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/pets.js#L33-L37)；前端 `todayISO()` 按 Asia/Shanghai 计算：[utils/boarding.js:142-152](file:///workspace/cc-shop-plan-cubog4ex/client/src/utils/boarding.js#L142-L152)。 |
| G-06 合并加购可突破 999 | 关闭 | 合并前校验“合并后数量 ≤ 库存且 ≤ 999”，条件更新双重守卫，失败返回 409：[cart.js:52-70](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/cart.js#L52-L70)。 |
| G-07 房型详情缺顶层 `store_name` | 关闭 | 同时返回顶层 `store_name` 与 `store` 对象：[roomTypes.js:53-75](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/roomTypes.js#L53-L75)；前端统一 `storeLabel` 回退：[RoomDetail.vue:31-34](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/boarding/RoomDetail.vue#L31-L34)。 |
| G-08 `excludeBookingId` 前后端不一致 | 部分关闭 | 后端已实现排除语义：[staffBoarding.js:95-106](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/staffBoarding.js#L95-L106)；前端改为不传该参数，并注释“后端接口不接受”，与实现相反：[StaffBookingDetail.vue:110-120](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/staff/StaffBookingDetail.vue#L110-L120)。功能不受影响（本单当前笼位由后端重叠判定自然排除），但注释/契约口径需修正，见 N-06。 |
| G-09 前端日历只取 30 天 | 关闭 | 房型详情与预约创建均改为 60 天窗口：[RoomDetail.vue:120-123](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/boarding/RoomDetail.vue#L120-L123)、[BookingCreate.vue:136-141](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/boarding/BookingCreate.vue#L136-L141)；后端 `MAX_CALENDAR_DAYS` 内。 |
| G-10 后台菜单未分组 | 关闭 | 菜单改为“商品/服务/售后/设置”配置化分组渲染：[AdminLayout.vue:4-40](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/admin/AdminLayout.vue#L4-L40)。注：分组带编号重排（订单管理变为 05），若验收依赖固定编号需同步。 |
| G-11 `totalCount=null` 被当作 0 | 关闭 | `normalizeTotalCount` 显式拒绝 `undefined/null/''`：[admin.js:465-472](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L465-L472)；前端同步阻止空值提交。 |
| G-12 订单金额仍用 REAL | **未修复** | `orders.total_amount REAL` 未改：[db.js:42-52](file:///workspace/cc-shop-plan-cubog4ex/server/src/db.js#L42-L52)；与寄养/售后的整数分口径仍不统一。属历史模型问题，见 N-07。 |
| G-13 README 与实现不一致 | 部分关闭 | README 已重写并补笼位唯一约束、超期延长、门店数据范围、门店管理、better-sqlite3 11.x 等口径。仍缺：`/api/admin/stores` 系列接口、凭证仅 http/https 的约定、单进程部署限制，见 N-05/N-09。 |

## 3. 本轮问题

### 3.1 阻断

无。

### 3.2 重要

#### N-01 超期延长只写笼位占用，未同步房型可售数（房态仍可被继续售卖）

- 级别：重要（业务不变量 BR-11 / §5.3）
- 位置：
  - [server/src/routes/staffBoarding.js:329-342](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/staffBoarding.js#L329-L342) 离店只做 `extendCageAssignment` + 释放
  - [server/src/services/boarding.js:275-298](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/boarding.js#L275-L298) `extendCageAssignment` 仅写 `boarding_cage_occupancy`
  - [server/src/db.js:125-134](file:///workspace/cc-shop-plan-cubog4ex/server/src/db.js#L125-L134) 房态表 `available_count >= 0`、`available_count <= total_count`
- 现状：预约创建时按夜扣减房型 `available_count`，只覆盖“预约区间”。超期后新增的 2 晚没有对应扣减；离店事务只延长笼位占用，未调整 `boarding_inventory`。
- 影响：
  - 超期期间，房型日可售数仍等于全部笼位数，与新预约的“房态 = 当日空闲笼位数”（BR-11）不一致；新预约可以继续卖出已经不存在的笼位。
  - 这类超卖不会在创建/支付阶段暴露，只在后续入住选笼时以“无空闲笼位”暴露，AC-B-18 的严格性被削弱。
  - 由于房态表有 `available_count >= 0` 约束，直接减到负数会失败，因此需要一个明确的产品决策，而不是简单加一行 UPDATE。
- 建议修复：
  1. 在离店事务内，对 `[booking.check_out_date, actualDate)` 逐晚 `UPDATE boarding_inventory SET available_count = available_count - 1 WHERE ... AND available_count > 0`；若某晚已为 0，则该晚属于“房型已售满”，可按“允许超期但房态记为 0/占用数为 total+1”单独建模，或按业务确认后拒绝并要求换房型。
  2. 若决定不调整房态（仅做笼位级占用），需在需求/验收基线中书面说明“超期夜不回收房型可售数”，并补一条对应 AC 说明，避免验收时口径冲突。
  3. 补用例：房型 3 笼、2 个正常预约 + 1 个超期，断言超期夜房态与空闲笼位一致（或按书面决策断言）。

#### N-02（原 I-08）仍无自动化测试与 CI

- 级别：重要（质量/可复验性）
- 位置：[server/package.json:5-9](file:///workspace/cc-shop-plan-cubog4ex/server/package.json#L5-L9)、[client/package.json:6-10](file:///workspace/cc-shop-plan-cubog4ex/client/package.json#L6-L10)，仓库无 `test/`、`*.test.js`、CI 配置
- 现状：第四轮 53/53 + 85/85 + 9/9 的用例脚本位于 `/tmp`，未入库，环境重启即失效；报告无法在本地/CI 复跑。本轮 B-01 的冲突用例还需直接写库构造，进一步说明缺少测试夹具。
- 影响：I-01/B-01/I-05 这类回归只能靠人工重跑；后续任何改动（含 N-01 的房态修复）都没有自动化护栏。
- 建议：见第 4 节（含 `DB_PATH` 可注入这一前置改动）。

### 3.3 一般

| 编号 | 位置 | 问题 | 影响 | 建议 |
| --- | --- | --- | --- | --- |
| N-03 | [staffBoarding.js:315-347](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/staffBoarding.js#L315-L347)、[StaffBookingDetail.vue:215-217](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/staff/StaffBookingDetail.vue#L215-L217) | 离店日期只禁止“早于入住日”，未禁止“晚于今天”，前端 `disabled-date` 同样只挡早于入住日 | 可提前登记未来离店：预约被置 `checked_out`、占用被释放，宠物实际仍在店，形成与 B-01 同类的“提前释放笼位”；也可能因未来日期被他人占用而误报 409 阻断正常离店 | 后端增加 `actualDate <= shanghaiToday()`（或明确允许未来日期的业务理由）；前端 `disabled-date` 同步加上界 |
| N-04 | [seed.js:144-156](file:///workspace/cc-shop-plan-cubog4ex/server/src/seed.js#L144-L156) | 笼位播种仍对所有“无笼位房型”按 `seedRoomCounts[name] \|\| 1` 生成 | 管理员把某房型的笼位全部删除（无历史占用时允许删除）后，重启会凭空补回 1 个笼位，与 I-04 的“尊重管理员意图”目标不一致 | 笼位播种同样只对“种子门店+种子房型”生效，或改为只在房型创建事务内生成 |
| N-05 | [admin.js:161-178](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L161-L178)、[api/admin.js:46-57](file:///workspace/cc-shop-plan-cubog4ex/client/src/api/admin.js#L46-L57) | `expectedStock` 只有调用方显式传入才有意义；前端从不传，此时基线取本请求刚读到的 `product.stock`，条件更新恒成功 | 乐观锁分支实际是“死分支”，容易被误认为已有并发保护；真正的保护来自“只提交变更字段” | 前端编辑时携带打开弹窗时的库存版本，或删除 `expectedStock` 并在注释/README 说明“库存为绝对值设置” |
| N-06 | [afterSales.js:32-46](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/afterSales.js#L32-L46)、[README.md](file:///workspace/cc-shop-plan-cubog4ex/README.md) | 契约仅约定 `evidenceUrl ≤ 500 字符`，实现新增“仅 http/https 绝对链接”，相对路径被 400；README 未写明该约定 | 若验收按契约构造相对路径凭证会失败；旧客户端可能被收紧 | 在切片 4 契约与 README 中补充协议白名单与“相对路径不支持”，并把 400 文案写入契约 |
| N-07 | [StaffBookingDetail.vue:110-120](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/staff/StaffBookingDetail.vue#L110-L120)、[staffBoarding.js:95-106](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/staffBoarding.js#L95-L106) | 前端注释称“后端接口不接受 excludeBookingId”，实际后端已实现；该参数现无任何调用方 | 误导后续维护者，契约与实现口径相反 | 修正注释；若确定不再需要，删除后端分支；若保留，前端换笼时显式传入以展示当前笼位 |
| N-08 | [db.js:42-52](file:///workspace/cc-shop-plan-cubog4ex/server/src/db.js#L42-L52)、[orders.js:76-88](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/orders.js#L76-L88) | 用品订单/订单行金额仍为 REAL（元），寄养与售后用整数分（G-12 未修复） | 跨模块统计、部分退款与对账存在浮点误差风险，口径不统一 | 顺应契约改为 `*_cents`，或至少在服务层按分计算、出口再转元，并在 README 记录双口径 |
| N-09 | [admin.js:314-345](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L314-L345)、[StoreManage.vue:83-113](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/admin/StoreManage.vue#L83-L113) | 门店 `image_url` 后端仅校验长度；前端 `.vue` 强制地址必填（后端地址可选） | 可存入 `javascript:`/`data:` 图片地址（当前仅用于 `<img src>`，风险低）；契约未要求地址必填却在前端强制 | 后端复用 `safeExternalUrl` 同口径校验（或至少限协议）；前端必填与契约对齐 |
| N-10 | [api/adminStores.js:31-38](file:///workspace/cc-shop-plan-cubog4ex/client/src/api/adminStores.js#L31-L38) | `listStoresForAdmin` 捕获所有异常并回退公开门店列表 | 管理端 token 失效或 500 时静默降级为“仅营业中门店”，排障困难 | 仅对 404（接口未就绪）回退，其余错误照常抛出 |
| N-11 | [db.js:315-336](file:///workspace/cc-shop-plan-cubog4ex/server/src/db.js#L315-L336) | 逐晚占用回填仅在 `boarding_cage_occupancy` 全表为空时执行一次 | 若历史库出现“部分 active 占用有逐晚行、部分没有”的中间态，缺失部分永远不会补齐，唯一约束对这部分占用失效 | 改为每次启动对 `status='active'` 的占用做幂等 `INSERT OR IGNORE` 补齐（成本可控），或在迁移中记录版本号 |
| N-12 | [boarding.js:244-251](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/boarding.js#L244-L251)、[admin.js:950-965](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L950-L965) | AC-B-24 建议文案为“后续日期笼位不足，请先换笼或调整离店日期”，实现为“该笼位在 {date} 已被占用，请更换笼位或调整日期”；AC-B-25 停用笼位提示未列出占用日期 | 语义等价且信息更具体，但若验收做精确文案断言会失败；AC-B-25 的“提示存在的占用日期”未完全满足 | 验收按“包含冲突日期 + 引导换笼/调整日期”断言；如需严格对齐，统一文案并把未来占用日期拼入停用提示 |

## 4. I-08 评估：自动化测试与 CI

结论：维持“重要”，但已具备低成本闭环条件（后端为同步 better-sqlite3、无外部依赖、种子可重置）。

现状缺口：
- 无 `npm test`、无测试目录、无 CI；v4 的两套 API 用例和一套浏览器用例都在 `/tmp`，交付物不可复跑。
- 测试需要构造“未来日期已被占用”等前置条件，目前只能直写库，说明缺少测试夹具/隔离库。

建议落地路径（按投入从低到高）：
1. 前置改造：`server/src/db.js:4` 的库路径硬编码为 `server/shop.db`，建议支持 `process.env.DB_PATH`（默认值不变），测试用 `:memory:` 或临时文件；`seed.js` 导出可复用的播种函数。
2. 后端最小集：`server/test/*.test.js` + `node:test` + `supertest`，`npm test` 脚本；优先固化本轮 53 项修复验证中可脚本化的部分：
   - 超期离店 409/成功两分支（夹具直写占用）；AC-B-18 同笼重复绑定；AC-B-07 超时文案；AC-B-23/24 状态不变。
   - 售后 7 天边界（6/7/8 天）与 `completed_at` 为空；`javascript:` 凭证 400。
   - 商品库存“仅改名不回写库存”与并发扣减。
   - staff 跨店宠物 404；门店 CRUD 与引用保护。
3. CI：GitHub Actions 两个 job —— `server`（`npm ci && npm test`）、`client`（`npm ci && npm run build`）；如时间允许再加 `vite build` 产物冒烟或 Playwright 关键路径（登录 → 加购下单 → 预约 → 后台）。
4. 覆盖率目标不要追求全量，先把“状态机 + 房态/笼位互斥 + 金额”三类不变量锁住（对应需求 Q-N-04）。

## 5. 单进程与 `BEGIN IMMEDIATE` 评估

现状：
- `journal_mode = WAL`、`foreign_keys = ON`，未显式设置 `busy_timeout`：[db.js:4-6](file:///workspace/cc-shop-plan-cubog4ex/server/src/db.js#L4-L6)。
- 所有写操作都用默认的 `db.transaction(fn)`，即 `BEGIN`（deferred）事务；入住/换笼/离店/下单/售后审批都是“先读后写”。

结论：
1. 数据正确性已由数据库兜底：`boarding_cage_occupancy` 的 `UNIQUE(cage_id, stay_date)` 与房态的条件扣减（`WHERE available_count >= 1`）能保证多实例下也不会出现“同笼同晚双占用”或负库存，因此 **I-01 不必依赖 `BEGIN IMMEDIATE` 才成立**。
2. 多实例下的残余风险是“事务升级失败”：deferred 事务先拿读锁，写时若其他实例已提交，SQLite 可能直接返回 `SQLITE_BUSY_SNAPSHOT`/`SQLITE_BUSY`，表现为 500 而不是可重试的 409/友好提示；错误也可能发生在事务中途，依赖 `db.transaction` 回滚。
3. 当前部署是单进程 + 同步驱动，进程内不会交错，因此这不是 P0 阻断项；但一旦横向扩容或改成异步驱动，问题会立刻显性化。

建议：
- 对“读后写”的事务显式使用立即事务：`db.transaction(fn).immediate()`（入住、换笼、离店延长、创建/支付/取消预约、下单、取消订单、售后审批与退款）。
- 增加 `db.pragma('busy_timeout = 5000')`，并把 `SQLITE_BUSY` 映射为 409/503 的统一错误，避免裸露 500。
- 在 README 与部署说明中写明“v1 假设单实例”，或直接落实上面的立即事务 + 忙等待，去掉该假设。
- 优先级：低于 N-01 与 I-08，可与测试建设一起做（多实例并发用例正好验证该改动）。

## 6. 修复带来的行为变化（回归重点关注）

以下变化是正确的，但会改变旧行为，建议测试按此定向复验：

1. `GET /api/staff/pets/:id`：跨店 404；返回字段最小化（无 `user_id`）。当前前端未调用，但接口消费者需同步。
2. `GET /api/staff/boarding/cages`：只返回区间内真正空闲的笼位；新增 `excludeBookingId`（前端暂不传）。
3. `POST /api/boarding/bookings/:id/pay`：超时取消返回“支付已超时，预约已取消”，与主动取消文案分离。
4. `PUT /api/admin/products/:id`：`stock` 缺省不再更新；`stock: null/''` 返回 400；前端“无修改”时提示“没有需要保存的修改”而不发请求。
5. `PUT /api/admin/boarding/inventory`：缺 `totalCount` 返回 400（不再按 0 关闭房态）；前端在未取到笼位数时直接阻止提交。
6. `POST /api/after-sales`：相对路径/伪协议凭证 400（契约未约定，见 N-06）。
7. `POST /api/staff/boarding/bookings/:id/check-in|no-show`：未到入住日返回 400。
8. `POST /api/staff/boarding/bookings/:id/check-out`：超期且后续被占用返回 409，且预约保持 `checked_in`。
9. 门店停用后：公开门店/房型/日历 404，创建预约被拒（`store_status` 校验）。
10. 后台菜单编号重排（订单管理 05、售后管理 06、门店管理 07），截图/文档中的旧编号需同步。

## 7. 复审结论与建议顺序

- 3 个阻断项与 8 个重要项已按契约修复，修复方式没有发现“以绕过方式关闭”的情况（例如 I-06 后端+前端双层、I-01 落到数据库约束、B-03 走 404 而非仅隐藏）。
- 建议在 P0 验收前处理：
  1. N-01 超期夜房态同步（或书面确认不调整）；
  2. I-08 的最小测试集 + CI（先落 `DB_PATH` 与 5 组核心不变量用例）；
  3. N-03 离店日期上界守卫（1 行校验 + 1 条用例，成本极低）。
- 其余一般项可排入 P0 后：N-04/N-06/N-07/N-09/N-10/N-11/N-12 属口径、文档与健壮性；N-05 需与契约文档一起改。
- `BEGIN IMMEDIATE` 建议按第 5 节执行，与多实例假设的取舍一并写进 README。

本轮仅审计，未修改任何业务代码。复审后建议由测试工程师就 N-01、N-03 各补 1 条用例，并对第 6 节的 10 项行为变化做一次定向回归。
