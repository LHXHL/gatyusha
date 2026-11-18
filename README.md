<p align="center">
  <img src="web/public/brand/logo-source.png" alt="Gatyusha" width="420" />
</p>

<h1 align="center">Gatyusha</h1>

<p align="center"><strong>面向授权安全测试的多智能体协同系统</strong></p>
<p align="center">以业务模型组织上下文，以探索图管理验证过程，以原始证据支撑安全结论。</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-AGPLv3-176B47?style=flat-square" alt="License: AGPLv3" /></a>
  <a href="#快速开始"><img src="https://img.shields.io/badge/Deploy-Docker_Compose-2463A6?style=flat-square" alt="Deploy: Docker Compose" /></a>
  <a href="docs/user-guide/quickstart.md"><img src="https://img.shields.io/badge/Mode-Self--hosted-475569?style=flat-square" alt="Mode: Self-hosted" /></a>
</p>

<p align="center">
  <a href="#项目概述">概述</a> ·
  <a href="#系统架构">架构</a> ·
  <a href="#核心能力">能力</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#文档导航">文档</a> ·
  <a href="CONTRIBUTING.md">参与贡献</a>
</p>

---

## 项目概述

Gatyusha 将业务建模、测试规划、工具执行、证据管理与报告生成整合为可自行部署的安全研究工作空间。用户通过自然语言或结构化任务定义目标、身份、范围与约束，系统组织多个 Agent 迭代提出假设、执行验证并保存结果，研究人员可在过程中检查执行路径、补充信息或暂停任务。

系统围绕三个核心对象组织：**任务**定义研究目标与执行边界，**探索图**关联目标、意图、事实与发现，**证据**连接实际操作、原始结果和最终报告。这一组织方式支持 Web / API 安全测试、业务逻辑分析、源码审计及漏洞复测，也为研究任务规划、工具使用和证据约束提供工程载体。

### 设计原则

- **以业务语义组织测试。** 从入口、接口、身份和业务流程建立上下文，结合当前状态与已有发现持续调整验证方向。
- **以可观察过程支撑推理。** 将规划、工具调用、执行结果和状态变化写入任务记录，使研究过程可以检查、追踪和恢复。
- **以证据约束结论。** 区分线索、假设、已观察事实和已验证影响；报告读取已有证据，保留未覆盖范围及待补证项。
- **以显式策略控制执行。** 分别管理资产范围、工具规则、人工审批和 Agent 授权；实际行为由部署配置与运行策略共同决定。
- **以模块边界支持扩展。** 通过 MCP、Skill、服务接口和数据导入接入外部能力，基础平台与可选工具、知识数据分别部署。

## 系统架构

```mermaid
flowchart TB
    U["研究人员 · 自然语言 / 结构化任务"] --> W["Web 工作空间"]
    W --> C["任务控制 · 范围与策略 · 生命周期"]
    C --> P["规划与协调"]
    C --> M["业务建模 · 身份 / 接口 / 流程"]
    M --> P
    P --> E["Worker 执行"]
    E --> G["工具门控 · 规则 / 审批 / 角色授权"]
    G --> T["浏览器 · HTTP · 命令 · MCP / Skill"]
    T --> K["探索图 · 事实 · 流量与文件证据"]
    K --> P
    K --> R["报告作业 · 质量检查 · 正文版本"]
    K --> V["执行路径 · Trace · 用量与归档"]
    R --> W
    V --> W
```

| 子系统 | 职责 | 代码入口 |
| --- | --- | --- |
| 任务编排 | 调度、规划与执行协作、暂停恢复、截止收尾、批量任务 | [`domains/tasks`](pihost/src/domains/tasks) |
| 业务建模 | 建模任务、草稿与交付版本，向测试任务提供业务上下文 | [`domains/modeling`](pihost/src/domains/modeling) |
| 工具与策略 | 工具装配、执行门控、拦截规则与审批 | [`domains/tools`](pihost/src/domains/tools) · [`domains/intercept`](pihost/src/domains/intercept) |
| 探索与证据 | 探索图、发现登记、证据关联、报告队列与版本 | [`domains/exploration`](pihost/src/domains/exploration) · [`domains/findings`](pihost/src/domains/findings) |
| 运行观测与存储 | 事件、用量、原始模型记录、工作空间、冷存储与归档 | [`domains/observability`](pihost/src/domains/observability) · [`storage`](pihost/src/storage) |
| 交互与扩展 | Web 界面、API、MCP、Skill 与可选服务接入 | [`web/src`](web/src) · [`api`](pihost/src/api) · [`extensions`](extensions) |

