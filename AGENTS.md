# ZSB 项目多 Agent 协作与模型选型规则

> **【0. 永久协作铁律 — 每次任务强制遵守】**
> - **禁止主控单打独斗**：凡涉及 2 个以上模块、或包含「后端/算法引擎、数据/CI 脚本、前端 UI」的新需求，**Antigravity 必须先锁定 Stage-0 契约并主动拆单派发给 Codex 与 DSH 并行协作**，严禁自己包办全部代码，也不要等用户再次提醒分工。
> - **默认三方分工流水线**：
>   1. **Antigravity（主控 / 前端 UI & 集成）**：锁定 Stage-0 契约 -> 输出可直接复制的 **Codex 派单** 与 **DSH 派单** -> 同步或合流时完成 UI/UX 页面、路由接线与全量验收。
>   2. **Codex（逻辑引擎 / 后端 / 算法与硬核单测）**：接管核心业务引擎、状态机、算法（判分、FSRS-5、模考、离线数据引擎、更新器核心逻辑）及自动化测试。
>   3. **DSH（数据构建脚本 / 种子包 / CI 工作流 / 静态工具与校验脚本）**：接管批量数据打包脚本、种子 JSON、GitHub Actions 工作流、Schema 校验脚本与纯函数小工具。

本项目的全部开发由 3 个 Agent 协作完成：**Antigravity（主控与前端）**、**Codex Plus（后端核心与验收测试）**、**DSH / workbuddy 号池（种子数据与独立工具）**。在额度有限的前提下，必须严格按任务类型匹配最合适的模型档位，做到**好钢用在刀刃上、避免错配返工**。

---

## 1. 各 Agent 模型选型矩阵

| Agent | 任务类型 | 推荐模型 / 推理档位 | 选型原因与避坑红线 |
| :--- | :--- | :--- | :--- |
| **Antigravity（主控 / 前端）** | **高颜值 UI/UX 设计重构、3D WebGL 立体图谱与动效、视觉系统搭建** | **高审美旗舰档**（优先 `Gemini 4 Neon High` / `Claude Sonnet/Opus` 视觉强项档，配合 `ui-ux-pro-max` Skill） | 审美、配色层次、微交互细节和一次性大组件完整度显著优于轻量模型；做 UI 改版切勿用廉价快速档，否则极易产出“简陋默认 Tailwind 壳子” |
| **Antigravity（主控 / 前端）** | **架构设计、契约锁定（Models/Schemas）、跨模块联调与疑难排错** | **旗舰均衡档**（`Gemini 4 Neon Medium` / `High`） | 兼顾架构推理与响应速度，把控全局边界 |
| **Antigravity（主控 / 前端）** | **简单字段增补、路由微调、只读子 Agent 扫描、视觉截图检查** | **轻量高速档**（`Flash` / 常规子 Agent） | 降低 token 与额度消耗，速度快 |
| **Codex（ChatGPT Plus）** | **后端核心引擎（判分状态机、FSRS-5 调度、事务导入回滚、安全边界）与硬核 Pytest** | **高推理档**（Codex `High` 推理模式） | Plus 额度贵但逻辑严密；锁死契约后单次高推理交付，避免低推理反复修 Bug 反而更费额度 |
| **Codex（ChatGPT Plus）** | **普通 CRUD 路由、M2/M3 常规业务端点** | **标准推理档**（Codex `Medium`） | 够用且省额度；**禁止**派发 CSS/UI 样式、3D 动效或大段静态 JSON 数据编写 |
| **DSH（workbuddy 号池）** | **四科种子数据 `.zsb.json`、固定导入模板样例、独立纯前端计算工具（如进制/子网演练器）** | **结构化输出稳定型模型**（如号池内 `DeepSeek-V3` / `Qwen-Coder` / `Gemini Flash`） | 成本最低，专注体力型内容与独立纯函数；**必须**用 `scripts/validate_seed.py` 或单测兜底，超过 2 轮不通过即由主控接管；**严禁**碰数据库事务、安全中间件、主架构与核心 UI |

---

## 2. 执行前模型自检原则

每次承接新任务或向其他 Agent 派单前，必须先确认：
1. **这个任务卡瓶颈的是“视觉审美与交互”、“严谨逻辑与事务”，还是“内容生成量”？**
   - 视觉/交互 -> Antigravity 高档位 + 先跑 `ui-ux-pro-max` 生成设计系统再写代码。
   - 严谨逻辑/事务/测试 -> Codex 高推理档 + 契约先行。
   - 纯内容/JSON 种子/静态样例 -> DSH 号池 + 强 Schema 校验脚本。
2. **禁止跨界消耗高价额度**：不用 Codex 调 UI，不用 DSH 改核心架构，不用 Antigravity 旗舰档手打上千行静态题库 JSON。

---

## 3. UI/UX 前端开发硬规范

- 每次新建或重构页面前，先调用本项目已安装的 `ui-ux-pro-max` skill 生成或对齐设计系统（色彩、字体、间距、层次、动效、暗/亮模式一致性、无障碍对比度）。
- 禁止直接堆砌原始无层次的深灰卡片（`bg-slate-900 border-slate-800` 铺满全屏）；必须具备清晰的视觉层级、品牌主色、阅读舒适度（长时间备考护眼）、克制的玻璃态/微光层次、以及流畅有物理反馈的微交互。
- 面向备考学习场景，同时照顾**长时间刷题/背诵的阅读舒适性**与**电脑端 + iOS 窄屏双端适配**。
- **双端更新与设置分栏铁律**：电脑端（Windows）与手机端（iOS）的更新通道、安装包下载、免重签热更新、本地运行模式必须分栏独立展示，严禁混排在同一按钮组内。

---

## 4. 发布与电脑端自动升级铁律

- **禁止只更新安装包不升级电脑端应用**：每次版本升级（升版本号、打 `vX.Y.Z` tag 推送且三路 CI 全部绿灯）后，主控必须**自动运行** `python scripts/sync_desktop_release.py --tag vX.Y.Z`，一次性完成三件事，不要等用户提醒：
  1. SHA-256 校验并原子覆盖 `C:\Users\Administrator\Desktop\ZSB-Studio-windows-setup.exe`（Windows 安装包）
  2. SHA-256 + `Info.plist` 校验并原子覆盖 `C:\Users\Administrator\Desktop\ZSB-Studio-ios-unsigned.ipa`（iOS 未签名 IPA）
  3. 自动关闭旧进程并静默安装最新 Windows 客户端到 `%LOCALAPPDATA%\ZSB Studio\zsb-studio.exe`，校验 `ProductVersion == X.Y.Z` 且桌面 `ZSB Studio.lnk` 指向该实装版本（严禁停留在旧版或 `target\release` 开发构建）

