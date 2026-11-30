# ZSB Studio iOS 未签名 IPA 侧载安装与局域网同步手册

> 适用对象：使用 iPhone / iPad 备考河北专升本的考生。  
> 适用环境：Windows 电脑 + 同一个 Wi-Fi 网络；云端构建由 GitHub Actions 的 macOS 机器完成。  
> 核心结论：**不需要自己的 Mac，不需要 99 美元/年的 Apple Developer Program**。仓库构建出的是**未签名 IPA**，下载后必须用 AltStore、SideStore 或 Sideloadly 配合你的免费 Apple ID 重新签名，才能安装到 iPhone / iPad。免费签名通常 **7 天** 到期，到期前需要续签。

---

## 1. 在 GitHub Actions 云端构建并下载未签名 IPA

### 1.1 准备

1. 拥有一个 GitHub 账号，并能访问本仓库。
2. 仓库已启用 Actions（公开仓库默认启用；私有仓库请在仓库 **Settings → Actions → General** 中允许 Actions）。
3. 不需要 Apple 开发者账号，也不需要 Mac。

### 1.2 手动触发（推荐第一次使用）

1. 打开仓库主页，点击 **Actions**。
2. 左侧选择 **Build iOS Unsigned IPA** 工作流。
3. 点击右侧 **Run workflow**。
4. 分支一般选择 `main`；`version_tag` 是可选输入，例如填 `v0.2.0`。它只用于构建记录和摘要，不会自动改写 `tauri.conf.json` 中的版本号。
5. 点击 **Run workflow**，等待任务变成绿色勾。

也可以在本地打 tag 后推送，自动触发同样的构建：

```bash
git tag v0.2.0
git push origin v0.2.0
```

工作流会在以下情况运行：

- 手动 `workflow_dispatch`；
- 推送符合 `v*.*.*` 的 tag（例如 `v0.2.0`、`v1.0.0`）。

### 1.3 下载产物

1. 进入本次 Actions 运行记录。
2. 页面底部 **Artifacts** 区域下载 `ZSB-Studio-ios-unsigned-*`。
3. 解压后应至少包含：
   - `ZSB-Studio-ios-unsigned.ipa`：未签名安装包；
   - `ZSB-Studio-ios-unsigned.ipa.sha256`：SHA-256 校验文件。

> Actions 的 Artifact 默认保留 30 天，请及时下载并备份到自己的电脑或私有网盘。公开仓库的 Artifact 可能被同仓库有权限的人查看；不要把带有个人数据的签名包上传到公开位置。

### 1.4 校验下载是否完整

Windows PowerShell：

```powershell
Get-FileHash .\ZSB-Studio-ios-unsigned.ipa -Algorithm SHA256
Get-Content .\ZSB-Studio-ios-unsigned.ipa.sha256
```

macOS：

```bash
shasum -a 256 ZSB-Studio-ios-unsigned.ipa
cat ZSB-Studio-ios-unsigned.ipa.sha256
```

两边的哈希值应完全一致。若不一致，请重新下载，不要安装损坏的包。

### 1.5 构建流程说明（排错用）

工作流大致执行：

1. `actions/checkout@v4` 检出代码；
2. `actions/setup-node@v4` 安装 Node.js 20，并按 `frontend/package-lock.json` 缓存依赖；
3. `dtolnay/rust-toolchain@stable` 安装 Rust 与 `aarch64-apple-ios` 目标；
4. `npm ci` 安装前端依赖，`npm run build` 做生产构建检查；
5. `npx tauri ios init --ci` 生成 Tauri 2 iOS Xcode 工程；
6. 用 `xcodebuild` 的 Release / `iphoneos` 配置构建，显式设置 `CODE_SIGNING_ALLOWED=NO`、`CODE_SIGNING_REQUIRED=NO`、空签名身份，确保没有付费证书也能产出 `.app`；
7. 将 `Payload/*.app` 打包为 `ZSB-Studio-ios-unsigned.ipa`，检查文件存在且非空，输出 SHA-256；
8. `actions/upload-artifact@v4` 上传 IPA 与校验文件，保留 30 天。

如果构建失败，优先查看失败步骤的日志；常见原因是 Xcode 工程生成失败、CocoaPods/XcodeGen 环境问题或前端构建错误，而不是签名证书问题。

---

## 2. 用 AltStore / SideStore / Sideloadly 自签安装

### 2.1 先理解“未签名”和“7 天”

