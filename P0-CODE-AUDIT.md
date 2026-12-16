# cc-shop-plan P0 代码审计报告

- 审计日期：2026-12-16
- 审计对象：宠物商城 P0（切片 1–4）
- 审计分支：`test/p0-integration` @ `9ca21af`
  - 后端：`trae/agent-6dfb844e79515dbd` @ `550650b`
  - 前端：`trae/agent-e9793af406e5bdda` @ `0946bde`
  - `9ca21af` 相对测试合并点 `51b9c3d` 仅增加 `test-report/` 文档与截图，无业务代码变化
- 审计依据：
  - `/trae/shared/agv2_1172947814693cd0b71554007e7527c73a19c2d5/pet-store/pet-store-requirements.html`
  - `api-contract-slice1.html` ~ `api-contract-slice4.html`
  - `README.md`、`test-report/p0-acceptance-report-v3.md`
- 审计方式：静态代码审阅、契约逐项对照、数据约束与事务边界检查。
- 边界说明：本次未重复执行运行时/UI 回归；运行时验证由测试工程师负责。报告中的“影响”基于代码路径推导，建议修复后由测试按对应 AC 复验。

## 1. 结论摘要

P0 主链路的大部分契约已经落地：JWT 回查数据库角色、用户资源隔离、用品下单事务内条件扣减、寄养逐晚条件扣减、按晚计价、48 小时分档退款、售后部分唯一索引等实现方向正确。

但仍有 **3 个阻断项**，集中在“超期离店占用的完整性”“后台价格日历可用性”“门店侧宠物档案越权”三处；另有若干重要项会影响 P0 硬性验收（AC-B-18/23/24、AC-AS-01、AC-O-01 的纵深防护）与安全。

| 级别 | 数量 | 结论 |
| --- | --- | --- |
| 阻断 | 3 | 必须在 P0 验收前修复 |
| 重要 | 9 | 影响 P0 硬性规则、安全或可复验性，应在本轮修复 |
| 一般 | 13 | 体验、契约细节、可维护性问题，可排入后续但需登记 |

> 说明：`test-report/p0-acceptance-report-v3.md` 声称 API 主套件 53/53、补充 4/4 通过；仓库中没有对应测试脚本，且该套件未覆盖下文的超期离店、后台价格日历、跨店宠物读取等场景，因此“全过”不能证明 P0 已完整满足需求。

## 2. 阻断问题

### B-01 超期离店未延长笼位占用，也未校验后续日期笼位冲突

