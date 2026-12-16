# P1 · S2/S3 代码审计报告（工程收尾 + 部署）

- 审计日期：2026-12-16
- 审计基线：`test/p1-s2s3` @ `ce0459a`（后端 `p1/s2s3-backend` @ `786103f`、前端 `p1/s2s3-frontend` @ `189f218`；上一基线 `8fd72f1`）
- 审计范围：S2 工程收尾（BE-09、BE-10、D1~D3、前端错误处理/地址校验/离店日期）与 S3 部署（Dockerfile、Nginx、Compose、备份恢复、冒烟、CI deploy job、部署文档）
- 审计依据：`next-stage-requirements.html`（E-01~E-04、OPS-01~09、AC-DEP-01~13）、`api-contract-v2.html`、`README.md`、`docs/deployment.md`、`test-report/p1-s2s3-report.md`
- 审计方式：修复 diff 逐项对照、契约条款比对、部署配置静态审查、脚本与 CI 逻辑核验、测试有效性阅读
- 边界说明：本沙箱无 Docker/nginx，未构建镜像、未执行 `docker compose up`、未跑冒烟；容器链路以配置审查 + CI deploy job 设计为证据，测试报告中的 45/45、16/16 未独立重跑。

## 1. 结论摘要

| 级别 | 数量 | 说明 |
| --- | --- | --- |
| 阻断 | 0 | 未发现会导致数据损坏、越权或部署不可用的缺陷 |
| 重要 | 1 | 示例配置中的占位 JWT 密钥可绕过生产守卫，按文档默认流程部署即暴露已知签名密钥 |
| 一般 | 7 | 容器运行加固、前端用例未入 CI、冲突日期截断提示不一致、停用守卫竞态等 |

**放行建议：S2 可放行；S3 建议先修 SEC-01（守卫拒绝占位密钥）再对外部署，其余一般项可随首发补丁处理。** 详见第 7 节。

## 2. S2 闭环核验