- 未签名 IPA **不能直接双击安装**，必须经过一个签名工具，用你的 Apple ID 生成临时签名。
- 免费 Apple ID 的签名通常只有 **7 天** 有效期；第 7 天前后 App 可能提示“无法验证 App”或直接闪退。
- 到期前用同一工具续签即可；**不要先删除 App**，删除可能丢失本地学习记录。
- 免费账号通常最多同时签名 3 个 App；建议只安装 ZSB Studio，避免占满名额。
- 不同工具的能力不同：Sideloadly 适合第一次安装；AltStore / SideStore 适合长期在手机上续签。

### 2.2 通用准备

1. iPhone / iPad 系统为 **iOS / iPadOS 15.0 或更高**。
2. 准备一根可传输数据的 USB 线（首次安装 AltStore / Sideloadly 通常需要连接电脑）。
3. 在 iPhone 上信任电脑：连接后点击“信任此电脑”。
4. iOS 16 及以上，如系统提示，打开：
   **设置 → 隐私与安全性 → 开发者模式**，打开开关并按提示重启设备。
5. 准备自己的 Apple ID。不要使用他人的账号，也不要把 Apple ID 密码交给第三方网站。

### 2.3 方案 A：Sideloadly（最简单，适合第一次安装）

1. 从 Sideloadly 官方网站下载 Windows 版并安装（同时按官网要求安装 Apple 的 iTunes / iCloud 组件）。
2. 用 USB 连接 iPhone，打开 Sideloadly，确认顶部识别到设备。
3. 把 `ZSB-Studio-ios-unsigned.ipa` 拖入 IPA 区域。
4. 在 Apple 账号栏填写自己的 Apple ID；如开启双重认证，按 Sideloadly 提示使用 App 专用密码。
5. 点击 **Start**，等待签名和安装完成。期间保持设备连接、不要锁屏。
6. 首次运行时如被拦截，进入：
   **设置 → 通用 → VPN 与设备管理 → 开发者 App**，选择自己的 Apple ID，点击“信任”。
7. 回到桌面打开 ZSB Studio。7 天后如过期，重复上述签名步骤；建议保留 IPA 和电脑上的 Sideloadly。

> 如果 Sideloadly 提示 bundle ID 冲突，可在高级选项中换一个只属于自己的后缀；不要占用他人的 bundle ID。

### 2.4 方案 B：AltStore（电脑辅助续签）

1. 从 AltStore 官方网站下载 **AltServer**（Windows / macOS），并按官方说明安装 Apple 的 iTunes 与 iCloud（Windows 建议使用 Apple 官网版本，不用 Microsoft Store 版本）。
2. 将 iPhone 用 USB 连接电脑，信任电脑。
3. 运行 AltServer。Windows 可在系统托盘找到 AltServer 图标；macOS 在菜单栏。
4. 点击 AltServer 图标 → **Install AltStore** → 选择你的 iPhone。
5. 输入自己的 Apple ID 和密码。安装完成后，iPhone 桌面会出现 AltStore。
6. 在 iPhone 上进入 **设置 → 通用 → VPN 与设备管理**，信任对应开发者描述文件。
7. 打开 AltStore → **Settings** 登录 Apple ID → **My Apps** → 右上角 **+** → 选择 Files 中的 `ZSB-Studio-ios-unsigned.ipa`。
8. 等待签名安装完成。以后保持 iPhone 与运行 AltServer 的电脑在同一 Wi-Fi，打开 AltStore → **My Apps → Refresh All** 即可续签。
9. 如果 AltServer 找不到设备，检查 USB 连接、iTunes 驱动、防火墙和“信任此电脑”。

### 2.5 方案 C：SideStore（偏重手机端续签）

SideStore 的安装步骤会随版本变化，请以 SideStore 官网的当前向导为准。一般流程如下：

1. 从 SideStore 官方网站了解 Windows 安装方式，准备 Apple ID、USB 数据线和电脑。
2. 按官网指引安装 SideStore（通常需要 AltServer/SideServer 辅助），并在 iPhone 上信任开发者描述文件。
3. 使用 JitterbugPair 等官方推荐工具生成 pairing file（配对文件），再导入 SideStore。
4. 安装并在 SideStore 中启用 StosVPN；SideStore 依赖它完成设备端刷新。
5. 打开 SideStore 登录 Apple ID → **My Apps** → **+** → 选择 `ZSB-Studio-ios-unsigned.ipa` 安装。
6. 到期前打开 SideStore，保持 StosVPN 开启，点击刷新/续签。建议开启后台刷新，但 iOS 仍可能因省电策略暂停，最好每周主动打开一次。

