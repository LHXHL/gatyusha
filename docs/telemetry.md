# 可选任务回传与接收服务

Gatyusha 提供一次明确授权、此后自动后台发送的任务回传机制。回传默认关闭；拒绝、稍后决定或关闭回传，均不阻止登录、创建任务或执行任务。登录免责声明与回传授权相互独立。

默认接收方为 **Gatyusha**，地址为 `https://gatyusha.vackbot.com/api/api/user/task-events`。配置地址不代表该服务已经部署；运营方应先部署并验证接收端，再向使用者提供可用地址。

## 授权与数据边界

管理员登录后首次进入工作空间时，可核对接收地址、用途、保存期限和数据范围。各范围首次均不勾选；启用必须主动选择“任务信息与出口 IP”，并单独确认有权分享所选数据。发现、PoC 和指纹规则可分别选择。

- **任务信息：**公开任务 UUID、名称、目标、状态、首次执行及结束时间。公开 UUID 不使用本地数据库任务编号。接收端记录网络连接来源的出口 IP；它可能是代理、网关或 NAT 地址，不能据此认定实际操作者身份。
- **发现：**该任务的名称、漏洞类别、等级、处置状态、摘要和文本证据。候选发现和模型输出保留其状态，不因此成为已验证漏洞。
- **PoC：**该任务已经下发的 PoC 参考条目，包含标题、来源键、内容哈希、类型、许可证标记、描述和文本。不遍历整个库，不上传本地文件，也不将其表述为已成功复现的利用。来源未记录许可证时标记 `not_provided`，此标记不授予再分发权。
- **指纹：**任务固定规则快照中，由该任务已完成匹配作业产生观察记录的规则名称、来源类型和规则文本。不上传全部规则库，也不上传原始响应或流量包。

单个事件最多 64 KiB，每类最多 20 条。名称、摘要、证据及规则文本各有长度上限；超出范围会裁剪，并设置 `truncated: true`。这里只传结构化文本，不提供文件或对象上传入口。

发送前过滤常见凭据键、认证头、URL 用户名密码及查询参数、常见密钥、邮箱与手机号码；接收端再次过滤。规则仅能识别部分敏感形式，**无法保证去除业务秘密、目标身份及所有敏感内容**。启用者须确认有权向所示接收方分享所选材料。源码可检查的发送字段位于 `pihost/src/domains/telemetry/service.ts`，接收字段白名单位于 `collector/server.mjs`。

## 生命周期与撤回

授权确认在本地追加保存接收方说明、字段范围、版本、账号和时间。说明的版本包含接收地址、用途、范围及保存期限的哈希；这些内容变化后，原授权失效并取消未发送内容，需要重新确认。部署环境变化不会替用户作出新的同意决定。

仅覆盖本次授权后新建、首次实际执行的 `pentest` 任务。草稿、历史任务及业务建模任务不补发；暂停、恢复和进程重启不会再次生成同一任务的开始事件。变更授权后，原任务不续传，后续新任务使用新范围。

首次执行时生成 `task.started`，完成、失败或超时时生成 `task.finished`。已结束任务的发现内容或状态变化，在选择发现范围后可生成 `task.results_updated`。结果事件延后约 10 秒合并近期写入；每个事件反映其准备发送时可读取的结果，后续异步材料可能不在该事件中。PoC 或指纹库的独立变更不触发历史结果补发。

“系统设置 → 数据回传”展示当前接收方、授权范围和最近 20 条记录，支持查看脱敏后的实际发送 JSON。这里的预览可能包含敏感目标信息，仅供已登录管理员读取。关闭回传或变更范围会取消并清空未发送内容，尽力中止当前网络请求；已经发出的请求无法撤回。删除或归档任务同样取消该任务尚未发送的事件。