普通测试任务、业务建模和报告整理具有各自的准入与生命周期管理。后台建模不占普通任务槽位；报告整理通过独立的持久化作业处理已有证据。三者的并发数量、模型请求和资源占用需结合实际部署评估。

## 核心能力

| 能力 | 实现与交付 |
| --- | --- |
| **多智能体协作** | 主 Agent 接收补充信息，Planner 组织探索方向，Worker 领取意图并执行验证；支持任务模板、批量调度、暂停与恢复。 |
| **业务与身份建模** | 管理系统入口、接口和身份场景，保存草稿与交付版本；建模与测试并行推进。 |
| **Web / API 验证** | 浏览器工作空间、HTTP/HTTPS 请求与流量回溯、命令执行和工作文件协同，关联任务中的实际操作与结果。 |
| **探索图与过程追踪** | 关联目标、意图、事实、发现及执行记录，提供路径图、Trace、模型原始记录和用量观察。 |
| **证据与报告** | 保存原始证据和绑定流量；持久化报告作业支持重试、取消、恢复、质量检查与正文版本，保护人工修改。 |
| **执行策略与审批** | 管理任务范围、资产规则、工具拦截及人工审批；Skill 与 MCP 按 Agent 授权，工具装配检查可用性。 |
| **知识与分析扩展** | 接入 PoC、指纹、外部白盒和逆向分析；内置通用测试方法及离线辅助脚本，支持用户维护 Skill。 |
| **部署与数据管理** | Docker Compose、自定义管理员、数据库迁移、备份恢复、任务归档、资源明细与预览式手动清理。 |

PoC 匹配和离线候选生成提供验证线索；漏洞登记及影响判断仍需实际执行与证据支持。报告质量检查约束结构、来源与表述一致性，不能替代事实复核。

## 快速开始

### 环境准备

- Linux x86_64，Docker Engine 与 Docker Compose v2。
- 构建时可访问 npm、Debian、Go 模块及浏览器下载源。
- 运行时配置可用的模型接口，并确保容器能够访问已授权的测试目标。

### 部署

```sh
git clone https://github.com/Gach0ng/Gatyusha.git
cd Gatyusha
cp .env.example .env
```

编辑 `.env`，填写独立的数据库密码，然后构建并启动：

```dotenv
POSTGRES_PASSWORD=replace-with-a-unique-strong-password
GATYUSHA_BIND=127.0.0.1
GATYUSHA_PORT=18887
```

```sh
docker compose up -d --build
docker compose ps
```

