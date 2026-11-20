<p align="center">
  <img src="web/public/brand/logo-source.png" alt="Gatyusha" width="420" />
</p>

<h1 align="center">Gatyusha</h1>

<p align="center"><strong>面向复杂业务系统的安全推理验证系统</strong></p>
<p align="center">从研究目标出发，随证据调整探索，将验证过程沉淀为可复核的结论。</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-AGPLv3-176B47?style=flat-square" alt="License: AGPLv3" /></a>
  <a href="#快速开始"><img src="https://img.shields.io/badge/Deploy-Docker_Compose-2463A6?style=flat-square" alt="Deploy: Docker Compose" /></a>
  <a href="docs/user-guide/quickstart.md"><img src="https://img.shields.io/badge/Mode-Self--hosted-475569?style=flat-square" alt="Mode: Self-hosted" /></a>
</p>

<p align="center">
  <a href="#项目概述">概述</a> ·
  <a href="#一次任务如何推进">任务过程</a> ·
  <a href="#系统架构">架构</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#文档导航">文档</a> ·
  <a href="CONTRIBUTING.md">参与贡献</a>
</p>

---

## 项目概述

一项安全测试通常从一个尚不完整的问题开始：某类身份能够访问哪些数据，一个业务操作依赖什么前置状态，已有的异常是否足以构成漏洞。随着测试展开，新的接口、权限关系和执行结果又会改变最初的判断。

Gatyusha 围绕这一过程组织安全研究。它接收用户给出的目标与约束，将问题转化为可执行的验证方向，协调业务建模与工具执行，再把获得的事实送回规划过程。任务因而可以随着证据逐步展开，研究人员也能在过程中补充条件、检查判断依据或暂停执行。

平台支持 Web / API 安全测试、业务逻辑分析、源码审计与漏洞复测。其设计重点是任务如何持续推进：待验证的问题如何形成，执行资源如何分配，结果如何影响后续决策，以及系统依据什么结束一次研究。

## 一次任务如何推进

以“在授权范围内，检查两个测试账号之间的订单访问边界”为例，Gatyusha 需要逐步建立问题、操作与证据之间的联系。

### 1. 从研究问题建立任务边界

收到任务后，Gatyusha 将目标、系统入口、身份条件和执行限制纳入任务上下文，并组织需要验证的目标。例如，订单是否归属于当前账号、不同身份能否访问同一对象、关键状态变化是否影响访问结果，可以形成不同的研究方向。

这些方向与任务目标一同保存于探索图中，后续操作、事实和发现由此获得明确的归属。研究人员补充的条件也能进入任务过程，成为继续规划的依据。

### 2. 在理解系统的同时展开验证

Gatyusha 在后台建立或更新业务模型，整理入口、接口、身份与业务流程。已有上下文足以支撑的检查可以先行执行，测试不必等待整个系统建模结束；建模交付后，新的业务信息可用于后续规划。

在订单场景中，如果已知访问接口和测试身份，系统可以先组织边界检查；后续获得的状态关系或关联接口，则为新的验证方向提供上下文。建模与测试分别推进，在任务状态中衔接。

### 3. 将验证方向分配给可用执行资源

当探索图中出现可执行意图，Gatyusha 按优先级组织领取，并受任务名额和执行并发约束。多个执行单元可以分别处理不同方向，同一意图通过数据库认领机制确定当前执行归属。

每次执行都绑定具体任务、意图和工作目录，按授权装配所需工具。浏览器操作、HTTP 请求、命令执行和外部能力调用经过相应的策略检查，结果写入任务记录。调度由此同时处理两个问题：当前应验证什么，以及哪些操作在当前条件下允许执行。

### 4. 让执行结果改变下一步

一次检查结束后，Gatyusha 将执行结果带回规划过程。新事实、已有发现、仍在执行的意图与业务模型共同构成下一轮决策的上下文，系统据此组织继续验证、等待其他结果或补充条件。

例如，观察到另一个账号的数据，应进一步核对对象归属、身份差异和实际影响；一次访问被拒绝，则为当前路径留下结果，后续是否转向其他接口仍需结合任务目标判断。异常、阴性结果和阻塞条件都属于研究过程，能够帮助解释为什么继续、转向或暂停。

这一反馈持续保存在探索图和执行记录中。规划调用被截断或未能产生有效动作时，宿主保存恢复状态，并按策略重试；用户也可以补充身份、范围或业务信息，使任务获得新的推进条件。

### 5. 按证据与执行边界完成交付

Gatyusha 将任务结束视为需要依据的状态转换。目标完成、覆盖审查、时间预算、执行条件和用户操作分别影响任务的继续、暂停与收尾。持续挖掘模式下，已有发现不会单独触发结束；提前收尾需要提交覆盖情况及所引用的事实或发现，由宿主检查当前状态。

已登记发现进入独立的报告队列，基于已有证据整理复现过程、实际影响与未覆盖范围，并保留正文版本和人工修改。任务结束后，研究人员能够回看提出过哪些问题、实际执行了什么、哪些结论得到支持，以及哪些方向仍受条件限制。

## 系统架构

<p align="center">
  <img src="docs/assets/architecture.svg" alt="Gatyusha 架构：研究交互、协同编排和受控执行，共享探索状态与证据基座" width="900" />
</p>

上述过程由任务宿主协调。交互入口接收研究问题和过程干预，编排服务维护任务生命周期、业务建模及验证调度，执行服务在策略约束下完成工具调用。探索图、原始流量、工作文件与持久事件保存共同的研究状态，使不同阶段能够围绕已有事实衔接。

任务调度、建模与报告整理分别管理准入和生命周期：后台建模不占普通任务槽位，报告队列读取已有证据，测试停止后仍可独立整理结果。实现入口见 [任务编排](pihost/src/domains/tasks)、[业务建模](pihost/src/domains/modeling)、[工具门控](pihost/src/domains/tools)、[探索图](pihost/src/domains/exploration)、[发现与报告](pihost/src/domains/findings) 及 [运行观测](pihost/src/domains/observability)。

## 快速开始

### 环境准备

- Linux x86_64，Docker Engine 与 Docker Compose v2。
- 构建时可访问 npm、Debian、Go 模块及浏览器下载源。
- 运行时配置可用的模型接口，并确保容器能够访问已授权的测试目标。

### 部署

```sh
git clone https://github.com/moyunseclab/Gatyusha.git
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

开始前阅读 [贡献指南](CONTRIBUTING.md)，通过 [Issues](https://github.com/moyunseclab/Gatyusha/issues) 反馈问题，通过 [Pull Requests](https://github.com/moyunseclab/Gatyusha/pulls) 提交变更。

## 许可证

Copyright © 2026 Gatyusha contributors.

Gatyusha 的原创代码采用 **GNU Affero General Public License v3.0（AGPL-3.0-only）**，完整条款见 [LICENSE](LICENSE)。修改版本经网络向用户提供交互服务时，须遵守 AGPLv3 第 13 条关于提供对应源代码的要求。

第三方组件及衍生内容保留各自的版权和许可，详见 [第三方声明](THIRD_PARTY_NOTICES.md)。本项目按许可证规定以现状提供，不附带担保。

仅在已取得明确授权的系统与环境中开展安全测试。