- 级别：阻断
- 契约：切片 3 §4 `POST /staff/boarding/bookings/:id/check-out`；AC-B-10、AC-B-23、AC-B-24；需求 §4.1“占用释放”
- 位置：
  - [server/src/routes/staffBoarding.js:305-333](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/staffBoarding.js#L305-L333)
  - 关键行：[staffBoarding.js:319](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/staffBoarding.js#L319) 只计算金额；[staffBoarding.js:327](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/staffBoarding.js#L327) 直接释放全部占用
  - [server/src/services/boarding.js:300-312](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/boarding.js#L300-L312) `computeSettlement` 只处理金额
- 现状：
  - `actualCheckOutDate > check_out_date` 时，只计算 `overdue_nights`、`surcharge_cents`、`balance_cents`，随后调用 `releaseCageAssignments(booking.id, 'check_out')`。
  - 没有把 `boarding_cage_assignments.check_out_date` 延长到实际离店日，也没有检查 `[check_out_date, actualCheckOutDate)` 这段新增日期是否与别的 active 占用重叠。
- 影响：
  - 超期住宿在系统中没有任何占用记录，同一笼位可被其他预约在超期日期办理入住，造成真实业务上的“同笼重复入住”。
  - AC-B-24 要求的“后续日期笼位不足，请先换笼或调整离店日期”不会出现，离店结算不会被拒绝。
  - AC-B-23 要求的“占用延长至实际离店日”未实现，入住历史与笼位占用报表不可信。
- 修复建议：
  1. 在离店事务内先计算 `extensionDates = [booking.check_out_date, actualCheckOutDate)`。
  2. 对当前 `cage_id` 校验新增日期是否与其它 `booking_cage_assignments.status = 'active'` 记录重叠（排除本预约）；冲突则返回 409，并指出具体冲突日期，不得写入 `checked_out`。
  3. 校验通过后将本预约 active 占用的 `check_out_date` 更新为 `actualCheckOutDate`，再按 `check_out` 释放（或先保留延长后的记录，再在离店时统一释放），并保证 `cage_history` 可追溯。
  4. 补充 AC-B-23/24 的自动化用例：后续日期空闲、后续日期已被占用两种分支。

### B-02 后台价格日历缺少 `cage_count`，实际无法维护可售总数

- 级别：阻断
- 契约：切片 3 §5“价格日历（沿用切片 2 页面，增加笼位数上限提示）”；需求 B-03/A-03
- 位置：
  - 后端响应：[server/src/routes/admin.js:397-410](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L397-L410)，`room_type` 只返回 `id/store_id/store_name/name`，**没有 `cage_count`**
  - 前端读取：[client/src/views/admin/InventoryCalendar.vue:29](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/admin/InventoryCalendar.vue#L29) `room.value?.cage_count ?? 0`
  - 前端提交校验：[InventoryCalendar.vue:69-71](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/admin/InventoryCalendar.vue#L69-L71)
- 现状：
  - `cageCount` 恒为 `0`；`bulk.totalCount` 默认 1。
  - 点击“保存区间”时 `1 > 0`，直接提示“可售总数不能超过可用笼位数（0）”，无法提交。
  - 如果把总数改为 0 再提交，会反向把这些日期关闭，属于更危险的误操作。
- 影响：
  - 管理员无法通过价格日历开放日期、调整可售总数，A-03/B-03 的核心维护入口不可用。
  - 由于种子数据已开放 60 天，问题在“新建房型后维护日历”或“节假日调整总数”时暴露；现有 53 项 API 测试未覆盖此 UI 路径。
- 修复建议：
  1. 后端 `GET /api/admin/boarding/inventory` 的 `room_type` 增加 `cage_count: B.activeCageCount(roomType.id)`，并可选返回 `max_total_count`。
  2. 前端 `fetchInventory` 使用该字段；若后端暂不改，前端应改调 `GET /api/admin/boarding/room-types` 获取 `cage_count`。
  3. 增加接口/页面回归：`cage_count=3` 时可提交 `totalCount=3`，`4` 被拒；不得以 0 值绕过。

### B-03 门店侧宠物档案缺少门店数据范围，存在跨店越权读取

- 级别：阻断（安全）
- 契约：需求 A-07“宠物档案查看（仅服务相关角色可看）”、AC-AUTH-04“staff 仅返回本门店数据”；切片 3 §3“staff 访问非本门店资源统一 404”
- 位置：[server/src/routes/staff.js:9-28](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/staff.js#L9-L28)
- 现状：
  - `GET /api/staff/pets/:id` 只校验 `staffRequired`，直接按 `pets.id` 查询并返回 `notes`、`neutered`、`vaccinated_until`、`owner.username`。
  - 没有使用 `req.user.store_id`，也没有校验该宠物是否存在本门店预约。
- 影响：
  - 任意门店店员可通过遍历宠物 ID 读取其他门店客户的宠物健康备注、绝育/疫苗信息与主人用户名，属于 IDOR/越权访问。
  - 与 AC-AUTH-04 的门店隔离原则冲突；任何后续把该接口接入入住页面的改动都会扩大暴露面。
- 修复建议：
  1. 仅当该宠物存在 `boarding_bookings.pet_id = :id AND store_id = req.user.store_id` 的预约（建议限定 `confirmed/checked_in/checked_out` 等履约相关状态）时才返回；否则统一 404“宠物不存在”。
  2. 或改为 `GET /api/staff/boarding/bookings/:id/pet`，先按预约做门店归属校验，再返回宠物信息。
  3. 不返回 `owner.username` 之外的非必要个人信息；返回字段按入住页最小化。
  4. 补充 staff 跨店读取宠物返回 404 的用例（当前测试仅覆盖预约跨店）。

## 3. 重要问题

### I-01 笼位占用仅应用层互斥，缺少数据库唯一约束兜底

- 级别：重要
- 契约：需求 BR-11“以 `(cage_id, stay_date)` 唯一约束兜底”、AC-B-18；切片 3 §2.2“重叠判定”
- 位置：
  - [server/src/db.js:199-210](file:///workspace/cc-shop-plan-cubog4ex/server/src/db.js#L199-L210) 只有普通索引 `idx_cage_assignments_cage`
  - [server/src/services/boarding.js:222-246](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/boarding.js#L222-L246) `cageHasOverlap` + `insertCageAssignment`
  - [server/src/routes/staffBoarding.js:255-266](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/staffBoarding.js#L255-L266) 先查后插
- 现状：
  - 重叠判断是 `SELECT ... WHERE cage_id = ? AND status = 'active' AND check_in_date < ? AND check_out_date > ?`，然后 `INSERT`。
  - 没有 `(cage_id, stay_date)` 的逐晚唯一约束，也没有 SQLite `BEGIN IMMEDIATE`/唯一索引兜底。
- 影响：
  - 当前 Node 单进程 + better-sqlite3 同步事务下，两个请求很难在事务内交错，测试可通过；但这依赖“单进程”部署假设。
  - 多进程/多实例、或未来改为异步数据库驱动时，存在两个入住同时通过查询并写入重叠 active 记录的窗口；违反 BR-11 的硬性要求。
- 修复建议：
  1. 新增 `boarding_cage_occupancy(cage_id, stay_date, booking_id, status)` 逐晚表，并建立 `UNIQUE(cage_id, stay_date)`（或在 assignment 上拆逐晚行）。
  2. 入住/换笼时在单一事务内写入逐晚占用，冲突由唯一索引抛错并映射为 409“该笼位在所选入住期间已被占用”。
  3. 若短期不做逐晚表，至少将事务改为 `IMMEDIATE` 并在插入后再次做冲突校验；同时在契约/README 中明确“单进程部署”限制。
  4. 补充多进程/并发重复绑定用例，而不只是单进程顺序调用。

### I-02 超时支付的错误文案与契约不一致

- 级别：重要
- 契约：切片 2 §6 `POST /api/boarding/bookings/:id/pay`；AC-B-07 要求“支付已超时，预约已取消”
- 位置：
  - [server/src/routes/boarding.js:341-350](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/boarding.js#L341-L350)
  - 关键：第 342 行先执行 `B.expirePendingBookings()`；第 348 行对 `cancelled` 统一返回“预约已取消，无法支付”
- 现状：
  - 过期预约在进入 `pay` 事务前已被惰性取消，随后命中 `status === 'cancelled'` 分支，返回“预约已取消，无法支付”。
  - 契约要求的“支付已超时，预约已取消”只在 `expirePendingBookings` 与事务读取之间发生极窄竞态时才会出现。
- 影响：
  - AC-B-07 的文案断言可能失败；用户无法区分“自己取消”还是“支付超时被系统取消”。
- 修复建议：
  1. 在 `pay` 事务内先读取预约，区分 `cancelled_at`/`cancel_reason='支付超时自动取消'` 与用户取消，分别返回契约文案。
  2. 或者把超时处理收敛到事务内，由同一分支返回 `expired` 标记，提交后再抛出统一 400。
  3. 补充“将 `pay_deadline_at` 改为过去后支付”的精确文案用例。

### I-03 后台商品编辑全量回写库存，存在丢失更新与库存回补风险

- 级别：重要
- 契约：切片 1 §6.4 `PUT /api/admin/products/:id` 局部更新；AC-O-01 严格不超卖
- 位置：
  - [server/src/routes/admin.js:146-200](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L146-L200)
  - 关键：[admin.js:158](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L158) 取前端 `stock`；[admin.js:182-186](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L182-L186) 全字段 UPDATE
  - 前端：[client/src/api/admin.js:23-33](file:///workspace/cc-shop-plan-cubog4ex/client/src/api/admin.js#L23-L33) 总是发送 `stock`；[ProductManage.vue:92-94](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/admin/ProductManage.vue#L92-L94) 用编辑弹窗表单提交
- 现状：
  - 管理员打开编辑弹窗后，若用户同时下单导致库存被条件扣减，管理员保存时会把表单里较旧的 `stock` 全量写回。
  - 该写入没有 `WHERE stock = ?` 的乐观锁，也没有“库存未修改则不更新”的判断。
- 影响：
  - 一次商品改名/改描述就可能把已扣减库存“还原”，相当于凭空增加可售库存，后续并发下单可能突破 AC-O-01 的严格不超卖约束。
  - 属于管理端与下单链路的交叉一致性问题，现有库存并发测试不会覆盖。
- 修复建议：
  1. 前端只提交发生变化的字段；`stock` 未修改时不发送。
  2. 后端将库存更新改为条件更新：`UPDATE products SET stock = ? WHERE id = ? AND stock = ?`，`changes = 0` 返回 409“库存已被其他操作变更，请刷新后重试”。
  3. 或者把库存调整拆成单独的“入库/盘点”接口，商品编辑接口不再接受 `stock`。
  4. 增加“下单扣库存与管理端编辑并发”的用例。

### I-04 种子每次启动按房型名回填房态，忽略实际笼位数与管理员开放意图

- 级别：重要
- 契约：切片 2 §10 种子幂等；切片 3 §8 总库存一致性；需求 A-03
- 位置：
  - [server/src/seed.js:167-189](file:///workspace/cc-shop-plan-cubog4ex/server/src/seed.js#L167-L189)
  - 关键：[seed.js:178](file:///workspace/cc-shop-plan-cubog4ex/server/src/seed.js#L178) `seedRoomCounts[roomType.name] || 1`；[seed.js:184](file:///workspace/cc-shop-plan-cubog4ex/server/src/seed.js#L184) 仅在缺失时插入
  - 房型名映射：[seed.js:85-89](file:///workspace/cc-shop-plan-cubog4ex/server/src/seed.js#L85-L89)
- 现状：
  - 每次后端启动都会对“所有房型”补齐“今天起 60 天”的房态；总数取房型名硬编码映射，未命中时回退为 1。
  - 管理员通过后台新建的房型（名称不在映射中，例如“猫咪阳光房”）若 `openDays=0` 或被有意留空，重启后会被自动开放 60 天，且 `total_count=1`，而不是该房型实际的 `cage_count`。
- 影响：
  - 违背管理员的开放意图；造成 `total_count` 与 active 笼位数不一致（偏小），后台价格日历需要再次修正。
  - 若管理员曾通过某些方式让日期不可售，重启后会重新变为可订；种子不再是“只在表为空时写入”的幂等行为。
- 修复建议：
  1. 种子只对“由种子创建的房型”开放日历，或仅在 `boarding_inventory` 对该房型完全无记录时初始化。
  2. `total_count` 统一取 `activeCageCount(room_type_id)`，不再依赖房型名映射。
  3. 增加“后台新建房型 `openDays=0` → 重启后仍不可订”的幂等用例。

### I-05 售后 7 天时限在 `completed_at` 为空时视为无限期

- 级别：重要
- 契约：切片 4 §8；AC-AS-01、AC-AS-08
- 位置：
  - [server/src/services/afterSale.js:38-42](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/afterSale.js#L38-L42) `if (!deadline) return true;`
  - [server/src/db.js:275-282](file:///workspace/cc-shop-plan-cubog4ex/server/src/db.js#L275-L282) 仅在新增列时回填
- 现状：
  - `completed_at` 为空时 `refundDeadline` 返回 `null`，`isWithinRefundWindow` 直接放行。
  - 迁移只在“列不存在”时执行一次；已有列但存在空值的已完成订单不会被再次回填。
- 影响：
  - 任何 `status='completed' AND completed_at IS NULL` 的历史/异常订单都可以无限期申请售后，违反 AC-AS-01。
  - 旧库迁移、脚本直接改状态、或未来新增完成入口遗漏 `completed_at` 时都会触发。
- 修复建议：
  1. 每次启动执行 `UPDATE orders SET completed_at = created_at WHERE status = 'completed' AND completed_at IS NULL` 的兜底回填。
  2. 业务侧对 `completed_at` 为空采取保守策略（拒绝申请并记录错误），不要默认放行。
  3. 补充“completed 且 completed_at 为空”的用例。

### I-06 售后凭证 URL 未限制协议，前端直接绑定 `href`，存在存储型 XSS 风险

- 级别：重要（安全）
- 契约：切片 4 §4 `evidenceUrl` 仅约定 ≤500 字符
- 位置：
  - 后端接收：[server/src/routes/afterSales.js:44-45](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/afterSales.js#L44-L45)
  - 用户端渲染：[client/src/views/AfterSaleDetail.vue:162-166](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/AfterSaleDetail.vue#L162-L166)
  - 管理端渲染：[client/src/views/admin/AfterSaleManage.vue:362-370](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/admin/AfterSaleManage.vue#L362-L370)
- 现状：
  - 后端只做长度校验，`javascript:`、`data:` 等协议均可入库；前端 `<a :href="record.evidence_url">` 直接使用。
  - 管理员/用户在售后详情点击“凭证”时可能在当前源执行脚本；JWT 存在 `localStorage`，可被窃取。
- 影响：
  - 普通用户可构造恶意凭证链接，诱导管理员点击后在其会话中执行脚本；属于存储型 XSS。
- 修复建议：
  1. 后端用 `new URL()` 校验，仅允许 `http:`/`https:`，并限制长度；拒绝相对路径或按业务需要显式放行。
  2. 前端渲染前再次做协议白名单；外链使用 `rel="noopener noreferrer"`（当前已有）并加 `referrerpolicy`。
  3. 增加恶意 `javascript:` / `data:` 凭证的入库与渲染用例。

### I-07 门店与店员账号管理缺失（A-02 P0）

- 级别：重要（若按需求全文验收则升级为阻断）
- 契约：需求 A-02“门店管理（基础信息与启停用）”P0；A-09 店员账号与门店归属 P1
- 位置：
  - [server/src/app.js:23-35](file:///workspace/cc-shop-plan-cubog4ex/server/src/app.js#L23-L35) 无 `/api/admin/stores` 路由
  - [client/src/views/admin/AdminLayout.vue:22-71](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/admin/AdminLayout.vue#L22-L71) 后台菜单无门店管理入口
  - [server/src/routes/stores.js:17-35](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/stores.js#L17-L35) 公开接口只返回 `active` 门店
- 现状：
  - 门店只能由种子创建；管理员不能新增/编辑/停用门店，也不能在后台把 staff 归属到门店（仅种子自动归属第一家门店）。
  - 后台房型/预约页面的门店筛选依赖公开 `GET /api/stores`，无法看到 inactive 门店。
- 影响：
  - 需求 P0 的 A-02 未交付；演示只能使用固定两家门店。若验收范围按需求全文执行，这一项会阻断。
- 修复建议：
  1. 增加 `GET/POST/PUT /api/admin/stores` 与后台门店管理页（名称、地址、电话、营业时间、图片、状态）。
  2. 增加 staff 账号门店归属维护（至少 P1 预留字段与接口）。
  3. 若本轮明确不做，需要在验收基线中书面降级 A-02，而不是留空。

### I-08 无自动化测试与 CI，测试报告不可复现

- 级别：重要
- 契约：需求 Q-N-04“建议至少覆盖状态机与房态互斥”；§3.2 当前无测试目录与 CI
- 位置：
  - [server/package.json:5-9](file:///workspace/cc-shop-plan-cubog4ex/server/package.json#L5-L9) 无 `test` 脚本
  - [client/package.json:6-10](file:///workspace/cc-shop-plan-cubog4ex/client/package.json#L6-L10) 无 `test` 脚本
  - 仓库仅有 `test-report/*.md` 与截图，无 `*.test.js` / `*.spec.js` / e2e
- 现状：
  - 测试报告声称 53/53 + 4/4 通过，但用例代码未入库，无法在 CI 或本地复跑。
  - 报告覆盖的描述很完整，但没有与 AC 编号绑定的可执行断言。
- 影响：
  - 本次审计发现的 B-01/B-02/B-03、I-01/I-02/I-04/I-05 都无法被现有套件发现；后续改动回归风险高。
- 修复建议：
  1. 后端用 `node:test` + `supertest`（或 vitest）建立路由级集成测试，使用临时 SQLite 文件/内存库，覆盖 AC 编号。
  2. 前端至少补关键页面（预约创建、取消、门店入住、后台价格日历）的组件/E2E 测试。
  3. 增加 CI，至少执行 `npm test` 与 `npm run build`。
  4. 优先补齐第 5 节列出的缺口用例。

### I-09 入住与未到店缺少日期守卫

- 级别：重要（业务状态机）
- 契约：需求 §4.1、Q-B-10“允许同日提前”；切片 3 §4 check-in/no-show
- 位置：
  - [server/src/routes/staffBoarding.js:221-272](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/staffBoarding.js#L221-L272) 入住未校验当前日期与 `check_in_date` 的关系
  - [server/src/routes/staffBoarding.js:389-408](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/staffBoarding.js#L389-L408) 未到店未校验当前日期
- 现状：
  - 门店可提前数天为未来预约办理入住并绑定笼位；也可对未来尚未到入住日的预约标记 `no_show`，导致定金按 0 退款处理且房态不返还。
- 影响：
  - 可能产生错误的入住/未到店记录与资金处理，且与“同日提前、延时到店不影响房态”的规则不一致。
- 修复建议：
  1. 入住校验 `shanghaiToday() >= check_in_date`（同日提前允许）。
  2. `no_show` 校验 `shanghaiToday() >= check_in_date`，否则 400“未到入住日不可标记未到店”。
  3. 补充对应负向用例。

## 4. 一般问题

| 编号 | 位置 | 问题 | 影响 | 建议 |
| --- | --- | --- | --- | --- |
| G-01 | [BookingDetail.vue:110](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/boarding/BookingDetail.vue#L110)、[129-131](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/boarding/BookingDetail.vue#L129-L131)、[520-522](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/boarding/BookingDetail.vue#L520-L522) | `needAck` 仅按 `refund_rate === 0` 判断；待支付预约的 `tier='unpaid'`、`refund_rate=0` 也会要求勾选“入住当日取消，定金不退还” | 未支付取消被错误提示为当日取消不退款，误导用户 | `needAck` 仅在 `tier === 'none'` 或 `status === 'confirmed' && refund_rate === 0` 时显示 |
| G-02 | [client/src/utils/boarding.js:21-26](file:///workspace/cc-shop-plan-cubog4ex/client/src/utils/boarding.js#L21-L26) | “我的预约”筛选只有全部/待支付/已确认/已取消，缺已入住、已离店、已完成、已拒单、未到店 | 用户无法按完整状态筛选，违背 B-08 的状态筛选目标 | 复用后端 `BOOKING_STATUSES` 或补全筛选 |
| G-03 | [client/src/api/admin.js:35-39](file:///workspace/cc-shop-plan-cubog4ex/client/src/api/admin.js#L35-L39)、[ProductManage.vue:48-53](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/admin/ProductManage.vue#L48-L53) | 后台商品列表固定 `pageSize: 100`，无分页控件 | 商品超过 100 件后不可见，且无法筛选已删除商品 | 增加分页与 status 筛选 |
| G-04 | [server/src/routes/auth.js:11-13](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/auth.js#L11-L13)、[client/src/stores/auth.js:23](file:///workspace/cc-shop-plan-cubog4ex/client/src/stores/auth.js#L23)、[Workbench.vue:30-33](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/staff/Workbench.vue#L30-L33) | `publicUser` 不返回 `store_id`，前端 `auth.storeId` 恒为 null | 门店工作台无法显示本门店名称，只能显示“本门店” | `/api/auth/login`、`/me` 返回 `store_id`（staff 场景） |
| G-05 | [server/src/routes/pets.js:33-37](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/pets.js#L33-L37)、[client/src/utils/boarding.js:137-139](file:///workspace/cc-shop-plan-cubog4ex/client/src/utils/boarding.js#L137-L139) | 生日/“今天”用进程或浏览器本地时区，寄养服务用 Asia/Shanghai | 服务器部署在 UTC 时，生日边界/默认日期可能与上海日期差一天 | 统一复用 `shanghaiToday()`；前端按 Asia/Shanghai 计算 |
| G-06 | [server/src/routes/cart.js:50-59](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/cart.js#L50-L59) | 合并加购只校验库存，未校验合并后数量 ≤ 999 | 900 + 900 可得到 1800，违反契约数量 1–999 | 合并后强制 `quantity <= MAX_QUANTITY` |
| G-07 | [server/src/routes/roomTypes.js:43-67](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/roomTypes.js#L43-L67)、[RoomDetail.vue:166-171](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/boarding/RoomDetail.vue#L166-L171) | 房型详情把 `store_name` 放进 `store` 对象，未返回顶层 `store_name`；前端回退文案 | 返回门店链接显示“返回门店”而非门店名 | 返回 `store_name` 或前端改用 `room.store.name` |
| G-08 | [StaffBookingDetail.vue:110-118](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/staff/StaffBookingDetail.vue#L110-L118)、[staffBoarding.js:76-100](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/staffBoarding.js#L76-L100) | 前端传 `excludeBookingId`，后端不读取该参数 | 接口契约与调用方不一致；当前因占用记录本身会被排除而未暴露 | 删除参数，或后端实现排除当前预约语义 |
| G-09 | [RoomDetail.vue:31-32](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/boarding/RoomDetail.vue#L31-L32)、[119](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/boarding/RoomDetail.vue#L119)、[BookingCreate.vue:138-141](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/boarding/BookingCreate.vue#L138-L141) | 前端日历只取今天起 30 天，`maxDate` 限制在 29 天；后端允许 60 天 | 31–60 天的档期无法从页面预订，A-03 维护的 60 天日历无法完全消费 | 日历窗口扩到 60 天，或增加翻页/窗口切换 |
| G-10 | [AdminLayout.vue:22-71](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/admin/AdminLayout.vue#L22-L71) | 后台菜单固定平铺，未按角色/分组渲染（服务/商品/售后/设置） | 与 A-10 分组要求不一致；后续 staff 进入后台时无法按角色裁剪 | 按 `auth.role` 与分组配置生成菜单 |
| G-11 | [admin.js:315-321](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L315-L321) | `normalizeTotalCount(null)` 经 `Number(null)` 变为 0，`totalCount` 实际必填却接受 `null` | 缺参可能把区间房态关闭为 0，造成误操作 | null/空字符串显式 400；区分“未传”和“0” |
| G-12 | [db.js:24-61](file:///workspace/cc-shop-plan-cubog4ex/server/src/db.js#L24-L61)、[orders.js:76-88](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/orders.js#L76-L88) | 用品订单/订单行金额仍用 REAL（元），寄养与售后使用整数分 | 金额口径不统一，后续统计/部分退款容易出现浮点误差 | 顺应契约将订单金额改为 `*_cents` 整数，或至少统一在服务层按分计算并只在出口转元 |
| G-13 | [README.md:22](file:///workspace/cc-shop-plan-cubog4ex/README.md#L22)、[27](file:///workspace/cc-shop-plan-cubog4ex/README.md#L27)、[31](file:///workspace/cc-shop-plan-cubog4ex/README.md#L31) | README 描述“入住时分配（可指定或自动）”“笼位唯一约束”，与 AC-B-19（必须显式指定）和当前无唯一约束的实现不一致；staff 宠物档案未提门店范围 | 文档误导测试/验收 | 按实现与契约修正 README，补充门店范围与单进程限制 |

## 5. 测试覆盖缺口

### 5.1 现有测试形态

- 仓库没有测试目录、测试脚本或 CI；只有 `test-report/p0-acceptance-report*.md` 与截图。
- `p0-acceptance-report-v3.md` 的 53/53 + 4/4 结果没有对应的可执行用例，无法复跑或定位断言。
- 前端只有手工截图（`staff-checkin-*.png`），没有组件/E2E 测试。

### 5.2 建议优先补齐的用例（与本次问题对应）

| 用例 | 对应 AC/风险 | 说明 |
| --- | --- | --- |
| 超期 2 晚离店，后续笼位空闲 | AC-B-10/23 | 断言占用延长到实际离店日，离店后无 active 占用（当前会失败） |
| 超期 2 晚离店，后续笼位已被占用 | AC-B-24 | 断言 409/400 且状态不变、不覆盖他人占用（当前会失败） |
| 后台价格日历设置 `totalCount=3` | A-03/B-03 | 当前 UI 因 `cage_count` 缺失被拦截（会失败） |
| staff A 店读取 B 店宠物 | AC-AUTH-04/A-07 | 断言 404（当前会失败） |
| 同一笼位并发入住（多进程/并行） | AC-B-18/BR-11 | 断言仅 1 次成功且无重叠 active 记录 |
| 支付超时后支付 | AC-B-07 | 断言精确文案“支付已超时，预约已取消” |
| completed 且 `completed_at` 为空 | AC-AS-01 | 断言拒绝申请或按兜底完成时间计算 |
| 售后 `evidenceUrl=javascript:...` | 安全 | 断言入库 400 或渲染不可执行 |
| 下单扣库存与管理员编辑商品并发 | AC-O-01 | 断言库存不被旧值覆盖 |
| 后台新建房型 `openDays=0` 后重启 | A-03/种子幂等 | 断言仍不可订且 total 与笼位一致 |
| 待支付预约取消 | AC-B-06/07 | 断言不要求“当日不退款”确认 |
| 超过 100 件商品的后台列表 | O-05 相关 | 断言分页/总数一致 |

## 6. 已核对通过的关键点

以下实现与契约方向一致，建议保留并纳入回归：

- JWT：`authRequired` 每次按 `payload.id` 回查数据库角色，降权/删号后旧 token 不生效；`adminRequired`/`staffRequired` 分层正确（[middleware/auth.js:20-53](file:///workspace/cc-shop-plan-cubog4ex/server/src/middleware/auth.js#L20-L53)）。
- 用户资源隔离：宠物、订单、预约、售后详情均按 `user_id` 过滤，越权返回 404；staff 预约列表/详情/操作按门店过滤。
- 用品下单：购物车读取、下单、明细快照、条件扣库存、清空购物车在同一事务；扣减使用 `WHERE stock >= ?` 且校验 `changes`（[orders.js:66-91](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/orders.js#L66-L91)）。
- 取消回补：`changeStatus` 在事务内按状态守卫更新，成功后仅回补一次库存，重复取消返回 400（[services/order.js:48-82](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/order.js#L48-L82)）。
- 寄养房态：创建预约在同一事务内逐晚 `available_count >= 1` 条件扣减，任一晚失败整单回滚；逐晚价格快照与按晚计费正确（[boarding.js:228-298](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/boarding.js#L228-L298)、[services/boarding.js:60-80](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/boarding.js#L60-L80)）。
- 48 小时分档：`checkInTimestamp` 按 Asia/Shanghai 零点计算；`full/half/none/unpaid` 与退款金额使用分取整（[services/boarding.js:129-181](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/boarding.js#L129-L181)）。
- 售后：部分唯一索引保证同一订单行在 applied/approved/refunded 期间不可重复申请；拒绝/撤销后可重新申请（[db.js:298-299](file:///workspace/cc-shop-plan-cubog4ex/server/src/db.js#L298-L299)、[routes/afterSales.js:47-90](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/afterSales.js#L47-L90)）。
- 软删除与公开口径：商品公开列表/详情/加购/下单均校验 `on_sale`；分类计数只统计 `on_sale`。
- 时间展示：前端 `parseUtc` 统一按 UTC 解析后端 `datetime('now')` 字符串，避免上海时区早 8 小时（[utils/datetime.js:1-47](file:///workspace/cc-shop-plan-cubog4ex/client/src/utils/datetime.js#L1-L47)）。

## 7. 建议修复顺序（复审前）

1. B-01 超期离店占用延长与冲突校验（AC-B-23/24）。
2. B-02 后台价格日历 `cage_count`（A-03/B-03）。
3. B-03 staff 宠物档案门店范围（AC-AUTH-04/A-07）。
4. I-01 笼位逐晚唯一约束/事务兜底（AC-B-18/BR-11）。
5. I-02 支付超时文案（AC-B-07）。
6. I-03 商品库存乐观锁（AC-O-01 纵深）。
7. I-04 种子幂等与笼位数一致性。
8. I-05 售后空完成时间兜底、I-06 凭证 URL 协议白名单。
9. I-09 入住/未到店日期守卫。
10. I-08 建立最小可执行测试集与 CI，再按第 5.2 节补用例。

修复完成后建议由测试工程师按 AC-B-10/23/24、AC-B-07、AC-AUTH-04、AC-AS-01、AC-O-01 以及本报告 G-01/B-02 页面路径做定向复验；本次审计不修改业务代码。