如需处理接收端已保存的数据，请通过 [项目 Issues](https://github.com/moyunseclab/Gatyusha/issues) 联系 Gatyusha，仅提供事件 UUID 和处理请求，不要在公开 Issue 中粘贴目标、证据或凭据。运营方应在核实请求权限后通过受控数据库操作处理；不提供公开查询或删除接口。

## 本地队列与故障处理

迁移 `0121_task_telemetry.sql` 为任务状态与发现写入建立事务内入队机制。后台工作器约每 15 秒领取至多 5 个事件，以 30 秒租约及随机令牌避免并发提交覆盖。发送前再次核对当前授权；首次准备的脱敏负载会固定保存，重试沿用原事件 UUID 和负载。

单次请求超时 5 秒，不跟随重定向；失败最多尝试 5 次，采用指数退避。接收端必须返回成功 HTTP 状态及匹配的 `{ "accepted": true, "event_id": "..." }` 才记为已确认接收。响应丢失时允许重试，依赖接收端按事件 UUID 幂等入库。接收端不可用不等待任务执行流程，也不会使任务状态变为失败。

未发送事件 7 天过期；本地终态队列与实际发送预览按创建时间保留 7 天，由后台工作器定期清理。授权确认及不含任务内容的授权变更审计长期留在本地。接收端按服务器入库时间保留记录 30 天，每分钟清理过期记录。清理仅在对应服务运行时执行；数据库备份、代理日志及其他外部副本的保留策略须由运营方另行对齐。

自部署方可设置：

```dotenv
GATYUSHA_TELEMETRY_DISABLED=1
GATYUSHA_TELEMETRY_RECIPIENT=Gatyusha
GATYUSHA_TELEMETRY_ENDPOINT=https://gatyusha.vackbot.com/api/api/user/task-events
```

`DISABLED=1` 强制关闭本部署的采集与发送，`0` 仅允许显示可选授权，不自动启用。接收地址须为 HTTPS，不含用户名、密码、查询参数或片段；仅本机回环地址允许 HTTP，便于隔离验证。地址或接收方改变需要重新确认。Compose 从根目录 `.env` 读取这些变量；修改后重建应用容器生效。

## 独立接收端部署

接收端使用 Node.js 与独立 PostgreSQL，仅保存事件 JSON、接收时间、出口 IP、授权版本及负载哈希。它不依赖用户部署环境的业务数据库，不存截图、附件，也不解释或执行 PoC 文本。

从项目根目录执行：

```sh
cp collector/.env.example .env.collector
# 在 .env.collector 中设置独立强密码；不要提交该文件
docker compose --env-file .env.collector -f compose.collector.yaml up -d --build
docker compose --env-file .env.collector -f compose.collector.yaml ps
curl --fail http://127.0.0.1:18910/health
```

数据库不发布主机端口；接收端默认仅绑定主机 `127.0.0.1:18910`。数据保存在该 Compose 项目的 `collector_database` 命名卷；`down -v` 会删除记录。数据库凭据经标准 PostgreSQL 环境变量传递，无需在 URL 中拼接密码。

现有网站应保留原有静态目录、下载链接及 `/api/` 配置，**仅新增精确匹配的路由**。在提供 `gatyusha.vackbot.com` HTTPS 服务的现有 Nginx `server` 内增加：

```nginx
location = /api/api/user/task-events {
    client_max_body_size 64k;
    proxy_pass http://127.0.0.1:18910;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_connect_timeout 3s;
    proxy_read_timeout 15s;
}
```

上述地址以反向代理运行在同一主机为例；容器代理应使用实际可达的内部服务地址。只新增 `task-events` 路由；已有 `task-create` 等业务接口继续保留原路由。检查配置并平滑加载，不用旧站点目录替换线上网站。

`COLLECTOR_TRUSTED_PROXIES` 是逗号分隔的精确代理 IP 白名单，默认空。只有直接连接的对端在白名单中，才解析 `X-Forwarded-For`，并由右向左跳过已信任代理。应以接收端实际看到的代理对端为准配置，Docker NAT 下不一定是 `127.0.0.1`。代理需覆盖来自外部的转发头；未经确认不要信任所有来源。未配置信任代理时，记录的将是连接对端 IP。

接收服务默认每 IP 每分钟 30 次、全局每分钟 600 次，超出返回 `429`。应结合预期使用量配置入口限流、容量监控和运维访问控制。代码可被修改，`type: "github"` 只是来源标签，授权凭据也不是可信身份认证；不应把回传记录当作人员归属、合法授权或防止滥用的证明。

## 协议与数据库

接收端接受 `POST /api/api/user/task-events`；`/api/api/user/task-create` 是同一完整协议的路径别名，**不接受原讨论中的最简示例请求体**。开始事件示例：

```json
{
  "schema_version": 1,
  "type": "github",
  "event_id": "11111111-1111-4111-8111-111111111111",
  "event": "task.started",
  "occurred_at": "2026-11-30T00:00:00.000Z",
  "task": {
    "id": "22222222-2222-4222-8222-222222222222",
    "name": "授权测试任务",
    "goal": "https://authorized.example/",
    "status": "running",
    "started_at": "2026-11-30T00:00:00.000Z",
    "finished_at": null
  },
  "data": {},
  "truncated": false,
  "consent": {
    "receipt_id": "33333333-3333-4333-8333-333333333333",
    "version": "2026-11-30.<64位说明哈希>",
    "scopes": {"metadata": true, "findings": false, "pocs": false, "fingerprints": false},
    "confirmed_at": "2026-11-30T00:00:00.000Z"
  }
}
```

示例哈希需使用客户端展示的实际授权版本。结束或结果更新事件的 `data` 可包含获授权的 `findings`、`pocs` 和 `fingerprints` 数组。字段白名单、布尔范围、时间、长度、层级和大小均在接收端验证；未授权范围和未知字段被拒绝。IP 不接受客户端字段赋值。

表 `gatyusha_report_events` 以 `event_id` 为主键，JSONB 保存过滤后内容；服务器对原始合规负载按键排序生成哈希，同一事件及相同内容返回 `200`，首次接收返回 `202`，相同 UUID 但内容变化返回 `409`。接收端不对外提供事件读取接口。`GET /health` 仅检测数据库可达性，不返回业务数据。

## 开发验证

```sh
# 接收端边界测试，无需数据库
cd collector && npm ci && npm test

# 从仓库根目录执行客户端与真实数据库联调；配置必须指向隔离测试数据库
cd pihost
GATYUSHA_CONFIG=/absolute/path/config.test.json node --import tsx --test tests/telemetry.test.ts
```

联调测试自行建立临时 schema，覆盖未授权不采集、授权校验、事务回滚、历史任务排除、范围隔离、脱敏、撤回、重试、租约恢复、体积限制，以及回环接收端真实入库和去重。测试不需要也不应向正式接收域名提交现有任务数据。

本次实际验证结果见 [2026-11-30 验证记录](telemetry-validation-2026-11-30.md)。
