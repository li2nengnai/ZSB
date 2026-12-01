# ZSB Studio M8 · 全站 UI/UX 精简与功能完善 Stage-0 契约

> 基线版本：`v0.6.0`（commit `eddae81`）  
> 目标版本：`v0.7.0`（M8 全站精修与双端体验升级）  
> 协作分工：严格遵循 `AGENTS.md` 第 0 节与第 3 节（Antigravity 锁契约+UI 集成 / Codex 后端+离线引擎+原生桥接+单测 / DSH 政策数据+打包+校验脚本）。

---

## 1. 全站视觉与减法铁律（不可破坏红线）

1. **视觉统一**：全站 11 个页面严格统一首页「和纸素白 `#F2F0EB` / 松墨暗夜 `#101415` + 6px 建筑圆角 + 纸墨手绘晶体质感 + 极简空间 HUD」风格（见 `design-system/zsb-study-hub/MASTER.md`）。严禁破坏 `crystalThree.ts` 与 `CrystalSpecimenStage.tsx` 的纸墨手绘晶体质感，严禁退化为普通暗灰 Tailwind 卡片。
2. **减法与去重规范**：
   - **子页顶栏瘦身**：只保留「`← 星图` / 当前页标题 / 主题切换与更多」，**砍掉**顶部重复的 10 个模块横向胶囊条与页面内重复的 `StudyFlowBar`。
   - **首屏按钮红线**：每页首屏主操作不超过 **2–3 个**；低频操作（打印、导出、高级筛选、编辑表单、模型路由矩阵等）统一收进折叠抽屉或弹窗。
   - **文案口径**：保留学科与算法专业术语（FSRS-5、考纲图谱、错题热力图、冲/稳/保），去掉过度修辞的按钮文案，改为直白动词（如“铸造晶卡”→“存为背卡”，“晶核遥测”→“各科进度”）。
3. **iOS 体验根治清单**：
   - **禁止界面莫名放大**：`frontend/index.html` viewport 增加 `maximum-scale=1.0, user-scalable=no`；全站表单控件（`input` / `textarea` / `select`）在移动端字号 `>= 16px`（防止 iOS WKWebView 聚焦自动缩放）；交互画布规范 `touch-action`。
   - **根治首页 3D 字幕颤栗**：在 `SpatialUniverse3D.tsx` 投影循环中，对节点屏幕坐标做像素取整 + 低通阻尼滤波（或阈值死区 `< 0.75px` 不写 DOM `transform`）并使用 `translate3d` + `will-change: transform`，消除静止/微动时的亚像素抖动。
   - **单手友好与首屏释放**：iOS 窄屏折叠大块装饰 3D 侧栏为紧凑状态条，高频操作固定于底部拇指区（兼顾 `env(safe-area-inset-bottom)`）。

---

## 2. Stage-0 数据与接口契约（后端 + 离线引擎同口径）

> 所有新增字段必须向后兼容现有 SQLite 数据库（启动时自动 `ALTER TABLE` 补列，绝不破坏已有用户数据），并在 `frontend/src/lib/offlineEngine/` 中保持完全一致的行为。

### 2.1 FSRS-5 背卡编辑、删除与间隔预览
- `FlashcardOut`（后端 `backend/app/schemas/flashcard.py` & 前端 `frontend/src/api/types.ts`）新增只读字段：
  ```ts
  interval_preview?: {
    "1": string; // Again，如 "10分钟" / "1天"
    "2": string; // Hard
    "3": string; // Good
    "4": string; // Easy
  };
  ```
- 新增端点：
  - `PATCH /api/v1/flashcards/{card_id}`：Body `{ front_md?: string; back_md?: string; mnemonic_hint?: string | null; card_type?: "basic" | "cloze" | "qa" }` → 返回 `FlashcardOut`。
  - `DELETE /api/v1/flashcards/{card_id}` → 返回 `{ ok: true, id: number }`（200）。
- 离线引擎 `frontend/src/lib/offlineEngine/fsrs5.ts` 同步导出 `previewFsrsIntervals(state)` 并在 `getDueFlashcards` / `updateFlashcard` / `deleteFlashcard` 中实现完全一致的契约。

### 2.2 错题本错因标签、排序与批量入本
- `WrongBook` 表新增可空列 `error_tag VARCHAR(32) DEFAULT NULL`，允许值：
  `"concept" | "calculation" | "reading" | "careless" | "other"`。
- `GET /api/v1/wrong-book` 新增可选查询参数：
  - `error_tag?: string`
  - `sort_by?: "wrong_count" | "last_wrong_at"`（默认 `last_wrong_at` 降序）。
- `PATCH /api/v1/wrong-book/{id}` Body 扩展：`error_tag?: string | null`。
- 新增 `POST /api/v1/wrong-book/batch`：
  - Body `{ question_ids: number[]; error_tag?: string }`
  - Response `{ added_count: number; updated_count: number; total: number }`
  - 用途：模考交卷成绩报告「一键把本次错题全部加入错题本」。

### 2.3 刷题页筛选扩展
- `GET /api/v1/questions` 新增可选查询参数（兼容旧参数 `only_wrong`）：
  - `filter_mode?: "all" | "unanswered" | "wrong"`
  - `q_type?: string`
  - `random?: boolean`（为 `true` 时后端/离线引擎打乱返回顺序）。

