# P1 · S2/S3 终审报告（工程收尾 + 部署）

- 终审日期：2026-12-16
- 终审基线：`test/p1-s2s3` @ `58308de`（后端 `p1/s2s3-backend@11a4320`、前端 `p1/s2-frontend@d9b9640`；上一轮基线 `ce0459a`）
- 审计范围：上一轮 1 个重要项（SEC-01）与 7 个一般项（G-01~G-07）的闭环，以及新增 D4「门店行 `FOR SHARE`」
- 审计依据：`api-contract-v2.html`（含本轮 `conflict_total` 更新）、`README.md`、`docs/deployment.md`、`test-report/p1-s2s3-report.md`
- 审计方式：修复 diff 逐项对照、锁顺序与隔离级别推演、测试有效性阅读、部署配置静态审查
- 边界说明：本沙箱无 Docker/nginx，未构建镜像、未执行 `docker compose up`、未实跑备份恢复；部署结论仍为配置审查 + CI 门禁级证据，测试 50/50、18/18 未独立重跑

## 1. 终审结论

**放行。** 上一轮唯一的重要项 SEC-01 已实质闭环，7 个一般项全部关闭或降级为文档级残留；新增 D4 的锁设计正确，不会引入死锁或状态回退。

| 级别 | 数量 | 说明 |
| --- | --- | --- |
| 阻断 | 0 | 未发现数据损坏、越权、部署不可用或锁设计错误 |
| 重要 | 0 | SEC-01 关闭 |
| 一般 | 3 | 均为文档/加固级残留，不阻塞首发 |

## 2. 逐项闭环

