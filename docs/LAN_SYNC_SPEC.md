# M3-C 局域网配对增量同步与 iOS 端协议规范（Stage 0 锁定）

> 本规范为 M3-C 并行开发的唯一契约源。Codex、DSH 与前端必须严格遵循本规范与 `backend/app/models/sync.py`、`backend/app/schemas/sync.py`。

---

## 1. 安全红线（零回退默认单机安全边界）

1. **默认监听不变**：后端默认仍仅监听 `127.0.0.1:8000`；仅当用户显式以局域网模式启动（如 `ZSB_HOST=0.0.0.0`）或在局域网测试中访问时才对外网口可见。
2. **非同步接口零放宽**：除 `/api/v1/sync/ping`、`/api/v1/sync/pair/claim`、`/api/v1/sync/changes`、`/api/v1/sync/push` 四个对端接口外，其余全部 API（题库、AI、导入导出、政策、以及配对管理端接口）**严格维持原 `settings.allowed_hosts`（`127.0.0.1` / `localhost`）与同源校验**。
3. **配对管理接口仅限本机**：
   - `GET /api/v1/sync/status`
   - `POST /api/v1/sync/pair/start`
   - `POST /api/v1/sync/pair/stop`
   - `DELETE /api/v1/sync/devices/{device_id}`
   以上 4 个桌面管理端点**严禁**从非回环 Host / 非回环客户端 IP 调用。
4. **私有局域网子网门禁**：对端同步端点仅允许 `Host` 与客户端来源属于回环或 RFC1918 私有网段（`127.0.0.0/8`、`10.0.0.0/8`、`172.16.0.0/12`、`192.168.0.0/16`、`localhost`、`testserver`、`testclient`），拒绝公网 IP 或恶意域名重绑定。
5. **一次性短效配对码**：
   - 6 位数字随机码（`secrets.randbelow(1_000_000)` 零填充），默认有效期 300 秒（范围 60..900 秒）。
   - 数据库仅存 SHA-256 哈希（`code_hash`），不存明文。
   - 连续错误达到 `max_attempts=5` 次或成功兑换一次后立即失效。
6. **设备令牌鉴权**：
   - 配对成功后生成 32 字节随机令牌（`secrets.token_urlsafe(32)`），数据库仅存 SHA-256 哈希（`token_hash`），明文仅在 `pair/claim` 响应中返回一次。
   - `/api/v1/sync/ping`、`/api/v1/sync/changes`、`/api/v1/sync/push` 必须校验请求头 `X-ZSB-Sync-Token`，已吊销设备返回 `401 ERR_SYNC_UNAUTHORIZED`。
7. **严格隐私与凭据隔离**：
   - 同步载荷**绝对禁止**包含 `ai_providers`、`ai_task_routes`、API Key、加密盐或 `sync_devices.token_hash`。

---

## 2. 接口清单（均挂载于 `/api/v1/sync`）

| 方法 | 路径 | 访问范围 | 鉴权 | 说明 |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/sync/status` | 仅本机 | 无 | 返回本机局域网 IP 列表、端口、当前配对状态、已配对设备列表、最近 20 条同步日志 |
| `POST` | `/api/v1/sync/pair/start` | 仅本机 | 无 | 生成新 6 位配对码（使旧活跃配对码自动失效），返回明文码、过期时间、局域网 URL 与 `zsb-sync://pair?...` URI |
| `POST` | `/api/v1/sync/pair/stop` | 仅本机 | 无 | 立即作废当前活跃配对码 |
| `DELETE` | `/api/v1/sync/devices/{device_id}` | 仅本机 | 无 | 吊销指定设备令牌（置 `is_revoked=True`） |
| `POST` | `/api/v1/sync/pair/claim` | 局域网私有段 | 配对码 | 移动端提交 6 位配对码 + `device_id` + `device_name` + `platform`，换取 `sync_token` |
| `GET` | `/api/v1/sync/ping` | 局域网私有段 | `X-ZSB-Sync-Token` | 验证连接与令牌有效性 |
| `GET` | `/api/v1/sync/changes` | 局域网私有段 | `X-ZSB-Sync-Token` | 增量拉取 `since`（ISO-8601 UTC，可空表示全量进度）之后变更的学习进度 |
| `POST` | `/api/v1/sync/push` | 局域网私有段 | `X-ZSB-Sync-Token` | 单事务幂等推送学习进度（按 `(device_id, client_sync_id)` 去重） |

---

## 3. 同步数据域与冲突解决（自然键，跨端零自增 ID 冲突）

| 数据域 | 跨端自然键 | 冲突/去重规则 |
| :--- | :--- | :--- |
| `attempt_logs` | `(user_id, client_submission_id)` + `question_uid` | 只追加幂等去重；未知 `question_uid` 记入 `skipped_counts` 不中断事务 |
| `wrong_book` | `question_uid` | LWW（比较 `updated_at`）；`wrong_count` 取 `max(local, remote)` 防丢失 |
| `fsrs_states` | `card_uid` | LWW（比较 `updated_at`） |
| `fsrs_review_logs` | `(user_id, client_review_id)` + `card_uid` | 只追加幂等去重；未知 `card_uid` 记入 `skipped_counts` |
| `daily_study_plans` | `(exam_year, plan_date)` | LWW（比较 `updated_at`） |
| `focus_sessions` | `client_session_id` + 可选 `subject_code` | 只追加幂等去重 |
| `admission_targets` | `(school_name, undergrad_major, joint_group, candidate_category)` | LWW（比较 `updated_at`） |
| `workspace_state` | 单用户记录 | LWW（比较 `updated_at`） |

---

## 4. iOS 端与 GitHub Actions 构建规范

- Tauri 2 Rust 入口（`frontend/src-tauri/src/lib.rs`）已区分 `#[cfg(not(mobile))]`（桌面端拉起本地 Python/sidecar 后端）与移动端（不拉起本地后端，由前端 `mobileSyncBridge.ts` 读写本地缓存/Tauri SQLite 插件并通过局域网 API 增量同步）。
- GitHub Actions 工作流 `.github/workflows/build-ios-ipa.yml` 运行于 `macos-latest`，通过 `workflow_dispatch` 与 tag 触发，构建未签名 `.ipa`（供 AltStore / SideStore / Sideloadly 自签安装）并上传 Artifact。