> SideStore 的 pairing file、StosVPN 和证书状态是它能否续签的关键。若安装失败，先回到官网核对版本与步骤，不要随意下载第三方“整合包”。

### 2.6 如何选择

| 工具 | 适合场景 | 续签方式 | 备注 |
| --- | --- | --- | --- |
| Sideloadly | 第一次安装、偶尔使用 | 重新连接电脑签名 | 步骤最少，依赖电脑 |
| AltStore | 有Windows电脑、长期使用 | 同 Wi-Fi 下 AltServer 刷新 | 需要 AltServer 常驻 |
| SideStore | 希望尽量在手机上续签 | StosVPN + 手机端刷新 | 初次配置步骤较多 |

无论使用哪种工具，**7 天续签提醒**都适用。建议在手机日历中设置“每 6 天提醒续签一次”，不要等到 App 打不开才处理。

---

## 3. 电脑端开启局域网同步

### 3.1 前提

- 电脑和 iPhone / iPad 连接**同一个 Wi-Fi**（不要使用访客网络；若路由器开启了 AP 隔离，设备之间会互相不可见）。
- 电脑已安装本项目依赖，并且 `backend/.venv` 可用。
- App 已通过上面的方式安装到手机。
- 手机端不运行 Python 后端；学习数据由前端缓存 / Tauri SQLite 保存，再通过局域网接口和电脑同步。

### 3.2 以局域网模式启动后端（Windows PowerShell）

打开 **PowerShell**，进入项目目录：

```powershell
cd E:\AI\AI_Storage\01_Projects\跨Agent\Zsb\backend
$env:ZSB_HOST="0.0.0.0"
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000
```

如果不想切换目录，也可以在项目根目录执行：

```powershell
$env:ZSB_HOST="0.0.0.0"
backend\.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir backend --host 0.0.0.0 --port 8000
```

看到 `Uvicorn running on http://0.0.0.0:8000` 即表示监听成功。这个窗口不要关闭；按 `Ctrl+C` 可以停止服务。

> 默认情况下后端只监听 `127.0.0.1:8000`，手机无法访问。`ZSB_HOST=0.0.0.0` 是**显式开启局域网访问**的开关，只在可信的家庭 / 宿舍私有网络中使用。

### 3.3 查看电脑局域网 IP

在 PowerShell 执行：

```powershell
ipconfig
```

找到当前 Wi-Fi 网卡的 **IPv4 地址**，通常是：

- `192.168.x.x`
- `10.x.x.x`
- `172.16.x.x` ~ `172.31.x.x`

假设电脑地址是 `192.168.1.23`，手机端要填的地址就是：

```text
http://192.168.1.23:8000
```

不要填 `127.0.0.1`（那在手机上代表手机自己），也不要把地址发到公开聊天群。

### 3.4 放行 Windows 防火墙 8000 端口

以**管理员身份**打开 PowerShell，执行：

```powershell
New-NetFirewallRule `
  -DisplayName "ZSB Studio LAN Sync 8000" `
  -Direction Inbound `
  -Protocol TCP `
  -LocalPort 8000 `
  -Action Allow `
  -Profile Private
```

如果系统提示已存在同名规则，可先删除旧规则再重建：

```powershell
Remove-NetFirewallRule -DisplayName "ZSB Studio LAN Sync 8000"
```

同时确认当前 Wi-Fi 网络配置文件是“专用网络”：

**设置 → 网络和 Internet → Wi-Fi → 当前网络 → 网络配置文件类型 → 专用**。

不要为了图方便把 8000 端口映射到公网，也不要在公共 Wi-Fi 下开启 `0.0.0.0`。

### 3.5 生成 6 位配对码并配对

1. 在电脑上打开 ZSB Studio（或浏览器中的桌面端页面），进入 **导入导出** 页面。
2. 向下找到 **iOS / 局域网配对与一键增量同步** 面板。
3. 选择 **电脑端（生成配对码）**。
4. 点击 **生成 5 分钟有效配对码**。面板会显示：
   - 一次性 **6 位数字配对码**；
   - 电脑端局域网地址（如 `http://192.168.1.23:8000`）；
   - 可选的 `zsb-sync://pair?...` 配对 URI。
5. 在 iPhone 上打开 ZSB Studio，同样进入 **导入导出 → iOS / 局域网配对与一键增量同步**。
6. 选择 iOS 端，填写：
   - 电脑端局域网地址：`http://电脑IP:8000`；
   - 6 位数字配对码。
   也可以直接粘贴电脑端复制的配对 URI，让 App 自动填入地址和配对码。