打开 [http://127.0.0.1:18887](http://127.0.0.1:18887)，创建管理员账号，在 **LLM** 页面配置模型接口并激活。

默认仅绑定本机地址。远程使用时配置访问入口、TLS 与访问控制；数据库无需发布主机端口。启动问题可查看 `docker compose logs -f gatyusha`，或参考 [故障排查](docs/user-guide/troubleshooting.md)。

### 创建第一个任务

1. 填写目标系统入口、测试目标、身份条件、允许范围与限制。
2. 检查 Agent 配置、工具权限和执行策略，确认模型及目标可达。
3. 启动任务，在概览、执行路径、任务对话和业务建模中观察进展。
4. 检查发现对应的原始证据、报告与未覆盖范围，按需补证或复测。

完整操作说明见 [快速入门](docs/user-guide/quickstart.md) 和 [任务管理](docs/user-guide/tasks.md)。应用内的帮助入口提供同一套离线文档。

## 扩展与集成

基础部署包含任务、业务建模、浏览器、流量、证据和报告工作流程。以下能力可按研究需求接入：

| 扩展 | 接入方式 | 文档 |
| --- | --- | --- |
| MCP 与 Skill | 注册 MCP 服务、安装或编辑 Skill，并配置角色授权 | [MCP](docs/user-guide/mcp.md) · [Skill](docs/user-guide/skills.md) |
| ScopeSentry | 配置自有服务地址与凭据，同步公司及资产 | [扩展部署](docs/extensions.md#scopesentry) |
| 外部白盒分析 | 接入兼容服务，配置代码索引与审计 | [白盒服务](docs/extensions.md#白盒服务) |
| 逆向与协议分析 | 按需构建分析镜像，安装 REA、Ghidra、JADX 等组件 | [分析工具链](docs/extensions.md#rea-与本地组件) |
| PoC 与指纹 | 导入有来源记录的数据，按需安装指纹引擎 | [PoC](docs/user-guide/pocs.md) · [指纹](docs/user-guide/fingerprints.md) |
| 网络通道 | 通过连接器接入中转网络，配置多跳路由 | [网络通道](docs/user-guide/network.md) |

外部服务、重型分析组件和完整 PoC / 指纹数据不随基础平台默认启用。Linux 跳板命令与浏览器所需的额外权限由 `compose.network.yaml` 显式配置，部署方式见对应文档。

## 开发与验证

前端使用 TypeScript、React 与 Next.js；服务端使用 TypeScript，结构化业务数据存储于 PostgreSQL，流量与文件资源由对应存储模块管理。网络连接器和指纹适配引擎采用独立 Go 模块。

```text
Gatyusha/
├── web/                 # Web 工作空间与静态构建
├── pihost/
│   ├── src/             # API、任务宿主与领域服务
│   ├── migrations/      # 有序数据库迁移
│   ├── builtin-skills/  # 内置方法与辅助工具
│   ├── tests/           # 行为回归与集成测试
│   ├── network-runtime/ # 网络连接器与通道
│   └── fingerprint-engine/ # 可选指纹适配引擎
├── extensions/          # 可选扩展与 Skill
├── docs/                # 使用、部署与机制文档
├── docker/              # 容器入口与健康检查
└── scripts/             # 备份、恢复等运维工具
```

本地开发要求 Node.js ≥ 22.19.0，并准备独立的 PostgreSQL、配置文件和数据目录。配置结构见 [后端开发说明](pihost/README.md)。

```sh
# 后端
cd pihost
npm ci
npm run typecheck
GATYUSHA_CONFIG=/absolute/path/config.dev.json npm run dev
```

```sh
# 在另一终端启动前端，从仓库根目录执行
cd web
npm ci
GATYUSHA_API_URL=http://127.0.0.1:18887 npm run dev
```

隔离验收使用单独的数据库和临时配置：

```sh
docker compose -f compose.acceptance.yaml up --build --abort-on-container-exit --exit-code-from tests
docker compose -f compose.acceptance.yaml down
```

测试报告保存在 `artifacts/acceptance/`。真实模型及完整分析工具链需要单独配置，测试步骤与边界见 [测试说明](pihost/docs/reference-tests.md)。已执行的验证范围按日期保存在 [首版验收](docs/validation.md) 与 [近期更新验收](docs/update-2026-11-16.md)，不应将固定环境的测试结果视为通用效果或性能承诺。

## 运维与数据

数据库与运行资源分别保存于 Compose 的 `database`、`runtime` 命名卷。更新前执行一致性备份，再保留卷重建应用：

```sh
sh scripts/backup.sh ./backups
git pull --ff-only
docker compose build gatyusha
docker compose up -d gatyusha
```

数据库迁移由服务启动时执行。普通停止使用 `docker compose down`；`down -v` 会删除持久化卷。恢复流程见 [备份恢复](docs/backup.md)。任务资源清理先预览再执行，保留证据、报告及共享引用，见 [资源清理](docs/task-resource-cleanup.md)。

## 文档导航

| 主题 | 入口 |
| --- | --- |
| 入门与操作 | [快速入门](docs/user-guide/quickstart.md) · [工作空间](docs/user-guide/workspace.md) · [任务](docs/user-guide/tasks.md) |
| 模型与执行 | [LLM 配置](docs/user-guide/llm.md) · [Agent](docs/user-guide/agents.md) · [业务建模](docs/user-guide/modeling.md) |
| 证据与报告 | [流量](docs/user-guide/traffic.md) · [发现](docs/user-guide/findings.md) · [报告作业](docs/report-jobs-and-overview.md) |
| 工程与部署 | [后端说明](pihost/README.md) · [可选扩展](docs/extensions.md) · [备份恢复](docs/backup.md) |
| 验证与变更 | [测试方法](pihost/docs/reference-tests.md) · [验收记录](docs/validation.md) · [更新记录](docs/update-2026-11-16.md) |

## 参与贡献

欢迎提交可复现的问题、功能提案、代码改进和文档修正。报告问题时请提供版本、部署方式、复现步骤、预期行为与脱敏日志；涉及执行权限、生命周期或持久化的变更应附行为回归结果。

开始前阅读 [贡献指南](CONTRIBUTING.md)，通过 [Issues](https://github.com/Gach0ng/Gatyusha/issues) 反馈问题，通过 [Pull Requests](https://github.com/Gach0ng/Gatyusha/pulls) 提交变更。

## 许可证

Copyright © 2026 Gatyusha contributors.

Gatyusha 的原创代码采用 **GNU Affero General Public License v3.0（AGPL-3.0-only）**，完整条款见 [LICENSE](LICENSE)。修改版本经网络向用户提供交互服务时，须遵守 AGPLv3 第 13 条关于提供对应源代码的要求。

第三方组件及衍生内容保留各自的版权和许可，详见 [第三方声明](THIRD_PARTY_NOTICES.md)。本项目按许可证规定以现状提供，不附带担保。

仅在已取得明确授权的系统与环境中开展安全测试。
