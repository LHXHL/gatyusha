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

Gatyusha 是面向授权安全测试的多智能体协同系统，将业务建模、假设规划、工具执行与证据分析组织为连续的研究过程。系统接受自然语言或结构化任务描述，在明确的身份条件、资产范围和执行约束下开展迭代验证，并保存可供检查与复核的过程记录。

系统以**任务**界定目标与边界，以**探索图**表示目标、意图、事实和发现之间的关系，以**证据**连接实际操作与研究结论。其应用范围包括 Web / API 安全测试、业务逻辑分析、源码审计和漏洞复测，也可用于考察多智能体规划、工具使用及证据约束在实际安全任务中的作用。

### 设计原则

Gatyusha 的设计强调业务语义、过程可观察性与结论可验证性。业务模型为规划提供接口、身份与流程上下文；持久化状态记录规划决策、工具调用及执行结果；证据管理区分待验证假设、已观察事实与已确认影响。资产规则、工具门控和角色授权构成执行约束，MCP、Skill 与服务接口提供模块化扩展机制。

## 系统架构

<p align="center">
  <img src="docs/assets/architecture.svg" alt="Gatyusha 架构：研究交互、协同编排和受控执行，共享探索状态与证据基座" width="900" />
</p>

架构由研究交互、协同编排、受控执行三个职责域，以及共享的状态与证据基座构成。图中表示职责之间的逻辑关系，具体模块按领域服务组织于同一应用中。

**研究交互**承载任务定义、范围配置与过程检查；**协同编排**结合业务模型与探索状态组织验证方向，协调规划、执行及任务生命周期；**受控执行**负责工具装配、策略检查与实际操作，将结果写回状态与证据基座。相应入口为 [Web 工作空间](web/src)、[任务编排](pihost/src/domains/tasks)、[业务建模](pihost/src/domains/modeling) 和 [工具门控](pihost/src/domains/tools)。

**状态与证据基座**保存探索关系、原始流量、工作文件、事件和用量记录，并支撑报告整理与历史追溯。报告作业读取已有证据，通过独立的持久化队列管理重试、恢复和正文版本。实现见 [探索图](pihost/src/domains/exploration)、[发现与报告](pihost/src/domains/findings)、[运行观测](pihost/src/domains/observability) 与 [存储模块](pihost/src/storage)。

普通测试任务、业务建模和报告整理分别管理准入与生命周期。后台建模不占普通任务槽位；报告生成与目标测试分离。各类任务对模型并发和存储资源的需求，应结合实际部署配置评估。

## 核心能力

### 业务语义建模与协同规划

系统维护入口、接口、身份场景及业务模型的草稿与交付版本，为任务规划提供结构化上下文。主 Agent 接收目标及补充信息，Planner 组织探索方向，Worker 领取意图并执行验证。任务模板与批量调度支持重复研究场景，暂停、恢复及截止收尾用于管理持续执行过程。

### 受约束执行与环境交互

浏览器工作空间、HTTP/HTTPS 流量、命令执行与工作文件共同构成验证环境。任务范围、资产规则、工具拦截及人工审批约束执行行为；Skill 与 MCP 按 Agent 授权，工具装配同时检查能力可用性。

### 探索状态与证据溯源

探索图关联目标、意图、事实与发现，执行路径、Trace 和原始模型记录提供过程观察入口。流量、文件及工具结果用于支撑结论复核。PoC 匹配与离线候选生成仅提供验证线索，漏洞登记和影响判断仍以实际操作及证据为依据。

### 报告生成与结果维护

持久化报告作业基于已有证据整理研究结果，支持取消、重试、租约恢复和正文版本管理，并保护人工修改。质量检查约束结构、来源与影响表述的一致性；证据缺口与未覆盖范围需在结果中保留。任务归档、资源统计和预览式手动清理用于管理研究数据的后续生命周期。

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

扩展机制分别处理方法、工具、服务与知识数据。通过 [Skill](docs/user-guide/skills.md) 维护可复用的测试方法，通过 [MCP](docs/user-guide/mcp.md) 接入外部工具；安装、可用性检查与 Agent 授权分别管理。

资产与分析服务可按需接入。[ScopeSentry](docs/extensions.md#scopesentry) 提供公司及资产同步入口，[白盒分析接口](docs/extensions.md#白盒服务) 支持兼容服务的代码索引与审计；[分析镜像](docs/extensions.md#rea-与本地组件) 可选装 REA、Ghidra、JADX 及协议工具。[网络通道](docs/user-guide/network.md) 通过连接器与多跳路由访问中转网络，Linux 跳板命令和浏览器的额外权限由 `compose.network.yaml` 显式配置。

[PoC](docs/user-guide/pocs.md) 与 [指纹](docs/user-guide/fingerprints.md) 采用独立数据导入机制，并保留来源信息。外部服务、重型分析组件及完整知识数据不随基础平台默认启用，部署与配置见 [扩展说明](docs/extensions.md)。

## 开发与验证

前端使用 TypeScript、React 与 Next.js；服务端使用 TypeScript，结构化业务数据存储于 PostgreSQL，流量与文件资源由对应存储模块管理。网络连接器和指纹适配引擎采用独立 Go 模块。

源码按职责划分为 [前端工作空间](web)、[API 与领域服务](pihost/src)、[数据库迁移](pihost/migrations)、[内置方法](pihost/builtin-skills)、[可选扩展](extensions) 以及 [行为与集成测试](pihost/tests)。部署入口为根目录 Compose 文件，运维脚本位于 [`scripts/`](scripts)。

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

- **使用与配置：**[快速入门](docs/user-guide/quickstart.md)、[任务管理](docs/user-guide/tasks.md)、[LLM 配置](docs/user-guide/llm.md)、[Agent 配置](docs/user-guide/agents.md)。
- **建模与证据：**[业务建模](docs/user-guide/modeling.md)、[流量管理](docs/user-guide/traffic.md)、[发现管理](docs/user-guide/findings.md)、[报告作业](docs/report-jobs-and-overview.md)。
- **开发与部署：**[后端说明](pihost/README.md)、[可选扩展](docs/extensions.md)、[工作空间](docs/user-guide/workspace.md)、[备份恢复](docs/backup.md)。
- **验证与变更：**[测试说明](pihost/docs/reference-tests.md)、[首版验收](docs/validation.md)、[更新记录](docs/update-2026-11-16.md)。

## 参与贡献

欢迎提交可复现的问题、功能提案、代码改进和文档修正。报告问题时请提供版本、部署方式、复现步骤、预期行为与脱敏日志；涉及执行权限、生命周期或持久化的变更应附行为回归结果。

开始前阅读 [贡献指南](CONTRIBUTING.md)，通过 [Issues](https://github.com/Gach0ng/Gatyusha/issues) 反馈问题，通过 [Pull Requests](https://github.com/Gach0ng/Gatyusha/pulls) 提交变更。

## 许可证

Copyright © 2026 Gatyusha contributors.

Gatyusha 的原创代码采用 **GNU Affero General Public License v3.0（AGPL-3.0-only）**，完整条款见 [LICENSE](LICENSE)。修改版本经网络向用户提供交互服务时，须遵守 AGPLv3 第 13 条关于提供对应源代码的要求。

第三方组件及衍生内容保留各自的版权和许可，详见 [第三方声明](THIRD_PARTY_NOTICES.md)。本项目按许可证规定以现状提供，不附带担保。

仅在已取得明确授权的系统与环境中开展安全测试。