| 项 | 状态 | 证据 |
| --- | --- | --- |
| **BE-09 门店地址必填** | 关闭 | 新增 `normalizeAddress`：新增必填、`PUT` 显式传空串也 400、超 200 字符 400、`undefined` 保留原值（[admin.js:317-328](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L317-L328)、[:343](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L343)、[:379-380](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L379-L380)）；前端表单改 `el-form` 规则校验 + 保存按钮禁用 + “地址待补全”标记（[StoreManage.vue:34-49](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/admin/StoreManage.vue#L34-L49)）。用例覆盖缺地址/全空格/合法创建/超长四类。 |
| **BE-09 公开门店过滤** | 关闭 | 列表与详情统一追加 `address <> ''`，历史空地址门店不再出现在用户端且详情返回 404（[stores.js:23](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/stores.js#L23)、[:30-33](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/stores.js#L30-L33)、[:48-51](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/stores.js#L48-L51)）；用例落一条 `address=''` 脏数据后断言不返回。 |
| **BE-10 / D2 笼位冲突口径** | 关闭 | 入住/换笼 409 返回“该笼位在 `{第一冲突晚}` 已被占用，请更换笼位或调整日期”，只给单日、不带 `data`（[boarding.js:234-251](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/boarding.js#L234-L251)、[staffBoarding.js:275-281](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/staffBoarding.js#L275-L281)、[:316-324](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/staffBoarding.js#L316-L324)）。契约 v2 已同步为“只给第一冲突晚、不带 data；`conflict_dates` 仅用于停用/删除笼位与门店停用”（`api-contract-v2.html` 第 684~691、756~757 行），实现与契约一致，D2 不再是偏差。 |
| **D1 提前离店回补** | 关闭 | 新增 `releaseBookingInventoryRange`，只回补 `[实际离店日, 原离店日)`（[boarding.js:501-510](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/boarding.js#L501-L510)）；离店路由在同一事务内、笼位释放之后调用，且仅在 `actualDate < check_out_date` 时触发，超期路径不重复处理（[staffBoarding.js:366-371](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/staffBoarding.js#L366-L371)）。守卫齐备：状态必须 `checked_in`（[:343](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/staffBoarding.js#L343)）、不得早于入住日（[:344-346](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/staffBoarding.js#L344-L346)）、不得晚于今天（[:347-350](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/staffBoarding.js#L347-L350)）；回补沿用 `available_count < total_count` 钳制，不会把房态抬到超卖（[boarding.js:503-508](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/boarding.js#L503-L508)）。用例验证“离店后两晚房态回到原值 + 同区间可再次售出”。 |
| **D3 门店停用 409** | 关闭 | 停用前统计“待支付/已确认/在住且离店日晚于今天”的逐晚占用，>0 返回 409 + `data.conflict_dates`（最多 10）与“未来仍有 N 天预约”文案（[admin.js:400-410](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L400-L410)、[boarding.js:292-315](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/boarding.js#L292-L315)）；`app.js` 错误处理统一透出 `err.data`（[app.js:76](file:///workspace/cc-shop-plan-cubog4ex/server/src/app.js#L76)）；用例断言 15 晚预约 → 409、10 项日期、取消后可停用。 |
| **笼位停用/删除 409 带日期** | 关闭 | 以逐晚占用表为准返回未来占用日期（缺逐晚行时用活跃占用区间兜底），停用与删除均返回 `conflict_dates`（[boarding.js:256-282](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/boarding.js#L256-L282)、[admin.js:973-990](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L973-L990)、[:1025-1033](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L1025-L1033)）；前端以 `ElMessageBox` 展示“前 3 天 + 等 N 天”（[CageManage.vue:108-118](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/admin/CageManage.vue#L108-L118)）。 |
| **前端错误处理** | 关闭 | `listStoresForAdmin` 仅 404 回退公开列表，401/403/5xx/网络错误一律抛出并一次性 warn（[adminStores.js:33-53](file:///workspace/cc-shop-plan-cubog4ex/client/src/api/adminStores.js#L33-L53)）；门店列表失败文案改为“门店加载失败，请重试”。 |
| **前端离店日期** | 关闭 | 禁选区间抽为 `isActualCheckOutDisabled`（不早于入住日、不晚于今天），提交前 `validateActualCheckOut` 二次校验，预约未加载时全部禁用（[boarding.js:196-214](file:///workspace/cc-shop-plan-cubog4ex/client/src/utils/boarding.js#L196-L214)、[StaffBookingDetail.vue:231-234](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/staff/StaffBookingDetail.vue#L231-L234)）。 |

已确认的口径（非缺陷，建议验收时保留说明）：提前离店**不退还**未住晚房费，尾款仍按“房费总额 − 已付定金 + 超期加收”计算，仅回补房态（[README.md:33](file:///workspace/cc-shop-plan-cubog4ex/README.md#L33)）；离店弹窗预览与后端口径一致。

## 3. S3 部署核验

| 检查项 | 结论 | 证据 |
| --- | --- | --- |
| 后端镜像 | 通过：多阶段、`npm ci --omit=dev`、`USER node`、HEALTHCHECK 走 `/api/health`、CMD 先迁移后启动 | [Dockerfile:1-24](file:///workspace/cc-shop-plan-cubog4ex/server/Dockerfile#L1-L24)（`USER node` 在 [:19](file:///workspace/cc-shop-plan-cubog4ex/server/Dockerfile#L19)） |
| 前端镜像 | 基本通过：构建与运行分离，运行层仅 Nginx + `dist`；**运行层仍以 root 启动**（见 G-01） | [client/Dockerfile:1-18](file:///workspace/cc-shop-plan-cubog4ex/client/Dockerfile#L1-L18) |
| 端口暴露 | 通过：仅 `web` 映射 `${WEB_PORT}:80`，api/mysql 无宿主端口 | [docker-compose.yml:71-72](file:///workspace/cc-shop-plan-cubog4ex/docker-compose.yml#L71-L72) |
| 健康检查与依赖 | 通过：mysql（mysqladmin）→ api（含 DB ping 的 `/api/health`）→ web（`/healthz`），均 `condition: service_healthy`，均有 `start_period`/重试次数 | [docker-compose.yml:22-33](file:///workspace/cc-shop-plan-cubog4ex/docker-compose.yml#L22-L33)、[:52-61](file:///workspace/cc-shop-plan-cubog4ex/docker-compose.yml#L52-L61)、[:76-82](file:///workspace/cc-shop-plan-cubog4ex/docker-compose.yml#L76-L82) |
| 迁移重试与退出码 | 通过：`MIGRATE_RETRIES`×`DELAY` 重试，耗尽打印固定文案并 `exit 1`，成功 `exit 0` 后才启动 API；守护用例以不可达端口验证 2 次失败后退出 | [migrate.js:1-31](file:///workspace/cc-shop-plan-cubog4ex/server/scripts/migrate.js#L1-L31)、[deploy-guards.test.js:24-35](file:///workspace/cc-shop-plan-cubog4ex/server/test/deploy-guards.test.js#L24-L35) |
| Nginx SPA 回退 | 通过：`try_files $uri $uri/ /index.html`，`/assets/` 缺失直接 404 不回落，`/` 与 `index.html` `no-store` | [nginx.conf:66-76](file:///workspace/cc-shop-plan-cubog4ex/deploy/nginx.conf#L66-L76)、[:46-55](file:///workspace/cc-shop-plan-cubog4ex/deploy/nginx.conf#L46-L55) |
| Nginx `/api` 反代 | 通过：`location /api/` + `proxy_pass http://api:3000`（保留前缀）、`no-store`、超时与转发头、`gzip_proxied any`；API 404 保持 JSON 不被回退 | [nginx.conf:28-44](file:///workspace/cc-shop-plan-cubog4ex/deploy/nginx.conf#L28-L44)、[ci.yml:100-104](file:///workspace/cc-shop-plan-cubog4ex/.github/workflows/ci.yml#L100-L104) |
| 安全响应头 | 通过（分 location 重复下发）：`X-Content-Type-Options`/`X-Frame-Options`/`Referrer-Policy`、`server_tokens off` | [nginx.conf:1-19](file:///workspace/cc-shop-plan-cubog4ex/deploy/nginx.conf#L1-L19) |
| 备份/恢复 | 通过：`mysqldump --single-transaction --routines --events` + gzip，`pipefail`；恢复需 `--yes`，完成后重启 api 并提示冒烟 | [backup.sh:1-18](file:///workspace/cc-shop-plan-cubog4ex/deploy/backup.sh#L1-L18)、[restore.sh:1-30](file:///workspace/cc-shop-plan-cubog4ex/deploy/restore.sh#L1-L30) |
| 冒烟脚本 | 通过：healthz / API 结构含 `price_cents` / 深链 HTML / 资产 immutable / gzip 五项断言，FAIL 计数非零退出 | [smoke.sh:1-70](file:///workspace/cc-shop-plan-cubog4ex/deploy/smoke.sh#L1-L70) |
| CI deploy job | 通过：`compose config -q` → 构建 → `up -d` → 轮询三容器 healthy（最多 3 分钟）→ 冒烟 + API 404 + 缺 JWT 守卫 → 失败收集日志、始终清理 | [ci.yml:64-125](file:///workspace/cc-shop-plan-cubog4ex/.github/workflows/ci.yml#L64-L125) |
| 部署文档 | 通过：变量/端口矩阵、首次部署、升级、回滚 R1~R3、故障表、安全基线、AC-DEP 对照齐全 | [deployment.md:1-204](file:///workspace/cc-shop-plan-cubog4ex/docs/deployment.md#L1-L204) |

## 4. 重要问题

### SEC-01 示例配置的占位 JWT 密钥可通过生产守卫

- 级别：重要（安全；AC-DEP-08 覆盖不足）
- 位置：
  - [.env.example:16](file:///workspace/cc-shop-plan-cubog4ex/.env.example#L16) `JWT_SECRET=dev-only-change-me-please-replace`
  - [auth.js:9-12](file:///workspace/cc-shop-plan-cubog4ex/server/src/middleware/auth.js#L9-L12) 只拒绝“空值或 `DEFAULT_SECRET='dev-secret'`”
  - [docker-compose.yml:44](file:///workspace/cc-shop-plan-cubog4ex/docker-compose.yml#L44) `JWT_SECRET: ${JWT_SECRET:-}`
  - [ci.yml:72-75](file:///workspace/cc-shop-plan-cubog4ex/.github/workflows/ci.yml#L72-L75) CI 直接用 `.env.example` 生成 `.env` 并能起站，反证该占位值未被守卫拦截
- 现状：文档 §4 要求 `sed` 替换密钥，但只要漏掉这一步（或只改了数据库密码），`cp .env.example .env && docker compose up -d` 会以**仓库内公开的固定密钥**启动生产 API。AC-DEP-08 只验证“清空后退出”，因此该路径不会被 CI 发现。
- 影响：任何拿到仓库的人都能用该固定密钥签发 `role=admin` 的 JWT，直接调用管理端接口；结合默认演示账号可完整接管后台。该风险与“演示密码不得对外”同级，属于部署默认值不安全。
- 建议修复（任一）：
  1. 守卫改为拒绝已知占位值集合（`dev-only-change-me-please-replace`、含 `change-me`/`dev-only` 的密钥），并在启动文案中给出生成命令；
  2. 或 `.env.example` 的 `JWT_SECRET` 留空、compose 用 `${JWT_SECRET:?必须配置 JWT_SECRET}`，让缺失直接失败；
  3. 部署守卫用例补一条“占位密钥 → 非零退出”，CI deploy job 同步断言。

## 5. 一般问题

| 编号 | 位置 | 问题 | 影响 | 建议 |
| --- | --- | --- | --- | --- |
| G-01 | [client/Dockerfile:11-18](file:///workspace/cc-shop-plan-cubog4ex/client/Dockerfile#L11-L18)、[docker-compose.yml](file:///workspace/cc-shop-plan-cubog4ex/docker-compose.yml)、[:42](file:///workspace/cc-shop-plan-cubog4ex/docker-compose.yml#L42) | 前端运行镜像未切换非 root（Nginx master 为 root）；compose 未设 `cap_drop`/`read_only`/`pids_limit`；API 默认以 MySQL root 连库 | 后端镜像已满足“非 root”，Web 侧仍以 root 运行，纵深防御不足；应用账号权限过大 | 改用 `nginx-unprivileged` 或 `listen 8080` + `USER nginx`；compose 增 `cap_drop: [ALL]`、`read_only` + tmpfs；为应用建最小权限账号 |
| G-02 | [ci.yml:48-62](file:///workspace/cc-shop-plan-cubog4ex/.github/workflows/ci.yml#L48-L62) | 新增的 16 个前端用例（`client/test/*.spec.js`、`npm test`）未接入 CI，frontend job 只跑 `npm run build` | 前端日期守卫、409 文案、地址校验等回归无门禁，测试报告中的 16/16 无法在 CI 复现 | frontend job 增加一步 `npm test`（若需浏览器环境则显式声明 jsdom） |
| G-03 | [boarding.js:256-282](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/boarding.js#L256-L282)、[boarding.js:172-190](file:///workspace/cc-shop-plan-cubog4ex/client/src/utils/boarding.js#L172-L190) | `conflict_dates` 被后端截断为最多 10 项，前端用数组长度推算总天数 | 15 天占用时弹窗显示“等 10 天”，与同屏后端文案“仍有 15 天”矛盾 | 后端额外返回 `conflict_total`，前端优先使用该值 |
| G-04 | [admin.js:399-419](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L399-L419) | 门店停用守卫为“先查后写”且不在事务内，检查与 `UPDATE stores` 之间可插入新预约 | 极端并发下仍可能停用出带未来预约的门店，与 D3 语义不符 | 将守卫与更新放入同一 `withTransaction`，或更新后再校验并回滚 |
| G-05 | [migrate.js:7-9](file:///workspace/cc-shop-plan-cubog4ex/server/scripts/migrate.js#L7-L9) | `MIGRATE_RETRIES` 非数字时 `Number(...)=NaN`，循环不执行，脚本以 0 退出（未迁移也未报错） | 编排变量配错时容器先“成功”再在 API 启动阶段失败，日志指向不直观 | 解析后校验正整数，非法值回退默认并打印 warn |
| G-06 | [restore.sh:21-26](file:///workspace/cc-shop-plan-cubog4ex/deploy/restore.sh#L21-L26) | 恢复前不自动生成当前库快照，也不校验 dump 完整性与版本兼容 | 恢复一个损坏/错误备份会覆盖现有数据且无法回退 | 恢复前自动 `backup.sh` 生成 `pre-restore-*`；`gunzip -t` 校验后再导入 |
| G-07 | [boarding-inventory.test.js:215-250](file:///workspace/cc-shop-plan-cubog4ex/server/test/boarding-inventory.test.js#L215-L250) | D1 只覆盖正常提前离店；“离店日早于入住日 → 400”守卫只有前端用例，无服务端断言 | 后端守卫被误删时 CI 不会失败（前端可绕过直调接口） | 补一条 `actualCheckOutDate < check_in_date` 返回 400 且房态/占用不变的用例 |

## 6. 验证局限

- 本沙箱无 Docker 与 nginx：镜像构建、`nginx -t`、`compose up`、健康转 healthy、备份/恢复实跑均未执行；上述部署结论来自配置审查与 CI job 设计，属“静态 + 门禁配置”级证据。
- CI deploy job 的实跑结果（是否已绿）未在本轮输入中提供；建议合并前确认该 job 通过，并保留首次部署的 AC-DEP-01~13 演练记录。
- 后端 45/45、前端 16/16、主链路回归未独立重跑。

## 7. 放行建议

- **S2：可放行。** BE-09（必填 + 公开过滤）、BE-10/D2（单日冲突文案、契约已同步）、D1（同事务回补 + 三重守卫 + 钳制）、D3（409 + `conflict_dates`）均闭环且有正反用例；前端错误处理、地址校验、离店日期守卫与后端一致。
- **S3：修 SEC-01 后放行。** 其余部署要件（仅 web 对外、健康检查依赖链、迁移重试与退出码、SPA 回退、`/api` 反代、备份恢复、冒烟、CI deploy job、文档）均符合要求。
- 首发补丁建议顺序：SEC-01（守卫/示例值）→ G-02（前端用例进 CI，一行改动）→ G-01（Web 非 root + 运行加固）→ G-03/G-05/G-06 → G-04/G-07。
- 对外提供公网访问前，需完成：替换全部示例密码与密钥、在网关终结 TLS、按文档 §10 修改演示账号密码。

本轮仅审计，未修改任何业务代码、配置、脚本或 CI。