7. 点击 **配对并绑定电脑端**。看到“配对成功，已绑定 …”即完成。

配对码安全规则：

- 只有 **5 分钟** 有效；
- 只能成功使用 **一次**；
- 连续输错 **5 次** 会失效；
- 配对成功后电脑端会保存设备记录，手机端只保存本次获得的同步令牌。

### 3.6 一键增量同步

配对成功后，在 iOS 端的同步面板中点击 **一键增量拉取进度**：

1. App 使用本地保存的同步令牌请求电脑端；
2. 电脑端只返回上次同步水位之后的变更；
3. App 将错题、FSRS 记忆卡状态、学习计划、专注记录、志愿目标、学习断点等写入本地缓存 / SQLite；
4. 面板会显示本次拉取的变更条数和本地缓存统计；
5. 下一次同步会从新的水位继续，不需要每次全量下载。

建议流程：

- 电脑端先启动后端，再打开 App；
- 手机与电脑保持同一 Wi-Fi；
- 每次学习结束、切换设备前点一次 **一键增量拉取进度**；
- 若换了 Wi-Fi 或电脑 IP 变化，重新生成配对码并在手机端更新地址；
- 不再使用某台手机时，在电脑端“已配对设备”中撤销该设备。

### 3.7 常见问题

| 现象 | 排查 |
| --- | --- |
| 手机打不开 `http://电脑IP:8000` | 确认后端已启动、手机与电脑同 Wi-Fi、防火墙已放行 8000、网络为专用网络 |
| 配对提示“配对码无效/过期” | 配对码只有 5 分钟，且最多错 5 次；回到电脑端重新生成 |
| 配对成功但同步失败 | 检查电脑 IP 是否变化、后端窗口是否仍在运行、是否被路由器 AP 隔离 |
| App 提示令牌失效 | 电脑端可能撤销了设备；重新生成配对码并配对 |
| 7 天后 App 打不开 | 免费签名过期，按第 2 节用原工具续签；不要先删除 App |

---

## 4. 隐私与安全说明

1. **只在局域网内同步**：对端接口只接受回环地址或 RFC1918 私有网段（`10.0.0.0/8`、`172.16.0.0/12`、`192.168.0.0/16`），不会把学习数据上传到云端中转。
2. **默认不暴露公网**：后端默认监听 `127.0.0.1`；只有你显式设置 `ZSB_HOST=0.0.0.0` 并以局域网模式启动时，手机才可能访问。请只在可信家庭 / 宿舍网络使用，不要做公网端口映射。
3. **一次性配对码**：6 位码 5 分钟失效，最多尝试 5 次，成功后立即作废；不要把配对码截图发到群里。
4. **令牌保护**：配对成功后生成随机同步令牌，电脑端只保存哈希；手机端本地保存令牌。不要手动把令牌发给他人。
5. **绝不同步 AI 密钥**：同步范围仅限学习进度类数据；`ai_providers`、`ai_task_routes`、AI API Key、加密盐、`sync_devices.token_hash` 等敏感信息不会进入同步载荷。
6. **最小权限**：Windows 防火墙规则只对“专用网络”放行 8000；使用结束后按 `Ctrl+C` 停止后端，或删除防火墙规则。
7. **安装来源**：只安装自己仓库 Actions 构建出的 IPA，不要使用来历不明的“破解版”“共享签名版”。签名时使用自己的 Apple ID，不要把 Apple ID 密码交给任何第三方网站。
8. **设备管理**：遗失手机或不再使用某台设备时，尽快在电脑端撤销该设备的配对记录，并重新生成配对码。

---

## 5. 最短操作路径（给赶时间的同学）

1. GitHub → **Actions → Build iOS Unsigned IPA → Run workflow**；
2. 下载 Artifact 中的 `ZSB-Studio-ios-unsigned.ipa`；
3. 用 Sideloadly（第一次最简单）或 AltStore / SideStore 自签安装；
4. 电脑 PowerShell：

   ```powershell
   cd E:\AI\AI_Storage\01_Projects\跨Agent\Zsb\backend
   $env:ZSB_HOST="0.0.0.0"
   .\.venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000
   ```

5. 电脑端打开 **导入导出 → iOS / 局域网配对与一键增量同步 → 电脑端**，生成 5 分钟有效的 6 位配对码；
6. 手机连同一个 Wi-Fi，在 App 的同一面板填入 `http://电脑IP:8000` 和配对码；
7. 点击 **配对并绑定电脑端**，再点 **一键增量拉取进度**；
8. 在日历设置“每 6 天续签一次”的提醒，避免第 7 天 App 过期。
