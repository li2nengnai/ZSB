/**
 * 跨网络云同步（GitHub / WebDAV）预设与错误排障文案。
 *
 * 纯数据与纯函数：零 React / DOM / window 依赖，供设置页同步面板复用，
 * 内置中文配置步骤，降低用户首次配置 Token / 应用密码的门槛。
 * 契约见 `docs/V013_CLOUD_SYNC_CONTRACT.md` §3.1。
 */

export interface CloudSyncPreset {
  id: string;
  provider: "github" | "webdav";
  label: string;
  badge: string;
  description: string;
  /** GitHub 为仓库内文件路径，WebDAV 为完整文件 URL。 */
  defaultEndpointOrPath: string;
  setupSteps: string[];
}

/**
 * 三套开箱即用预设：
 * - `github_private`：GitHub 私有仓库（最稳定，免费额度足够个人备考）；
 * - `jianguoyun_webdav`：坚果云 WebDAV（国内直连，无需自建服务）；
 * - `custom_webdav`：通用 WebDAV（Nextcloud / 群晖 / Alist 等自托管场景）。
 */
export const CLOUD_SYNC_PRESETS: readonly CloudSyncPreset[] = [
  {
    id: "github_private",
    provider: "github",
    label: "GitHub 私有仓库",
    badge: "推荐 · 免费稳定",
    description:
      "把同步快照存进你自己的 GitHub 私有仓库，电脑端与 iOS 端都能跨网络读写；只要不上传公开仓库，题库与进度不会被他人看到。",
    defaultEndpointOrPath: "zsb-sync/snapshot.zsb.json",
    setupSteps: [
      "在 GitHub 新建一个 Private 仓库（例如 zsb-sync），建议勾选 Add a README file 完成初始化。",
      "进入头像 → Settings → Developer settings → Personal access tokens → Fine-grained tokens，新建 Token，只授权该仓库的 Contents 权限为 Read and write。",
      "填写 owner（你的用户名）与 repo（仓库名），branch 一般填 main。",
      "文件路径保持默认 zsb-sync/snapshot.zsb.json 即可，目录不存在时 GitHub 会自动创建。",
      "把 Token 粘贴到密码框，点「测试连接」；返回可新建、可读取后再点「上传快照」。",
    ],
  },
  {
    id: "jianguoyun_webdav",
    provider: "webdav",
    label: "坚果云 WebDAV",
    badge: "国内直连 · 免 Token",
    description:
      "用坚果云 WebDAV 作为跨网络中转：国内访问速度快，账号密码只存在本机，适合不想折腾 GitHub 的同学。",
    defaultEndpointOrPath: "https://dav.jianguoyun.com/dav/ZSB/snapshot.zsb.json",
    setupSteps: [
      "登录坚果云网页版，点右上角账户 → 安全选项 → 第三方应用管理 → 添加应用，生成一个应用密码。",
      "账号填坚果云注册邮箱，密码填刚生成的应用密码（不是网页登录密码，填错会一直 401）。",
      "在「我的文件」中手动新建 ZSB 文件夹；WebDAV 不会替你创建目录，路径不存在会 404。",
      "endpoint 填写 https://dav.jianguoyun.com/dav/ZSB/snapshot.zsb.json ，最后一段就是快照文件名。",
      "点「测试连接」：返回 404 也属正常，代表连接成功但快照尚未创建；首次同步点「上传快照」即可。",
    ],
  },
  {
    id: "custom_webdav",
    provider: "webdav",
    label: "通用 WebDAV",
    badge: "进阶 · 自托管",
    description:
      "适用于 Nextcloud、群晖、Alist、InfiniCLOUD 等任意标准 WebDAV 服务；需要自己填写完整文件 URL。",
    defaultEndpointOrPath: "https://your-domain.com/dav/ZSB/snapshot.zsb.json",
    setupSteps: [
      "确认服务商已开启 WebDAV 访问，并记下 WebDAV 根地址（不是网页版登录地址）。",
      "填写完整文件 URL，必须包含目录与以 .json 结尾的文件名，例如 https://dav.example.com/dav/ZSB/snapshot.zsb.json。",
      "多数 WebDAV 服务要求目标目录已存在，请先在网盘中创建对应文件夹。",
      "部分服务端不支持 HEAD 请求（返回 405），测试连接会自动回退 OPTIONS，属正常现象。",
      "iOS 端与桌面端都要求有效 HTTPS 证书；自签名证书或 HTTP 明文地址会被系统拦截。",
    ],
  },
];

/**
 * 把常见云同步报错翻译成可执行的中文排障建议。
 *
 * 覆盖 HTTP 401/403/404/409/413/422/429/5xx、CORS 跨域拦截、超时与网络失败；
 * 未匹配时返回通用排查清单，并保留原始报错摘要，方便用户反馈。
 */
