# cc-shop-plan P0 代码审计报告（第四轮终审）

- 终审日期：2026-12-16
- 终审对象：宠物商城 P0（切片 1–4）审计修复收口状态
- 终审基线：
  - 集成树：`test/p0-integration` @ `27891a1`（合并 `b963b4b` 后端、`7e9578c` 前端）
  - 后端：`trae/agent-6dfb844e79515dbd` @ `b963b4b`
  - 前端：`trae/agent-e9793af406e5bdda` @ `7e9578c`
  - 上一版报告：`P0-CODE-AUDIT-v3.md`（阻断 0 / 重要 1 / 一般 9）
- 审计依据：需求 `pet-store-requirements.html`、切片 1–4 接口契约、`README.md`、`test-report/p0-acceptance-report-v5.md`
- 审计方式：修复 diff 逐项对照、测试与夹具有效性核验、契约边界复核。
- 边界说明：未重复执行 `npm test`、前端构建与 53/85 套件（测试工程师负责）；测试有效性以阅读用例、夹具与 CI 配置核验。

## 1. 终审结论

**可放行。** 上一轮唯一的重要项 T-01 已正确修复并有 API 级回归用例，T-02 前后端已对齐，T-08/T-09 已完成修复与修订；本轮未发现新的阻断或重要问题。

| 级别 | 数量 | 说明 |
| --- | --- | --- |
| 阻断 | 0 | 无 |
| 重要 | 0 | T-01 关闭 |
| 一般 | 6 | 均为可登记的技术债/文档项，不阻塞 P0 验收 |

T-01~T-09 最终状态：