### 2.4 河北政策与志愿（理工 3 + 理工 4 双覆盖 + 估分联动）
- `backend/seed_data/policy_hebei_reference.json` 扩充覆盖 **`ligong3`（河北理工 3）与 `ligong4`（河北理工 4）** 2025/2026 常见本科院校、专业对照与参考分数线（标注清晰来源/年份与“参考数据”提示）。
- `GET /api/v1/admission/targets`（或前端汇总接口）支持关联最近模考/刷题估分，计算每条目标的 `estimated_score`、`gap`（正/负分差）与建议档位（冲/稳/保）。

### 2.5 微信选文件闭环（双端能力边界）
- **Windows 桌面端（Rust Tauri 命令，严格限 `#[cfg(not(any(target_os = "ios", target_os = "android")))]`）**：
  - 新增 `#[tauri::command] pick_wechat_files() -> Result<Vec<PendingOpenFilePayload>, String>`：自动定位本机微信文件目录（`WeChat Files/*/FileStorage/File` 或 `xwechat_files`），弹出原生系统多选文件框，选中后直接转为 `PendingOpenFilePayload[]` 返回前端进入解析队列。
  - **红线**：严禁将 `reqwest` 或桌面专属文件对话框 crate 引入 iOS target，所有桌面专属依赖必须保留在 `[target.'cfg(not(any(target_os = "ios", target_os = "android")))'.dependencies]`。
- **iOS 端**：
  - 顶部常驻「去微信选文件」（调用 `open_wechat` 拉起微信，并展示 2 步极简回传指引：“点开文件 → 右上角 `…` → 用其他应用打开 → 选 ZSB Studio”，切回后自动接管 `zsb-open-file-ready` 直接解析）+ 并排「从文件/相册直选」（iOS 原生选择器，一步直达）。

---

## 3. 全站 11 页逐页打磨清单

### 第一组：核心学习主链路
1. **首页 `/`（3D 星图）**：保留纸墨手绘 3D 晶体质感；修复 iOS 字幕颤栗；iOS 窄屏增加「列表快跳」切换防误触；底部遥测条提供「今日闭环」一键入口（续接刷题 / 待背 N 张 / 微信导入）；今日简报抽屉补充今日达成环（刷题数/背卡数/番茄分钟）。
2. **刷题 `/practice`**：去冗余按钮；iOS 窄屏折叠筛选与 3D 侧栏为顶部抽屉，底部固定拇指栏（上一题/提交/下一题/草稿）；电脑端全键盘刷题（A-D/1-4 选答案、Enter 提交、左右切题）+ 答题卡快跳；新增随机/未做/题型筛选与单题计时；做题后一键唤起 AI 追问解析。
3. **错题本 `/wrong-book`**：iOS 窄屏收起顶部大块 3D 晶堆为紧凑条；新增错因标签（概念/计算/审题/粗心）与按错题次数/最近出错时间排序；支持「一键对当前筛选错题发起专项重练」。
4. **FSRS-5 背卡 `/flashcards`**：iOS 窄屏收起顶部大块 3D 晶堆；4 个评分按钮实时显示 FSRS 下次间隔；支持卡片编辑与删除；iOS 支持左右滑手势翻牌/评分。

### 第二组：知识与冲刺
5. **3D 图谱与笔记 `/knowledge`**：提供「图谱视图 / 全文大纲视图」一键切换（不点节点也能直接通读整体正文知识点）；图谱模式下默认全宽展示，点击节点才滑出笔记抽屉；笔记日常只露「阅读背诵 + 问答」，编辑与连线收进「编辑模式」开关；支持划词/勾选一键存为背卡或跳关联刷题。
6. **500 分全真模考 `/mock-exam`**：大厅简化为 2 个主入口（一键 500 分全真四科 / 单科专项限时测），高级参数折叠；答题中进入沉浸无干扰考场态（隐藏外层顶栏），iOS 底部固定拇指操作栏；强化草稿自动恢复与未做题提醒；成绩报告支持「一键将本次错题加入错题本 / 发起重练」。
7. **计划 / 番茄钟 / 30天冲刺 `/plan`**：首页式清简排版，顶部 3 清晰切换（今日计划 / 番茄专注 / 30天冲刺）；番茄钟支持全站「迷你悬浮计时条」（切页不中断）；今日计划自动联动真实刷题/背卡进度；30 天冲刺页提供「今日推荐 3 件事」直达按钮。

### 第三组：专项与工具
8. **信息演练器 `/it-lab`**：保持 4 专题清爽双栏，iOS 窄屏拆为「演示 / 闯关」两段切页；闯关错题支持一键入错题本或存背卡；补充二进制/十六进制/逻辑门快捷点击键盘。
9. **河北政策志愿 `/policy`**：新增分数线/添加志愿表单收进弹窗；覆盖 **理工 3 + 理工 4** 2025/2026 离线参考数据；志愿目标自动关联最近模考/刷题估分并标明冲/稳/保分差；iOS 窄屏院校与分数线改用紧凑信息卡。
10. **AI 工坊 `/ai-tools`**：彻底分层——首屏只露「拍题录题 / 书页识图 / 主观题批改」3 个高频工具；「号池与任务路由」收进右上角独立抽屉/视图，保留主流预设一键填并折叠高级路由矩阵；iOS 支持直接调用相机拍照/相册选图；结果支持「一键入题库 / 存背卡 / 入错题」。
11. **资料共享与导入 `/import-export`**：`WechatImportWorkbench` 置顶 + 头部常驻「去微信选文件」入口，`UpdateCheckerPanel` 下移；用 3 个清晰 Tab 拆分（「微信导入（默认） / 资料包与备份 / 设备同步与更新」）；解析结果支持勾选预览并一键直达刚导入队列；离线胶囊增加一步式双端向导文案。