export function diagnoseCloudSyncError(
  errorMessage: string,
  provider: "github" | "webdav"
): { title: string; suggestion: string } {
  const raw = typeof errorMessage === "string" ? errorMessage.trim() : "";
  const text = raw.toLowerCase();
  const isGithub = provider === "github";
  const status = text.match(/\b([45]\d{2})\b/)?.[1] ?? "";

  if (!text) {
    return {
      title: "未获取到错误详情",
      suggestion:
        "请先点「测试连接」复现一次，并打开开发者工具 Network 面板查看请求状态码与响应体，再对照配置步骤逐项检查。",
    };
  }

  if (/cors|跨域|access-control|preflight|blocked by/.test(text)) {
    return {
      title: "跨域请求被浏览器拦截（CORS）",
      suggestion: isGithub
        ? "GitHub 官方接口本身支持跨域，出现 CORS 通常是代理或本地拦截插件导致。请关闭代理/插件后重试，或改用桌面端同步。"
        : "该 WebDAV 服务未允许跨域访问。请换用支持 CORS 的官方端点（如坚果云 dav.jianguoyun.com），或改在电脑端执行同步。",
    };
  }

  if (
    status === "401" ||
    status === "403" ||
    /unauthorized|forbidden|权限不足|账号密码无效|invalid.*(token|credential)|token.*(无效|过期|invalid)/.test(
      text
    )
  ) {
    return {
      title: "凭证无效或权限不足（401/403）",
      suggestion: isGithub
        ? "GitHub Token 无效、已过期，或未授予该私有仓库 Contents 读写权限。请重新生成 Fine-grained Token（勾选目标仓库 Contents: Read and write）后替换。"
        : "WebDAV 账号或密码错误。坚果云请填「第三方应用管理」里生成的应用密码，而不是网页登录密码；并确认账号为注册邮箱。",
    };
  }

  if (status === "404" || /not found|不存在|no such file/.test(text)) {
    return {
      title: isGithub ? "仓库 / 分支 / 路径不存在" : "云端快照尚不存在",
      suggestion: isGithub
        ? "请检查 owner、repo、branch 拼写，并确认 Token 有权访问该私有仓库；首次同步前文件不存在属正常，直接上传即可。"
        : "首次同步时 404 属正常（云端还没有快照）。请先在另一端点「上传快照」；若已上传仍 404，请检查 endpoint 是否包含已存在的目录与文件名。",
    };
  }

  if (status === "409" || /conflict|冲突|sha.*(mismatch|不匹配)/.test(text)) {
    return {
      title: "云端版本冲突（409）",
      suggestion:
        "另一端刚刚也上传过快照，或文件被同时修改。请稍等几秒重试；若持续冲突，先在另一端下载快照备份，本机再上传覆盖。",
    };
  }

  if (status === "413" || /too large|payload too large|实体过大|超过.*限制|size.*exceed/.test(text)) {
    return {
      title: "快照体积超过服务端限制（413）",
      suggestion:
        "请在导出时关闭「包含学习进度」，或先清理历史快照/无用附件再同步。坚果云与 GitHub 对单文件体积的限制不同，可换用 GitHub 私有仓库。",
    };
  }

  if (status === "422" || /unprocessable|无法处理/.test(text)) {
    return {
      title: "请求内容被服务端拒绝（422）",
      suggestion: isGithub
        ? "GitHub 常见于空仓库或无有效分支：请先创建 README 初始化 main 分支，再重试上传。"
        : "请确认上传内容为合法 UTF-8 JSON，且 endpoint 指向文件而不是目录。",
    };
  }

  if (status === "429" || /rate limit|too many requests|限流|请求过于频繁/.test(text)) {
    return {
      title: "请求过于频繁，已被限流（429）",
      suggestion:
        "云服务商已触发限流。请等待 5–10 分钟后重试；GitHub 未认证请求限制更严，使用 Token 可提高额度。",
    };
  }

  if (/^5\d{2}$/.test(status) || /internal server error|bad gateway|service unavailable|gateway timeout/.test(text)) {
    return {
      title: "云服务端暂时异常（5xx）",
      suggestion:
        "错误来自服务商一侧，通常与配置无关。请稍后重试，并查看服务商状态页；若长时间不可用，可先切换另一套预设（GitHub ↔ 坚果云）。",
    };
  }

  if (
    /timeout|timed out|超时|failed to fetch|networkerror|network error|网络|enotfound|eai_again|econnrefused|offline|断网/.test(
      text
    )
  ) {
    return {
      title: "网络不可达或请求超时",
      suggestion:
        "请检查网络、代理与 HTTPS 证书；跨域失败在浏览器里也常显示 Failed to fetch。iOS 端请确认域名未被 ATS 拦截，桌面端可先换用手机热点验证。",
    };
  }

  return {
    title: "同步失败（未匹配到常见错误）",
    suggestion: isGithub
      ? `请核对 owner / repo / branch / 文件路径，并确认 Token 具备该私有仓库 Contents 读写权限。原始报错：${raw.slice(0, 240)}`
      : `请核对 WebDAV 完整文件 URL（含目录与 .json 文件名）、账号与应用密码。原始报错：${raw.slice(0, 240)}`,
  };
}