| 项 | 状态 | 结论与证据 |
| --- | --- | --- |
| T-01 历史夜售满阻断离店 | **关闭** | 仅今天及未来做 409；历史夜只钳制到 0，不阻断：[boarding.js:303-318](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/boarding.js#L303-L318)。API 级用例「历史夜售满不阻断离店」断言 200、`overdue_nights=1`、`surcharge>0`、房态不为负：[boarding-inventory.test.js:282-317](file:///workspace/cc-shop-plan-cubog4ex/server/test/boarding-inventory.test.js#L282-L317)。 |
| T-02 前端离店日期上界 | **关闭** | 可选范围实现为「入住日 ~ 今天（Asia/Shanghai）」，提交前二次校验，提示文案同步：[StaffBookingDetail.vue:219-223](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/staff/StaffBookingDetail.vue#L219-L223)、[StaffBookingDetail.vue:235-237](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/staff/StaffBookingDetail.vue#L235-L237)。与后端 `actualDate > shanghaiToday()` 的 400 一致。 |
| T-07 测试有效性缺口 | 部分关闭（剩余为覆盖率扩展） | 新增 API 级历史夜用例与「今天/未来售满 409 + 事务整体回滚」用例（断言状态、占用区间、逐晚占用、房态全部回滚）：[boarding-inventory.test.js:368-448](file:///workspace/cc-shop-plan-cubog4ex/server/test/boarding-inventory.test.js#L368-L448)。仍缺：前端自动化用例、`excludeBookingId` 选笼语义用例、多进程并发用例。 |
| T-08 跨午夜 flake | **关闭** | 测试进程冻结 `Date.now`，`today()` 全文件共用同一日期：[env.js:12-14](file:///workspace/cc-shop-plan-cubog4ex/server/test/helpers/env.js#L12-L14)、[api.js:6-8](file:///workspace/cc-shop-plan-cubog4ex/server/test/helpers/api.js#L6-L8)；售后 7 天边界改为显式写入 `completed_at`，不再与 SQLite `datetime('now')` 混用。 |
| T-09 v5 报告口径偏差 | **关闭（残留 1 处文档数字）** | 前端提交号、测试文件数、用例数、历史夜结论均已更正：[p0-acceptance-report-v5.md:5](file:///workspace/cc-shop-plan-cubog4ex/test-report/p0-acceptance-report-v5.md#L5)、[:13](file:///workspace/cc-shop-plan-cubog4ex/test-report/p0-acceptance-report-v5.md#L13)、[:88-90](file:///workspace/cc-shop-plan-cubog4ex/test-report/p0-acceptance-report-v5.md#L88-L90)。残留见 T-10。 |

## 2. T-01 复核

修复后的判定顺序（[boarding.js:303-318](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/boarding.js#L303-L318)）：

1. 该晚没有房态行 → 跳过；
2. `date < 今天` → 有剩余则扣减、已为 0 则保持 0，**不抛错**；
3. `date >= 今天` → `available_count < 1` 抛 409，由调用方事务回滚。

与 AC-B-23/24 的对应关系：

- AC-B-23（超期且后续笼位可用 → 离店成功并加收）：历史夜售满不再拦截，用例覆盖 200 + 加收。
- AC-B-24（后续日期被占用 → 提示并不得完成）：笼位冲突仍由逐晚唯一索引抛 409；房型售满的 409 分支保留给“今天及未来”的延长场景。
- 事务安全：409 时预约保持 `checked_in`、占用区间不延长、逐晚占用不残留、已扣减房态回滚，均由用例断言。

两点已确认的边界（非缺陷，需在验收说明中保留）：

1. 「今天/未来售满 409」分支在当前 API 路径下不可达：`actualDate <= 今天` 使延长出的夜晚必然早于今天。该分支属策略预留，本轮用「服务层 + 与路由相同的事务边界」用例覆盖，验证了回滚语义。
2. 历史夜售满时 `available_count` 钳制为 0，此时该日 `occupied_count` 会大于 `total_count`（历史报表口径）。这是“不阻断离店”的必然取舍，README 已写明；管理端不可维护过去日期，不会产生新的可售错误。

## 3. T-02 复核

- 日期选择器禁用未来日期与早于入住日的日期，且未加载预约时全部禁用（避免空指针）。
- 提交前再校验一次，避免用户绕过组件状态；提示文案明确“入住日至今天（Asia/Shanghai）”。
- 与后端守卫重复校验，属正确的纵深防御；未发现时区口径问题（`todayISO()` 按 Asia/Shanghai）。

## 4. T-07 / T-08 / T-09 复核

### 4.1 测试与 CI 现状（有效性核验）

- 用例数：7 个 `.test.js`，共 **30** 个 `test(...)`（2+5+3+10+4+5+1），与 30/30 口径一致。
- 数据隔离：每个文件独立临时 SQLite（`DB_PATH`），退出清理；不写仓库 `shop.db`。
- 断言质量：新增用例直接断言库内 `status`、`actual_check_out_date`、`check_out_date`、逐晚占用集合与 `available_count`，能覆盖“接口成功但数据不对”的假通过。
- CI 未变：[.github/workflows/ci.yml](file:///workspace/cc-shop-plan-cubog4ex/.github/workflows/ci.yml) 后端 `npm ci && npm test`、前端 `npm ci && npm run build`。

### 4.2 T-08 时钟冻结的边界

- `shanghaiToday()` 默认参数为 `Date.now()`，冻结后路由与断言看到同一自然日；`computeCancelQuote` 同样使用 `Date.now()`，48 小时档位判定一并稳定。
- 仍使用真实时间的只有 SQLite `datetime('now')`（支付截止、创建时间）。相关用例均显式写入过期/指定时间，不再依赖“跑得快”，未发现新的脆弱点。
- 副作用提示：全局覆盖 `Date.now` 属测试专用手段，后续新增“依赖真实时钟”的用例需显式恢复，建议在 helper 注释中保留该约束（已注明）。

### 4.3 T-09 残留

- 报告执行结果块仍为 `# tests 28` 与 `# pass 30` 并存（[p0-acceptance-report-v5.md:35-36](file:///workspace/cc-shop-plan-cubog4ex/test-report/p0-acceptance-report-v5.md#L35-L36)），属文档勘误，不影响验收结论，记为 T-10。
- 53/85 两套验收脚本仍不入库（外部临时脚本），P0 验收在 CI 内仍不可完整复现；本轮已把关键不变量固化，剩余为覆盖率问题。

## 5. 遗留一般项（不阻塞放行）

| 编号 | 位置 | 问题 | 建议 |
| --- | --- | --- | --- |
| T-03 | [db.js:50](file:///workspace/cc-shop-plan-cubog4ex/server/src/db.js#L50)、[orders.js:76-88](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/orders.js#L76-L88) | 用品订单金额仍为 REAL（元），寄养/售后为整数分 | 统一为 `*_cents`，或服务层按分计算、出口转元 |
| T-04 | [StoreManage.vue:33](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/admin/StoreManage.vue#L33)、[admin.js:328-331](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L328-L331) | 前端强制门店地址必填，后端与契约均允许为空 | 二选一并同步契约 |
| T-05 | [api/adminStores.js:33-38](file:///workspace/cc-shop-plan-cubog4ex/client/src/api/adminStores.js#L33-L38) | `listStoresForAdmin` 捕获所有异常回退公开门店列表 | 仅 404 回退，其余抛出 |
| T-06 | [boarding.js:244-252](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/boarding.js#L244-L252)、[admin.js:950-965](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L950-L965) | 笼位冲突文案与 AC-B-24 建议文案不同；AC-B-25 停用提示未列占用日期 | 统一文案；停用提示拼接未来占用日期 |
| T-07 剩余 | `server/test/`、`client/` | 无前端自动化用例；无 `excludeBookingId` 选笼用例；并发用例为进程内串行 | 补 1 条前端冒烟（离店日期上界/换笼选笼）+ 1 条选笼接口用例；多进程并发可与 `BEGIN IMMEDIATE` 一起评估 |
| T-10 | [p0-acceptance-report-v5.md:35-36](file:///workspace/cc-shop-plan-cubog4ex/test-report/p0-acceptance-report-v5.md#L35-L36) | 执行结果块 `# tests 28` 与 `# pass 30` 不一致 | 改为 `# tests 30` |

## 6. 放行结论

- P0 代码审计**通过，可放行**。审计历史累计 3 个阻断、10 个重要项（含 1 个新增重要 T-01）全部关闭；本轮无新增阻断/重要问题。
- 建议放行后按优先级处理遗留：T-10（1 分钟文档修正）→ T-04/T-05（口径一致性）→ T-07 剩余用例 → T-03（金额模型，涉及迁移，放最后）。
- `BEGIN IMMEDIATE` / `busy_timeout` 仍为可选优化：逐晚唯一索引与条件扣减已保证正确性，多实例部署前再落地并补并发用例。

本轮仅审计，未修改任何业务代码、测试、CI 与验收报告。
