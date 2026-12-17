# cc-shop-plan P0 代码审计报告（第三轮终审）

- 终审日期：2026-12-16
- 终审对象：宠物商城 P0（切片 1–4）审计修复 + 自动化测试落地后的集成状态
- 终审基线：
  - 集成树：`test/p0-integration` @ `c01ba4d`（合并 `c0ceb05` 后端、`7cbfb8a` 前端）
  - 后端：`trae/agent-6dfb844e79515dbd` @ `11547ec`
  - 前端：`trae/agent-e9793af406e5bdda` @ `7cbfb8a`
  - 上一版报告：`P0-CODE-AUDIT-v2.md`（阻断 0 / 重要 2 / 一般 10）
- 审计依据：
  - `/trae/shared/agv2_1172947814693cd0b71554007e7527c73a19c2d5/pet-store/pet-store-requirements.html`
  - `api-contract-slice1.html` ~ `api-contract-slice4.html`
  - `README.md`、`test-report/p0-acceptance-report-v5.md`
- 审计方式：修复 diff 逐项对照、测试与 CI 静态有效性核验、契约条款复核、事务与边界推演。
- 边界说明：本轮未重复执行 `npm test`、前端构建与 53/85 套件（测试工程师职责）。测试有效性通过阅读用例、夹具、脚本与 CI 配置核验，不以其“全绿”结论代替审查。

## 1. 终审结论

| 级别 | 数量 | 结论 |
| --- | --- | --- |
| 阻断 | 0 | 无 |
| 重要 | 1 | 超期延长房态扣减的新分支会对“历史夜已售满”误报 409，可能阻断合法离店（N-01 修复的副作用） |
| 一般 | 9 | 前端校验未同步、金额口径、文档口径、测试有效性缺口等 |

上一轮 2 个重要项与 10 个一般项的最终状态：

