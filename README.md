<p align="center"><img src="web/public/brand/logo.svg" alt="Gatyusha" width="520" /></p>

# Gatyusha

Gatyusha 是可自行部署的自主安全测试工作台。通过自然语言组织任务，把业务建模、Agent 规划与执行、浏览器、流量、资产、漏洞证据和报告放在同一个工作流程中。

Gatyusha 负责任务编排、权限控制和业务状态；Pi SDK 负责单个 Agent 会话中的模型与工具循环。项目面向全新安装，不兼容其他产品的配置、数据库和浏览器登录状态。

## 功能

- 自然语言对话与任务派遣；目标拆解、Planner / Worker 协作、执行路径、暂停恢复及超时收尾。
- 业务建模、身份场景与模型版本；后台建模结果供测试任务使用。
- 浏览器、HTTP/HTTPS 流量、交互命令、工作文件、资产关系、发现、证据、报告及复测。
- LLM、Agent、MCP、Skill 和工具配置；拦截规则、资产范围、审批与执行审计。
- 批量任务、网络通道、通知、Trace、日志、归档及存储管理。

ScopeSentry、重型逆向工具链、外部白盒分析服务、PoC 和指纹数据由用户选择接入。基础部署不包含这些服务、数据和重型工具，缺少扩展不影响核心平台启动。

近期更新：独立建模准入、任务资源明细与手动清理、持久化报告作业、任务概览和通用流程分析。见 [更新与验收记录](docs/update-2026-11-16.md)。

## Docker Compose 安装

首版部署基线为 Linux x86_64、Docker Engine 与 Docker Compose v2。首次构建需要访问 npm、Debian、Go 模块和浏览器下载源；运行时需要访问配置的模型接口与授权目标。

```sh
cp .env.example .env
# 编辑 .env，为 POSTGRES_PASSWORD 填写自己的数据库密码。
docker compose up -d --build
docker compose ps
docker compose logs -f gatyusha
```

默认访问 http://127.0.0.1:18887 。远程服务器可使用反向代理，或按实际访问需求修改 `.env` 的 `GATYUSHA_BIND`。无需对外暴露数据库。

1. 在页面创建管理员账号和密码。
2. 在 LLM 页面配置模型接口、API Key，测试连接并激活。
3. 检查 Agent 授权，创建一个明确授权的测试任务。
4. 按需到“可选扩展”查看状态、配置服务或导入数据。

页面内置离线使用说明，文档源文件在 [docs/user-guide](docs/user-guide/quickstart.md)。健康检查仅代表基础服务就绪，不代表模型、目标和扩展均已连通。

## 可选扩展

| 扩展 | 接入方式 |
| --- | --- |
| ScopeSentry | 在资产同步页面配置自有服务地址与凭据 |
| 白盒代码分析 | 在逆向与代码分析页面配置独立服务，启用索引与审计 |
| REA | 配置 MCP 服务并安装相应 Skill；各后端按实际需要安装 |
| 本地逆向组件 | 选择扩展镜像及组件，见 [扩展部署](docs/extensions.md) |
| PoC | 页面导入 Gatyusha 来源包或手动录入，保持来源与版本；知识库不自动执行模板 |
| 指纹 | 先安装匹配引擎，再导入自己的规则；管理界面可在引擎未安装时导入规则 |

安装扩展不等于授予所有 Agent 权限。服务配置、实际可用性和 Agent 授权共同决定工具装配。

## 数据、更新与备份

Compose 使用 `database` 与 `runtime` 两个命名卷。运行配置、管理员签名密钥、模型资源、Skill、会话、工作文件、流量、证据和归档均保存在运行卷中。

```sh
# 保留卷并更新应用镜像；数据库迁移由应用启动执行。
docker compose build gatyusha
docker compose up -d gatyusha
# 一致性备份：短暂停止应用，并同时备份数据库和运行文件。
sh scripts/backup.sh ./backups
```

普通停止使用 `docker compose down`，保留卷；`down -v` 会删除持久化数据。恢复到独立实例的流程见 [备份恢复](docs/backup.md)。

## 网络通道

通道、连接器和多跳路由功能保留。常规 HTTP 测试使用基础 Compose；Linux 跳板命令/浏览器需要额外 namespace 权限，使用：

```sh
docker compose -f compose.yaml -f compose.network.yaml up -d --build
```

在页面建立通道，下载连接器到用户选定的中转机运行。连接器通过应用 HTTP 入口建立认证转发；内部控制端口不需要发布。服务端地址必须能从连接器访问，默认仅本机绑定时需调整 GATYUSHA_BIND 或使用适配 CONNECT 的入口，见 [网络说明](docs/user-guide/network.md)。

## 开发与测试

源码分为 `pihost/`（TypeScript API 与任务宿主）和 `web/`（Next.js 静态前端），数据库迁移在 `pihost/migrations/`。运行环境为 Node.js 22.19.0 或以上。

```sh
cd pihost
npm ci
GATYUSHA_CONFIG=/absolute/path/config.dev.json npm run dev
# 另一终端
cd web
npm ci
GATYUSHA_API_URL=http://127.0.0.1:18887 npm run dev
```

配置结构见 [后端说明](pihost/README.md)。完整隔离验收可执行：

```sh
docker compose -f compose.acceptance.yaml up --build --abort-on-container-exit --exit-code-from tests
docker compose -f compose.acceptance.yaml down
```

每个测试文件使用独立进程、临时数据库与配置，报告位于 `artifacts/acceptance/`。测试所需 Linux TUN/namespace 权限仅作用于验收容器。真实模型与重型工具链需另行配置，见 [测试说明](pihost/docs/reference-tests.md) 和 [验收记录](docs/validation.md)。

## 贡献与来源

见 [贡献说明](CONTRIBUTING.md) 和 [第三方来源](THIRD_PARTY_NOTICES.md)。项目级开源许可证尚待维护者确定；第三方许可原文分别保留，不能用项目更名替换第三方作者信息。

仅在明确授权的目标和环境中开展安全测试。