| 项 | 结论 | 证据 |
| --- | --- | --- |
| **SEC-01 占位密钥** | 关闭 | `.env.example` 的 `JWT_SECRET` 改为空，compose 用 `${JWT_SECRET:?...}` 强制配置（[.env.example:16](file:///workspace/cc-shop-plan-cubog4ex/.env.example#L16)、[docker-compose.yml:47](file:///workspace/cc-shop-plan-cubog4ex/docker-compose.yml#L47)）；守卫改为“空值 / 白名单占位 / 含 `change-me`、`dev-only`”一律拒绝（[auth.js:4-26](file:///workspace/cc-shop-plan-cubog4ex/server/src/middleware/auth.js#L4-L26)）；新增用例覆盖 3 个占位值均 exit 1（[deploy-guards.test.js:24-35](file:///workspace/cc-shop-plan-cubog4ex/server/test/deploy-guards.test.js#L24-L35)）；CI 部署 job 生成随机密钥并同时断言“空值 + 占位值”都被拒绝（[ci.yml:74-79](file:///workspace/cc-shop-plan-cubog4ex/.github/workflows/ci.yml#L74-L79)、[:108-120](file:///workspace/cc-shop-plan-cubog4ex/.github/workflows/ci.yml#L108-L120)）。 |
| **G-05 `MIGRATE_RETRIES`** | 关闭 | 新增 `parseRetries`：仅接受正整数，非法值打印固定文案并 `exit 1`，不再静默 0 次（[migrate.js:7-19](file:///workspace/cc-shop-plan-cubog4ex/server/scripts/migrate.js#L7-L19)）；用例覆盖 `abc/0/-1/1.5`（[deploy-guards.test.js:37-45](file:///workspace/cc-shop-plan-cubog4ex/server/test/deploy-guards.test.js#L37-L45)）。 |
| **G-03 `conflict_total`** | 关闭 | 三处 409（门店停用、笼位停用、笼位删除）同时返回 `conflict_dates`（≤10）与未截断的 `conflict_total`（[admin.js:406-412](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L406-L412)、[:988-990](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L988-L990)、[:1037-1039](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L1037-L1039)）；前端 `conflictTotalOf` 优先取该字段、缺失回退数组长度（[boarding.js:170-198](file:///workspace/cc-shop-plan-cubog4ex/client/src/utils/boarding.js#L170-L198)）；契约 v2 已补该字段（`api-contract-v2.html` 413、428 行）；后端 3 条、前端 2 条断言覆盖 15 天截断场景。 |
| **G-04 D3 事务与 `FOR UPDATE`** | 关闭 | 整个 `PUT /admin/stores/:id` 移入 `withTransaction`，先 `SELECT * FROM stores ... FOR UPDATE` 再守卫、再更新，守卫读取使用同一 `tx`（[admin.js:371-425](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L371-L425)）。时间线：锁内首个一致性读发生在取得 X 锁之后，任何已提交预约必然可见；持 S 锁的在途预约会阻塞停用直至提交，随后被守卫计入。 |
| **D4 预约侧 `FOR SHARE`** | 关闭（设计正确） | 预约创建在事务内先按房型取 `store_id`，再 `SELECT ... FROM stores WHERE id=? FOR SHARE`，然后用该行 `status` 判定可预约（[boarding.js:231-250](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/boarding.js#L231-L250)）。锁顺序为「stores → 房型/库存」，与停用的「stores X 锁 → 只读查询簿」单资源串行，不形成环，无死锁；S/X 冲突保证两种交错只有「预约 200 + 停用 409」或「停用 200 + 预约 400」。两条用例分别用并发请求和独立连接持锁验证（[admin-stores.test.js:227-282](file:///workspace/cc-shop-plan-cubog4ex/server/test/admin-stores.test.js#L227-L282)、[:284-321](file:///workspace/cc-shop-plan-cubog4ex/server/test/admin-stores.test.js#L284-L321)），后者是真正的跨连接锁等待验证，非进程内伪并发。 |
| **G-07 D1 守卫用例** | 关闭 | 新增用例断言「离店日早于入住日」返回 400，且预约仍 `checked_in`、占用仍 `active`、`check_out_date` 未变、两晚房态数值不变（[boarding-inventory.test.js:259-297](file:///workspace/cc-shop-plan-cubog4ex/server/test/boarding-inventory.test.js#L259-L297)）。 |
| **G-02 CI 前端测试** | 关闭 | frontend job 增加 `npm run test --if-present` 后再构建（[ci.yml:63-64](file:///workspace/cc-shop-plan-cubog4ex/.github/workflows/ci.yml#L63-L64)）；`client/package.json` 已含 `test: vitest run`，18 个用例随合并生效。 |
| **G-01 非 root 与最小权限** | 关闭 | 前端运行层改 `nginxinc/nginx-unprivileged:1.27-alpine`（UID 101，监听 8080），compose 映射 `${WEB_PORT}:8080`（[client/Dockerfile:11-20](file:///workspace/cc-shop-plan-cubog4ex/client/Dockerfile#L11-L20)、[docker-compose.yml:84-88](file:///workspace/cc-shop-plan-cubog4ex/docker-compose.yml#L84-L88)、[nginx.conf:3-5](file:///workspace/cc-shop-plan-cubog4ex/deploy/nginx.conf#L3-L5)）；API 改用 MySQL 镜像初始化的本库应用账号 `cc_shop`（非 root），root 仅用于备份/恢复（[docker-compose.yml:20-25](file:///workspace/cc-shop-plan-cubog4ex/docker-compose.yml#L20-L25)、[:41-47](file:///workspace/cc-shop-plan-cubog4ex/docker-compose.yml#L41-L47)）；文档补充“不能是 root / 改密码需重建卷或手工授权”（[deployment.md:41](file:///workspace/cc-shop-plan-cubog4ex/docs/deployment.md#L41)、[:82](file:///workspace/cc-shop-plan-cubog4ex/docs/deployment.md#L82)、[:149](file:///workspace/cc-shop-plan-cubog4ex/docs/deployment.md#L149)）。 |
| **G-06 restore 安全** | 关闭 | 恢复前 `gzip -t` + 至少一条 `CREATE TABLE` 校验，校验失败即中止；随后自动生成 `pre-restore-*` 快照，快照失败即中止；结束提示回退路径（[restore.sh:20-48](file:///workspace/cc-shop-plan-cubog4ex/deploy/restore.sh#L20-L48)）；备份侧也补 `gzip -t`（[backup.sh:17-18](file:///workspace/cc-shop-plan-cubog4ex/deploy/backup.sh#L17-L18)）。 |

附带核对：测试总数 50（后端）/ 18（前端）与输入一致；`README`、`docs` 已同步 SEC-01、非 root 8080、`AC-DEP-01` 需先生成密钥；`db-config.js` 集中时区校验、库名白名单与连接池参数，迁移与运行时共用同一配置来源。

## 3. 一般问题（不阻塞放行）

| 编号 | 位置 | 问题 | 影响 | 建议 |
| --- | --- | --- | --- | --- |
| F-01 | [README.md:117](file:///workspace/cc-shop-plan-cubog4ex/README.md#L117) | 环境变量表仍写 `DB_USER` 默认 `root`，与 compose/部署文档的 `cc_shop` 不一致 | 照 README 填 compose 会触发 MySQL 镜像“`MYSQL_USER` 不能是 root”初始化失败 | 区分“本地开发（root）”与“容器部署（cc_shop）”，或直接对齐为 `cc_shop` 并注明本地可用 root |
| F-02 | [nginx.conf:15-76](file:///workspace/cc-shop-plan-cubog4ex/deploy/nginx.conf#L15-L76) | 安全响应头在 4 个 `location` 内重复声明，未提升到 server 级；未设置 CSP | 后续新增 location 容易漏头；缺少纵深防护 | 抽到 `server` 级（或 `include` 片段），按需补最小 CSP |
| F-03 | [backup.sh:13-15](file:///workspace/cc-shop-plan-cubog4ex/deploy/backup.sh#L13-L15)、[restore.sh:45-46](file:///workspace/cc-shop-plan-cubog4ex/deploy/restore.sh#L45-L46) | root 口令以 `-p"$MYSQL_ROOT_PASSWORD"` 传入 `sh -c`，容器内 `ps` 可见 | 能进容器者可直接读取口令；属加固项 | 改用 `MYSQL_PWD` 环境变量或 `/etc/mysql/conf.d` 凭据文件 |

## 4. 验证限制

- 镜像构建、`nginx -t`、`compose up` 健康转态、备份/恢复实跑仍未在本沙箱执行；上述部署结论为配置审查 + CI 门禁设计，首次部署仍需按 `docs/deployment.md` §12 走一遍 AC-DEP-01~13 并留档。
- 后端 50/50、前端 18/18 与主链路回归未独立重跑。

## 5. 放行建议

- **S2/S3 整体放行**：SEC-01、G-01~G-07 全部闭环，D4 锁设计经推演与跨连接用例验证，可进入首发。
- 首发后清理：F-01（文档对齐，5 分钟）→ F-03（口令传递方式）→ F-02（Nginx 头集中 + CSP，可随下次网关调整）。
- 对外提供服务前仍须：生成真实 `JWT_SECRET`/密码、在网关终结 TLS、改掉演示账号密码（文档 §10）。

本轮仅审计，未修改任何业务代码、配置、脚本或 CI。