| 上一轮项 | 最终状态 | 说明 |
| --- | --- | --- |
| N-01 超期延长未同步房型可售数 | **关闭（引入新缺陷 T-01）** | 已写入逐晚扣减并补用例；但“售满即 409”对历史日期同样生效，见第 2 节 |
| N-02 / I-08 无自动化测试与 CI | **关闭** | `npm test` + 7 个测试文件 28 个用例 + GitHub Actions 已入库；覆盖率仍有缺口，见第 3 节 |
| N-03 离店日期无上界 | 部分关闭 | 后端已返回 400；前端日期选择器仍未限制“不得晚于今天” |
| N-04 种子补笼位残留 | 关闭 | 笼位改为房型创建事务内生成 + `seed_meta` 迁移标记，删空后重启不再补；有专项用例 |
| N-05 `expectedStock` 死分支 | 关闭 | 分支已删除，改为“绝对值设置”并在 README 写明；有用例 |
| N-06 `excludeBookingId` 注释相反 | 关闭 | 前后端口径已统一（换笼传参、入住不传），换笼下拉对本单笼位置灰 |
| N-07 凭证协议未同步契约/README | 关闭 | README 已写明仅 http/https；后端与前端双层校验 |
| N-08 订单金额仍为 REAL | **未修复** | `orders.total_amount REAL` 仍在 |
| N-09 门店图片无协议校验 / 前端强制地址 | 部分关闭 | 后端已加 `normalizeExternalUrl` 并有测试；前端仍强制“地址必填”与后端可选不一致 |
| N-10 `listStoresForAdmin` 静默降级 | **未修复** | 仍捕获所有异常回退公开门店列表 |
| N-11 逐晚占用回填仅在表空时执行 | 关闭 | 改为每次启动对 active 占用幂等补齐：[db.js:325-348](file:///workspace/cc-shop-plan-cubog4ex/server/src/db.js#L325-L348) |
| N-12 AC-B-24/25 文案 | 部分关闭 | 房态不足已用“后续日期笼位不足（日期），请先换笼或调整离店日期”；笼位冲突文案与 AC-B-25 停用提示未完全对齐 |

## 2. 重要问题

### T-01 超期延长对“历史夜房态已售满”返回 409，会阻断合法离店

- 级别：重要（AC-B-23 / AC-B-24 的边界）
- 位置：
  - [server/src/services/boarding.js:303-311](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/boarding.js#L303-L311) 逐晚读取并扣减房态，`available_count < 1` 直接抛 409
  - [server/src/routes/staffBoarding.js:329-337](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/staffBoarding.js#L329-L337) 离店入口（先校验 `actualDate <= 今天`，再进入延长）
  - `test-report/p0-acceptance-report-v5.md:90` 将“历史日期无房态行”当作普遍事实
- 现状：
  - `extendCageAssignment` 对 `[预约离店日, 实际离店日)` 逐晚判断：有房态行且 `available_count < 1` 时返回 409“后续日期笼位不足”，即使该晚已经过去。
  - 由于离店日被限制为“不得晚于今天”，**延长出来的每一晚必然早于今天**，即这些日期都已不可售卖；此时“房型可售数”对业务已无意义，却仍被当作拒绝条件。
  - v5 报告认为该分支“业务入口不会触发”，理由是历史日期没有房态行。该结论只在“当天新建库”成立：房态日历自首次播种起连续开放 60 天，库存在运行数日后，过去若干天**是有房态行的**；这些行若当天被其他预约占满，`available_count` 就是 0。
- 影响：
  - 场景：房型 3 笼，某预约应昨日离店但今天才办理；昨日该房型 3 个笼位已被其他预约占满，房态 `available_count=0`。此时离店被 409 拒绝，提示“请先换笼或调整离店日期”。
  - 宠物实际要离店，换笼无意义；“调整离店日期”只能把日期改回预约离店日，从而丢掉应计的 1 晚超期加收并造成记录失真。AC-B-23（后续笼位可用时应成功离店并计加收）在该场景下不成立。
  - 该分支永远只作用于历史日期，因此并不能防止任何“未来超卖”，只能误伤离店。
- 建议修复：
  1. 仅对 `date >= shanghaiToday()` 的日期执行房态扣减与 409 判断；历史日期直接跳过（可选：以 `MAX(available_count - 1, 0)` 的方式把历史占用计入 `occupied_count`，仅用于报表，不阻断流程）。
  2. 若确实希望历史夜也保持“可售数 = 空闲笼位数”，应改为“钳制到 0 并记录一条异常日志/对账标记”，不得让离店失败。
  3. 补一条走 API 的用例：库内预置“昨日房态行 `available_count=0`”，超期离店应 200 且 `overdue_nights=1`；当前用例（[boarding-inventory.test.js:276-345](file:///workspace/cc-shop-plan-cubog4ex/server/test/boarding-inventory.test.js#L276-L345)）把 409 当作期望值，等于固化了该行为。

## 3. N-02（自动化测试与 CI）复核

结论：**关闭**。核心缺口（不可复跑的“口头全绿”）已补齐，具备可执行的回归基线；仍存在覆盖率与有效性层面的缺口，列为一般项 T-07。

已核实的事实：

| 项 | 核验结果 |
| --- | --- |
| 脚本 | `server/package.json` 新增 `"test": "node --test test/*.test.js"`，`supertest` 进入 devDependencies，`package-lock.json` 已同步（`npm ci` 可用） |
| 用例 | `server/test/` 下 **7** 个 `.test.js` + 2 个 helper，共 **28** 个 `test(...)`，与 28/28 口径一致 |
| 数据隔离 | [helpers/env.js](file:///workspace/cc-shop-plan-cubog4ex/server/test/helpers/env.js) 为每个测试文件创建独立临时 SQLite（`DB_PATH`），退出时 `db.close()` 并删目录，不写仓库内 `shop.db`；`.gitignore` 已忽略 `server/shop.db*` |
| 路径可注入 | [db.js:4-7](file:///workspace/cc-shop-plan-cubog4ex/server/src/db.js#L4-L7) 支持 `DB_PATH`，默认值不变；README 环境变量表已补 |
| 断言质量 | 多数用例不仅断言 HTTP 状态，还直接读库校验 `stock`、`available_count`、`boarding_cage_occupancy`、退款金额与 `completed_at`，可防止“接口返回 200 但数据错”的假通过 |
| 权限覆盖 | 覆盖跨用户 404、普通用户访问管理端/门店端 403、未登录 401、staff 跨店 404 |
| CI | [.github/workflows/ci.yml](file:///workspace/cc-shop-plan-cubog4ex/.github/workflows/ci.yml) 两个 job：后端 `npm ci && npm test`（Node 20、缓存使用 `server/package-lock.json`）、前端 `npm ci && npm run build`；`push` 覆盖 `main`/`test/**`/`trae/**`，并响应 `pull_request` |
| 不会污染本地库 | 已通过 `DB_PATH` + 临时目录实现，CI 注释也明确 |

有效性局限（不影响“关闭”结论，但需登记）：

1. 并发类用例（如 [orders-inventory.test.js:52-66](file:///workspace/cc-shop-plan-cubog4ex/server/test/orders-inventory.test.js#L52-L66)）在单进程 + better-sqlite3 同步驱动下天然串行，只能验证条件扣减逻辑，不能证明多实例安全。
2. 超期延长用例直接调用服务层函数、手工清理占用行（用例注释已自述），没有验证“离店事务整体回滚”这一最关键的契约要求；建议补一条 API 级用例。
3. 无前端测试，CI 只验证 `vite build`；本轮前端改动（换笼传参、离店日期）没有自动化护栏。
4. 28 个用例与外部 53 + 85 套件不重合，后者仍未入库，P0 验收仍不可在 CI 复现。

## 4. 一般问题

| 编号 | 位置 | 问题 | 影响 | 建议 |
| --- | --- | --- | --- | --- |
| T-02 | [StaffBookingDetail.vue:219-221](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/staff/StaffBookingDetail.vue#L219-L221)、[staffBoarding.js:329-332](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/staffBoarding.js#L329-L332) | 后端已禁止“离店日期晚于今天”，前端日期选择器仍只禁用“早于入住日” | 门店可选中未来日期，提交后才收到 400，属可避免的无效操作 | `disabled-date` 增加 `toISODate(date) > todayISO()` |
| T-03 | [db.js:50](file:///workspace/cc-shop-plan-cubog4ex/server/src/db.js#L50)、[orders.js:76-88](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/orders.js#L76-L88) | 用品订单金额仍为 REAL（元），寄养/售后为整数分（上轮 N-08 未修） | 跨模块统计与部分退款存在浮点误差风险，口径不统一 | 改 `*_cents`，或统一在服务层按分计算、出口转元 |
| T-04 | [StoreManage.vue:33](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/admin/StoreManage.vue#L33)、[StoreManage.vue:89](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/admin/StoreManage.vue#L89)、[admin.js:328-331](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L328-L331) | 前端强制门店地址必填，后端地址可选（契约亦未要求必填） | 前后端校验口径不一致，接口直调可建无地址门店 | 二选一：前端放宽，或后端补必填并在契约写明 |
| T-05 | [api/adminStores.js:33-38](file:///workspace/cc-shop-plan-cubog4ex/client/src/api/adminStores.js#L33-L38) | `listStoresForAdmin` 仍捕获所有异常回退公开门店列表 | 401/403/500 时静默显示“仅营业中门店”，排障困难且可能误判停用门店不存在 | 仅对 404 回退，其余错误抛出 |
| T-06 | [boarding.js:244-252](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/boarding.js#L244-L252)、[admin.js:950-965](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L950-L965) | 笼位冲突文案仍为“该笼位在 X 已被占用，请更换笼位或调整日期”；AC-B-25 停用笼位的 409 未列出占用日期 | 语义可接受，但按契约文案做精确断言会失败；AC-B-25 的“提示存在的占用日期”未完全满足 | 统一为“后续日期笼位不足（日期），请先换笼或调整离店日期”；停用提示拼接未来占用日期 |
| T-07 | [boarding-inventory.test.js:276-345](file:///workspace/cc-shop-plan-cubog4ex/server/test/boarding-inventory.test.js#L276-L345)、[orders-inventory.test.js:52-66](file:///workspace/cc-shop-plan-cubog4ex/server/test/orders-inventory.test.js#L52-L66) | 超期延长只测服务层、无 API 级回滚断言；并发用例为进程内串行；无前端用例；未覆盖 `excludeBookingId` 选笼语义 | 关键契约（离店 409 后预约仍 `checked_in`）与换笼选笼回归缺少护栏；T-01 正是被服务层用例“按期望值”固化 | 补 3 条用例：超期冲突走 API 断言状态不变、历史夜售满仍可离店、换笼选笼不含/置灰本单笼位 |
| T-08 | [boarding-inventory.test.js:203-236](file:///workspace/cc-shop-plan-cubog4ex/server/test/boarding-inventory.test.js#L203-L236) | 单个用例内多次调用 `today()`（创建、查询、离店） | 若恰好跨越 Asia/Shanghai 午夜，日期基准漂移会偶发失败 | 每个用例固定一次 `today` 变量并全程复用 |
| T-09 | [p0-acceptance-report-v5.md:5](file:///workspace/cc-shop-plan-cubog4ex/test-report/p0-acceptance-report-v5.md#L5)、[p0-acceptance-report-v5.md:13](file:///workspace/cc-shop-plan-cubog4ex/test-report/p0-acceptance-report-v5.md#L13)、[p0-acceptance-report-v5.md:90](file:///workspace/cc-shop-plan-cubog4ex/test-report/p0-acceptance-report-v5.md#L90) | 报告写“前端 `17ac046` 无新提交”（实际已合入 `7cbfb8a`）、写“6 个 `.test.js`”（实际 7 个）、并把“历史日期无房态行”当作普遍前提 | 验收基线描述与实际树不一致；最后一条直接影响对 N-01 风险的判断（见 T-01） | 按实际提交与文件数更新报告；把“历史夜可能已有房态行”写入测试/风险说明 |

## 5. 遗留建议（非缺陷，沿用上一轮）

1. `BEGIN IMMEDIATE` / `busy_timeout` 仍未实施，README 也未写明单实例假设。逐晚唯一索引与条件扣减已能保证正确性，因此这是可用性优化（多实例下把 `SQLITE_BUSY` 变成可重试语义），可与 T-07 的多进程用例一起做。
2. 测试覆盖率继续向 P0 验收靠拢：把外部 85 项主验收中与状态机、金额、房态相关的用例逐步迁入 `server/test/`，让 CI 成为唯一事实来源。
3. 前端至少补 1 条组件/E2E 冒烟（后台价格日历保存、换笼选笼、离店日期上界），覆盖 T-02 这类“后端已改、前端未同步”的回归。

## 6. 终审结论

- 阻断 0；上一轮 3 个阻断、9 个重要（含 I-08）、13 个一般的历史问题均已实质处理，其中 1 项重要（I-08）本轮闭环，2 项一般（N-08 金额口径、N-10 静默降级）仍未修，属可登记的技术债。
- 本轮新发现 1 个重要问题（T-01）：超期延长的房态扣减把“历史夜售满”当作拒绝条件，会在满房场景阻断合法离店；建议按第 2 节一行判定修复（历史日期跳过/钳制为 0）并补 API 级用例。
- 其余为一般项：前端校验未同步（T-02）、金额口径（T-03）、门店地址校验不一致（T-04）、静默降级（T-05）、文案（T-06）、测试有效性（T-07/T-08）、验收报告口径（T-09）。
- 放行建议：T-01 修复 + 对应用例通过后即可判定 P0 可验收；T-02 与 T-07 建议同批完成（成本低、直接影响验收与回归可信度）；T-03/T-04/T-05/T-06/T-09 可排入 P0 后清理。

本轮仅审计，未修改任何业务代码、测试或 CI 配置。
