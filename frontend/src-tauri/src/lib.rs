use serde::{Deserialize, Serialize};
#[cfg(any(target_os = "macos", target_os = "ios", test))]
use std::collections::BTreeSet;
use std::collections::HashMap;
#[cfg(not(mobile))]
use std::collections::HashSet;
#[cfg(any(target_os = "macos", target_os = "ios", test))]
use std::io::Read;
#[cfg(not(mobile))]
use std::net::{SocketAddr, TcpStream};
#[cfg(not(mobile))]
use std::net::{IpAddr, Ipv4Addr, ToSocketAddrs};
use std::path::{Path, PathBuf};
#[cfg(not(mobile))]
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
#[cfg(not(mobile))]
use std::time::Duration;
#[cfg(any(not(mobile), target_os = "ios", test))]
use std::time::UNIX_EPOCH;

#[cfg(target_os = "ios")]
use objc2_foundation::{NSString, NSURL};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(any(target_os = "macos", target_os = "ios"))]
use tauri::Emitter;
use tauri::Manager;
use tauri_plugin_opener::OpenerExt;

mod ota;

#[cfg(not(mobile))]
const BACKEND_ADDR: &str = "127.0.0.1:8000";
#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;
const MAX_IMPORT_FILE_BYTES: u64 = 30 * 1024 * 1024;
const MAX_ZIP_ARCHIVE_BYTES: u64 = 80 * 1024 * 1024;
#[cfg(any(target_os = "macos", target_os = "ios", test))]
const MAX_ZIP_EXTRACTED_BYTES: u64 = 50 * 1024 * 1024;
const MAX_PENDING_OPEN_FILES: usize = 24;
#[cfg(not(mobile))]
const MAX_IMPORT_BATCH_FILES: usize = 20;
const ALLOWED_EXTS: &[&str] = &[
    "pdf", "doc", "docx", "txt", "md", "json", "xlsx", "csv", "html", "htm", "png", "jpg", "jpeg",
    "webp", "heic", "xml", "zip",
];

#[derive(Debug, Clone, Serialize)]
struct LocalWechatFileEntry {
    name: String,
    path: String,
    ext: String,
    size_bytes: u64,
    modified_ms: u64,
    source_hint: String,
}

#[derive(Debug, Clone, Serialize)]
struct PendingOpenFilePayload {
    name: String,
    mime: String,
    base64: String,
    size_bytes: u64,
    source_path: Option<String>,
}

#[derive(Serialize)]
struct DesktopWechatRootInfo {
    path: String,
    source_hint: &'static str,
    exists: bool,
}

#[derive(Default)]
struct PendingOpenFiles(Mutex<Vec<PendingOpenFilePayload>>);

#[derive(Default)]
struct PendingOpenFileErrors(Mutex<Vec<String>>);

#[derive(Default)]
struct OpenInDebugLog(Mutex<Vec<String>>);

#[cfg(any(target_os = "ios", test))]
impl OpenInDebugLog {
    fn push(&self, msg: impl std::fmt::Display) {
        let timestamp = std::time::SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();
        if let Ok(mut log) = self.0.lock() {
            log.push(format!("[{timestamp}] {msg}"));
            let overflow = log.len().saturating_sub(20);
            log.drain(..overflow);
        }
    }
}

#[cfg(any(target_os = "macos", target_os = "ios", test))]
impl PendingOpenFileErrors {
    fn record(&self, errors: impl IntoIterator<Item = String>) {
        if let Ok(mut pending) = self.0.lock() {
            for error in errors {
                if !pending.contains(&error) {
                    pending.push(error);
                }
            }
            let overflow = pending.len().saturating_sub(8);
            pending.drain(..overflow);
        }
    }
}

fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(((input.len() + 2) / 3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3F) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((triple >> 6) & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(triple & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

fn normalized_ext(path: &Path) -> Option<String> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    if ALLOWED_EXTS.contains(&ext.as_str()) {
        Some(ext)
    } else {
        None
    }
}

fn mime_for_ext(ext: &str) -> &'static str {
    match ext {
        "pdf" => "application/pdf",
        "doc" => "application/msword",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "txt" => "text/plain",
        "md" => "text/markdown",
        "json" => "application/json",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "csv" => "text/csv",
        "html" | "htm" => "text/html",
        "xml" => "application/xml",
        "zip" => "application/zip",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "heic" => "image/heic",
        _ => "application/octet-stream",
    }
}

fn read_allowed_file_payload(path: &Path) -> Result<PendingOpenFilePayload, String> {
    let ext = normalized_ext(path)
        .ok_or_else(|| "暂不支持该文件类型导入，请转为 docx/pdf/txt/图片后重试".to_string())?;
    let meta = std::fs::metadata(path).map_err(|e| format!("无法读取文件信息: {e}"))?;
    if !meta.is_file() {
        return Err("目标路径不是文件".to_string());
    }
    if meta.len() == 0 {
        return Err("文件内容为空".to_string());
    }
    let (limit, limit_mb) = if ext == "zip" {
        (MAX_ZIP_ARCHIVE_BYTES, 80)
    } else {
        (MAX_IMPORT_FILE_BYTES, 30)
    };
    if meta.len() > limit {
        return Err(format!("单文件超过 {limit_mb}MB 上限，请拆分后导入"));
    }
    let bytes = std::fs::read(path).map_err(|e| format!("读取文件失败: {e}"))?;
    let name = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("wechat_file")
        .to_string();
    Ok(PendingOpenFilePayload {
        name,
        mime: mime_for_ext(&ext).to_string(),
        base64: encode_base64(&bytes),
        size_bytes: bytes.len() as u64,
        source_path: Some(path.to_string_lossy().to_string()),
    })
}

#[cfg(any(target_os = "macos", target_os = "ios", test))]
fn read_open_file_payloads(
    path: &Path,
) -> Result<(Vec<PendingOpenFilePayload>, Vec<String>), String> {
    if !path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("zip")) {
        return read_allowed_file_payload(path).map(|payload| (vec![payload], Vec::new()));
    }

    let file = std::fs::File::open(path).map_err(|error| format!("无法打开 ZIP：{error}"))?;
    let metadata = file.metadata().map_err(|error| format!("无法读取 ZIP 文件信息：{error}"))?;
    if !metadata.is_file() || metadata.len() > MAX_ZIP_ARCHIVE_BYTES {
        return Err("ZIP 必须是文件且不超过 80 MB".into());
    }
    let mut archive = zip::ZipArchive::new(file).map_err(|error| format!("无法读取 ZIP：{error}"))?;
    let mut extensions = BTreeSet::new();
    let mut unsupported = BTreeSet::new();
    let mut candidates = Vec::new();
    for index in 0..archive.len() {
        let entry = archive.by_index_raw(index).map_err(|error| format!("无法读取 ZIP 条目：{error}"))?;
        if entry.is_dir() || entry.is_symlink() {
            continue;
        }
        let name = decode_zip_entry_name(entry.name_raw(), entry.name());
        let mut parts = name.rsplit(['/', '\\']);
        let name_only = parts.next().unwrap_or_default();
        let ext = Path::new(name_only).extension().and_then(|ext| ext.to_str())
            .map_or_else(|| "无后缀".into(), |ext| ext.to_ascii_lowercase());
        extensions.insert(ext.clone());
        if name_only.is_empty()
            || name.starts_with(['/', '\\'])
            || name.contains('\0')
            || name.split(['/', '\\']).any(|part| part == ".." || part.contains(':'))
            || std::iter::once(name_only).chain(parts).any(|part| {
                matches!(part, "__MACOSX" | ".DS_Store") || part.starts_with("._")
            })
        {
            continue;
        }
        if ext == "zip" || !ALLOWED_EXTS.contains(&ext.as_str()) {
            unsupported.insert(ext);
            continue;
        }
        let priority = match ext.as_str() {
            "html" | "htm" | "txt" | "xml" | "json" | "md" | "csv" => 0,
            "pdf" | "docx" | "doc" | "xlsx" => 1,
            _ => 2,
        };
        candidates.push((priority, index, name_only.to_owned(), ext, entry.size()));
    }
    candidates.sort_unstable_by_key(|&(priority, index, ..)| (priority, index));

    let mut files = Vec::new();
    let mut total_size = 0;
    let mut limited = 0;
    for (_, index, name, ext, size) in candidates {
        if size == 0 || size > MAX_IMPORT_FILE_BYTES || total_size + size > MAX_ZIP_EXTRACTED_BYTES
            || files.len() == MAX_PENDING_OPEN_FILES
        {
            limited += 1;
            continue;
        }
        let entry = archive.by_index(index).map_err(|error| format!("无法解压 {name}：{error}"))?;
        let mut bytes = Vec::new();
        entry.take(size + 1).read_to_end(&mut bytes)
            .map_err(|error| format!("无法解压 {name}：{error}"))?;
        if bytes.len() as u64 != size {
            return Err(format!("ZIP 条目 {name} 的解压大小与声明不符"));
        }
        total_size += size;
        files.push(PendingOpenFilePayload {
            name,
            mime: mime_for_ext(&ext).into(),
            base64: encode_base64(&bytes),
            size_bytes: size,
            source_path: Some(path.to_string_lossy().into_owned()),
        });
    }

    if files.is_empty() {
        let contained = extensions.into_iter().collect::<Vec<_>>().join("、");
        let contained = if contained.is_empty() { "无" } else { &contained };
        return Err(format!("ZIP 内没有可导入文件（含文件后缀：{contained}）。请确认文件格式和大小。"));
    }
    let mut warnings = Vec::new();
    if !unsupported.is_empty() {
        let skipped = unsupported.into_iter().collect::<Vec<_>>().join("、");
        warnings.push(format!("ZIP 已跳过不支持的文件类型：{skipped}"));
    }
    if limited > 0 {
        warnings.push(format!("ZIP 已跳过 {limited} 个空文件或超限文件（单份 30 MB、总计 50 MB、最多 24 份）"));
    }
    Ok((files, warnings))
}

#[cfg(any(target_os = "macos", target_os = "ios", test))]
fn decode_zip_entry_name(raw: &[u8], fallback: &str) -> String {
    let name = std::str::from_utf8(raw).unwrap_or(fallback);
    if name.is_ascii() {
        return name.to_owned();
    }

    const CP437_HIGH: &str = concat!(
        "ÇüéâäàåçêëèïîìÄÅ",
        "ÉæÆôöòûùÿÖÜ¢£¥₧ƒ",
        "áíóúñÑªº¿⌐¬½¼¡«»",
        "░▒▓│┤╡╢╖╕╣║╗╝╜╛┐",
        "└┴┬├─┼╞╟╚╔╩╦╠═╬╧",
        "╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀",
        "αßΓπΣσµτΦΘΩδ∞φε∩",
        "≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ",
    );
    let bytes: Option<Vec<u8>> = name.chars().map(|ch| match ch {
        ch if ch.is_ascii() => Some(ch as u8),
        // Observed ZIP filenames use Greek mu in place of the CP437 micro sign.
        'μ' => Some(0xe6),
        ch => CP437_HIGH.chars().position(|entry| entry == ch).map(|index| 0x80 + index as u8),
    }).collect();
    if let Some(decoded) = bytes.and_then(|bytes| String::from_utf8(bytes).ok()) {
        if !decoded.chars().any(char::is_control) && decoded.chars().any(|ch| {
            (ch.is_alphabetic() && matches!(ch as u32,
                0x3400..=0x9fff | 0xf900..=0xfaff | 0x20000..=0x323af))
                || "、。〈〉《》「」『』【】〔〕，．：；！？".contains(ch)
        }) {
            return decoded;
        }
    }
    name.to_owned()
}

#[cfg(any(target_os = "macos", target_os = "ios", test))]
fn named_open_file_error(path: &Path, error: &str) -> String {
    let name = path.file_name().unwrap_or(path.as_os_str()).to_string_lossy();
    format!("「{name}」{error}")
}

#[cfg(test)]
fn drain_inbox_dir(inbox_dir: &Path) -> (Vec<PendingOpenFilePayload>, Vec<String>) {
    scan_inbox_dir(inbox_dir, MAX_PENDING_OPEN_FILES)
        .map(|(payloads, errors, _)| (payloads, errors))
        .unwrap_or_default()
}

#[cfg(any(target_os = "ios", test))]
fn scan_inbox_dir(
    inbox_dir: &Path,
    limit: usize,
) -> std::io::Result<(Vec<PendingOpenFilePayload>, Vec<String>, usize)> {
    let entries = std::fs::read_dir(inbox_dir)?;
    let mut files: Vec<_> = entries
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name();
            let name = name.to_string_lossy();
            if name.starts_with('.') || name.starts_with("~$") {
                return None;
            }
            let metadata = entry.metadata().ok()?;
            metadata.is_file().then(|| (metadata.modified().ok(), entry.path()))
        })
        .collect();
    files.sort_unstable();
    let found = files.len();

    let mut payloads = Vec::new();
    let mut errors = Vec::new();
    for (_, path) in files.into_iter().take(MAX_PENDING_OPEN_FILES) {
        if payloads.len() == limit {
            break;
        }
        match read_open_file_payloads(&path) {
            Ok((files, warnings)) => {
                if payloads.len() + files.len() > limit {
                    break;
                }
                payloads.extend(files);
                errors.extend(warnings.iter().map(|warning| named_open_file_error(&path, warning)));
            }
            Err(error) => errors.push(named_open_file_error(&path, &error)),
        }
        let _ = std::fs::remove_file(&path);
    }
    Ok((payloads, errors, found))
}

#[cfg(target_os = "ios")]
struct SecurityScopedAccess<'a>(&'a NSURL);

#[cfg(target_os = "ios")]
impl SecurityScopedAccess<'_> {
    fn start(url: &NSURL) -> Option<SecurityScopedAccess<'_>> {
        // The retained NSURL outlives the guard, and only a successful start needs a stop.
        unsafe { url.startAccessingSecurityScopedResource() }.then(|| SecurityScopedAccess(url))
    }
}

#[cfg(target_os = "ios")]
impl Drop for SecurityScopedAccess<'_> {
    fn drop(&mut self) {
        unsafe { self.0.stopAccessingSecurityScopedResource() };
    }
}

#[cfg(target_os = "ios")]
fn ios_inbox_directories(app: &tauri::AppHandle, debug: &OpenInDebugLog) -> Vec<PathBuf> {
    let mut directories = Vec::new();
    match app.path().document_dir() {
        Ok(path) => directories.push(path.join("Inbox")),
        Err(error) => debug.push(format_args!("无法获取 Documents 路径：{error}")),
    }
    if let Some(home) = std::env::var_os("HOME") {
        let inbox = PathBuf::from(home).join("Documents").join("Inbox");
        if !directories.contains(&inbox) {
            directories.push(inbox);
        }
    }
    directories
}

#[cfg(any(target_os = "macos", target_os = "ios"))]
fn enqueue_opened_urls(app_handle: &tauri::AppHandle, urls: Vec<tauri::Url>) {
    let files = app_handle.state::<PendingOpenFiles>();
    let errors = app_handle.state::<PendingOpenFileErrors>();
    #[cfg(target_os = "ios")]
    let debug = app_handle.state::<OpenInDebugLog>();
    let mut ready = false;
    for url in urls {
        #[cfg(target_os = "ios")]
        let (parent, name) = {
            let mut segments = url.path_segments().into_iter().flatten().rev()
                .filter(|segment| !segment.is_empty());
            let name = segments.next().unwrap_or("未知文件");
            let parent = segments.next().unwrap_or("");
            debug.push(format_args!("收到 URL scheme={} parent={parent:?} file={name:?}", url.scheme()));
            (parent, name)
        };
        if url.scheme() != "file" {
            continue;
        }
        ready = true;
        let Ok(path) = url.to_file_path() else {
            #[cfg(target_os = "ios")]
            debug.push(format_args!("无法转换本地路径 parent={parent:?} file={name:?}"));
            let name = url.path_segments().and_then(|mut parts| parts.next_back()).unwrap_or("未知文件");
            errors.record([format!("「{name}」无法转换为本地文件路径")]);
            continue;
        };
        #[cfg(target_os = "ios")]
        let nsurl = NSURL::URLWithString(&NSString::from_str(url.as_str()));
        #[cfg(target_os = "ios")]
        let _scope = {
            let access = nsurl.as_deref().and_then(SecurityScopedAccess::start);
            let result = match (nsurl.is_some(), access.is_some()) {
                (_, true) => "已授权",
                (true, false) => "未获得额外授权，尝试直接读取",
                (false, false) => "NSURL 创建失败，尝试直接读取",
            };
            debug.push(format_args!("Security-Scoped {result} file={name:?}"));
            access
        };
        let result = read_open_file_payloads(&path);
        #[cfg(target_os = "ios")]
        let in_inbox = ios_inbox_directories(app_handle, &debug)
            .iter()
            .any(|inbox| path.starts_with(inbox));
        #[cfg(target_os = "macos")]
        let in_inbox = app_handle.path().app_data_dir()
            .is_ok_and(|directory| path.starts_with(directory.join("Inbox")));
        if in_inbox {
            let _ = std::fs::remove_file(&path);
        }
        match result {
            Ok((payloads, warnings)) => {
                #[cfg(target_os = "ios")]
                debug.push(format_args!("读取成功 file={name:?} 取得 {} 份资料", payloads.len()));
                errors.record(warnings.iter().map(|warning| named_open_file_error(&path, warning)));
                if let Ok(mut guard) = files.0.lock() {
                    let overflow = (guard.len() + payloads.len()).saturating_sub(MAX_PENDING_OPEN_FILES);
                    guard.drain(..overflow);
                    guard.extend(payloads.iter().cloned());
                }
                for payload in payloads {
                    let _ = app_handle.emit("zsb-open-file", payload);
                }
            }
            Err(error) => {
                #[cfg(target_os = "ios")]
                debug.push(format_args!("读取失败 file={name:?} {error}"));
                errors.record([named_open_file_error(&path, &error)]);
            }
        }
    }
    if ready {
        if let Some(win) = app_handle.get_webview_window("main") {
            let _ = win.eval("window.dispatchEvent(new CustomEvent('zsb-open-file-ready'));");
        }
    }
}

#[tauri::command]
fn take_pending_open_files(
    app: tauri::AppHandle,
    state: tauri::State<'_, PendingOpenFiles>,
) -> Vec<PendingOpenFilePayload> {
    let files = state
        .0
        .lock()
        .map(|mut guard| std::mem::take(&mut *guard))
        .unwrap_or_default();
    #[cfg(target_os = "ios")]
    {
        let mut files = files;
        let debug = app.state::<OpenInDebugLog>();
        let pending_errors = app.state::<PendingOpenFileErrors>();
        for inbox in ios_inbox_directories(&app, &debug) {
            match scan_inbox_dir(&inbox, MAX_PENDING_OPEN_FILES.saturating_sub(files.len())) {
                Ok((payloads, errors, found)) => {
                    debug.push(format_args!(
                        "扫描 Inbox {inbox:?}，发现 {found} 个文件，读取成功 {}，失败 {}",
                        payloads.len(), errors.len()
                    ));
                    for error in &errors {
                        debug.push(error);
                    }
                    for payload in &payloads {
                        let _ = app.emit("zsb-open-file", payload);
                    }
                    files.extend(payloads);
                    pending_errors.record(errors);
                }
                Err(error) => debug.push(format_args!("扫描 Inbox {inbox:?} 失败：{error}")),
            }
        }
        let mut unique: Vec<PendingOpenFilePayload> = Vec::new();
        for file in files {
            if !unique.iter().any(|other| other.name == file.name && other.base64 == file.base64) {
                unique.push(file);
            }
        }
        unique
    }
    #[cfg(not(target_os = "ios"))]
    {
        let _ = app;
        files
    }
}

#[tauri::command]
fn take_pending_open_file_errors(state: tauri::State<'_, PendingOpenFileErrors>) -> Vec<String> {
    if let Ok(mut guard) = state.0.lock() {
        std::mem::take(&mut *guard)
    } else {
        Vec::new()
    }
}

#[tauri::command]
fn get_open_in_debug_log(state: tauri::State<'_, OpenInDebugLog>) -> Vec<String> {
    state.0.lock().map(|log| log.clone()).unwrap_or_default()
}

#[cfg(all(not(mobile), target_os = "windows"))]
fn windows_wechat_root(documents: Option<&Path>) -> Option<PathBuf> {
    use std::ffi::c_void;
    use std::ptr;

    #[link(name = "advapi32")]
    extern "system" {
        fn RegGetValueW(
            key: *mut c_void,
            sub_key: *const u16,
            value: *const u16,
            flags: u32,
            value_type: *mut u32,
            data: *mut c_void,
            size_bytes: *mut u32,
        ) -> i32;
    }

    const HKEY_CURRENT_USER: i32 = 0x80000001_u32 as i32;
    const RRF_RT_REG_SZ: u32 = 0x00000002;
    const RRF_RT_REG_EXPAND_SZ: u32 = 0x00000004;
    let key: Vec<u16> = "Software\\Tencent\\WeChat\0".encode_utf16().collect();
    let name: Vec<u16> = "FileSavePath\0".encode_utf16().collect();
    let mut value = vec![0u16; 32_768];
    let mut size_bytes = (value.len() * std::mem::size_of::<u16>()) as u32;
    // RegGetValueW takes terminated UTF-16 strings and the output buffer size in bytes.
    let status = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER as isize as *mut c_void,
            key.as_ptr(),
            name.as_ptr(),
            RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ,
            ptr::null_mut(),
            value.as_mut_ptr().cast(),
            &mut size_bytes,
        )
    };
    if status != 0 {
        return None;
    }
    let path = String::from_utf16(&value[..value.iter().position(|&unit| unit == 0)?]).ok()?;
    if path.trim().eq_ignore_ascii_case("MyDocument:") {
        return documents.map(Path::to_path_buf);
    }
    let path = PathBuf::from(path.trim());
    path.is_absolute().then_some(path)
}

#[cfg(not(mobile))]
#[derive(Clone, Copy)]
enum WechatRootKind {
    #[cfg(target_os = "windows")]
    Registry,
    Wechat3,
    Wechat4,
    Downloads,
}

#[cfg(not(mobile))]
impl WechatRootKind {
    fn source_hint(self) -> &'static str {
        match self {
            #[cfg(target_os = "windows")]
            Self::Registry => "微信注册表存储目录",
            Self::Wechat3 => "微信 3.x 聊天文件",
            Self::Wechat4 => "微信 4.x 聊天文件",
            Self::Downloads => "系统下载目录",
        }
    }
}

#[cfg(not(mobile))]
fn unique_path_key(path: &Path) -> PathBuf {
    let path = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    #[cfg(target_os = "windows")]
    let path = PathBuf::from(path.to_string_lossy().to_lowercase());
    path
}

#[cfg(not(mobile))]
fn desktop_wechat_roots(app: &tauri::AppHandle) -> Vec<(PathBuf, WechatRootKind)> {
    let mut roots = Vec::new();
    let documents = app.path().document_dir().ok();
    #[cfg(target_os = "windows")]
    if let Some(path) = windows_wechat_root(documents.as_deref()) {
        roots.push((path, WechatRootKind::Registry));
    }
    if let Some(path) = documents {
        roots.push((path.join("WeChat Files"), WechatRootKind::Wechat3));
        roots.push((path.join("xwechat_files"), WechatRootKind::Wechat4));
    }
    if let Ok(path) = app.path().download_dir() {
        roots.push((path, WechatRootKind::Downloads));
    }
    let mut seen = HashSet::new();
    roots.retain(|(path, _)| seen.insert(unique_path_key(path)));
    roots
}

#[cfg(not(mobile))]
fn collect_account_dirs(
    root: &Path,
    layouts: &[(&str, &'static str)],
    roots: &mut Vec<(PathBuf, &'static str)>,
) {
    let Ok(entries) = std::fs::read_dir(root) else {
        return;
    };
    for entry in entries.flatten() {
        for &(relative_path, hint) in layouts {
            let file_dir = entry.path().join(relative_path);
            if file_dir.is_dir() {
                roots.push((file_dir, hint));
            }
        }
    }
}

#[cfg(not(mobile))]
fn collect_candidate_roots(
    app: &tauri::AppHandle,
    custom_dir: Option<String>,
) -> Vec<(PathBuf, &'static str)> {
    if let Some(dir) = custom_dir
        .as_deref()
        .map(str::trim)
        .filter(|dir| !dir.is_empty())
    {
        let path = PathBuf::from(dir);
        return path
            .is_dir()
            .then_some((path, "自定义目录"))
            .into_iter()
            .collect();
    }

    let wx3 = [
        ("FileStorage/File", "微信 3.x 聊天文件"),
        ("FileStorage/Fav", "微信 3.x 收藏附件"),
    ];
    let wx4 = [("msg/file", "微信 4.x 聊天文件")];
    let mut roots = Vec::new();
    for (path, kind) in desktop_wechat_roots(app) {
        match kind {
            WechatRootKind::Wechat3 => collect_account_dirs(&path, &wx3, &mut roots),
            WechatRootKind::Wechat4 => collect_account_dirs(&path, &wx4, &mut roots),
            WechatRootKind::Downloads => roots.push((path, kind.source_hint())),
            #[cfg(target_os = "windows")]
            WechatRootKind::Registry => {
                let start = roots.len();
                collect_account_dirs(&path.join("WeChat Files"), &wx3, &mut roots);
                collect_account_dirs(&path.join("xwechat_files"), &wx4, &mut roots);
                let documents = app.path().document_dir().ok();
                // FileSavePath can name a storage parent. Avoid recursively scanning the whole drive or Documents.
                if path.parent().is_some() && documents.as_deref() != Some(path.as_path()) {
                    collect_account_dirs(&path, &wx3, &mut roots);
                    collect_account_dirs(&path, &wx4, &mut roots);
                    if roots.len() == start && path.is_dir() {
                        roots.push((path, kind.source_hint()));
                    }
                }
            }
        }
    }
    let mut seen = HashSet::new();
    roots.retain(|(path, _)| seen.insert(unique_path_key(path)));
    roots
}

#[cfg(not(any(target_os = "ios", target_os = "android")))]
#[tauri::command]
async fn pick_wechat_files(app: tauri::AppHandle) -> Result<Vec<PendingOpenFilePayload>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = rfd::FileDialog::new()
            .set_title("选择微信文件")
            .add_filter("可导入的文件", ALLOWED_EXTS);
        if let Some((root, _)) = collect_candidate_roots(&app, None)
            .into_iter()
            .find(|(path, _)| path.is_dir())
        {
            dialog = dialog.set_directory(root);
        }
        dialog
            .pick_files()
            .unwrap_or_default()
            .iter()
            .take(MAX_IMPORT_BATCH_FILES)
            .filter_map(|path| read_allowed_file_payload(path).ok())
            .collect()
    })
    .await
    .map_err(|error| format!("无法打开微信文件选择器: {error}"))
}

#[cfg(any(target_os = "ios", target_os = "android"))]
#[tauri::command]
fn pick_wechat_files() -> Vec<PendingOpenFilePayload> {
    Vec::new()
}

#[tauri::command]
fn get_desktop_wechat_roots(app: tauri::AppHandle) -> Vec<DesktopWechatRootInfo> {
    #[cfg(mobile)]
    {
        let _ = app;
        Vec::new()
    }
    #[cfg(not(mobile))]
    {
        desktop_wechat_roots(&app)
            .into_iter()
            .map(|(path, kind)| DesktopWechatRootInfo {
                path: path.to_string_lossy().into_owned(),
                source_hint: kind.source_hint(),
                exists: path.is_dir(),
            })
            .collect()
    }
}

#[cfg(not(mobile))]
fn walk_wechat_dir(
    dir: &Path,
    source_hint: &str,
    depth: usize,
    visited: &mut usize,
    scanned_dirs: &mut HashSet<PathBuf>,
    out: &mut Vec<LocalWechatFileEntry>,
) {
    if depth > 5 || *visited >= 3000 || !scanned_dirs.insert(unique_path_key(dir)) {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        if *visited >= 3000 {
            break;
        }
        *visited += 1;
        let path = entry.path();
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if meta.is_dir() {
            walk_wechat_dir(&path, source_hint, depth + 1, visited, scanned_dirs, out);
            continue;
        }
        if !meta.is_file() || meta.len() == 0 {
            continue;
        }
        let Some(name) = path.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        if name.starts_with("~$") || name.starts_with('.') {
            continue;
        }
        let Some(ext) = normalized_ext(&path) else {
            continue;
        };
        let limit = if ext == "zip" { MAX_ZIP_ARCHIVE_BYTES } else { MAX_IMPORT_FILE_BYTES };
        if meta.len() > limit {
            continue;
        }
        let modified_ms = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        out.push(LocalWechatFileEntry {
            name: name.to_string(),
            path: path.to_string_lossy().to_string(),
            ext,
            size_bytes: meta.len(),
            modified_ms,
            source_hint: source_hint.to_string(),
        });
    }
}

#[tauri::command]
fn scan_wechat_files(
    app: tauri::AppHandle,
    custom_dir: Option<String>,
    limit: Option<usize>,
) -> Result<Vec<LocalWechatFileEntry>, String> {
    #[cfg(mobile)]
    {
        let _ = (app, custom_dir, limit);
        return Ok(Vec::new());
    }
    #[cfg(not(mobile))]
    {
        let roots = collect_candidate_roots(&app, custom_dir);
        let mut results = Vec::new();
        let mut visited = 0usize;
        let mut scanned_dirs = HashSet::new();
        for (root, hint) in roots {
            walk_wechat_dir(
                &root,
                hint,
                0,
                &mut visited,
                &mut scanned_dirs,
                &mut results,
            );
        }
        results.sort_by(|a, b| b.modified_ms.cmp(&a.modified_ms));
        results.truncate(limit.unwrap_or(60).min(200));
        Ok(results)
    }
}

#[tauri::command]
fn read_local_import_file(path: String) -> Result<PendingOpenFilePayload, String> {
    #[cfg(mobile)]
    {
        let _ = path;
        return Err("移动端请通过微信「用其他应用打开」或系统文件选择器导入".to_string());
    }
    #[cfg(not(mobile))]
    {
        let target = PathBuf::from(path.trim());
        read_allowed_file_payload(&target)
    }
}

#[tauri::command]
fn read_local_import_files_batch(paths: Vec<String>) -> Vec<PendingOpenFilePayload> {
    #[cfg(mobile)]
    {
        let _ = paths;
        Vec::new()
    }
    #[cfg(not(mobile))]
    paths
        .into_iter()
        .take(MAX_IMPORT_BATCH_FILES)
        .filter_map(|path| read_local_import_file(path).ok())
        .collect()
}

#[cfg(not(mobile))]
struct BackendChild(Mutex<Option<Child>>);

#[cfg(not(mobile))]
fn is_backend_alive() -> bool {
    let addr: SocketAddr = BACKEND_ADDR.parse().unwrap();
    TcpStream::connect_timeout(&addr, Duration::from_millis(250)).is_ok()
}

#[cfg(not(mobile))]
fn resolve_db_path() -> PathBuf {
    let base = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|| std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")));
    let dir = base.join("Zsb");
    let _ = std::fs::create_dir_all(&dir);
    dir.join("zsb.db")
}

#[cfg(not(mobile))]
fn find_workspace_backend(start: &Path) -> Option<PathBuf> {
    let mut cur = Some(start);
    for _ in 0..6 {
        if let Some(dir) = cur {
            let candidate = dir.join("backend");
            if candidate.join("app").join("main.py").exists() {
                return Some(candidate);
            }
            cur = dir.parent();
        }
    }
    None
}

#[cfg(not(mobile))]
fn spawn_local_backend(db_path: &Path) -> Option<Child> {
    if is_backend_alive() {
        return None;
    }

    // 1. 优先查找同目录打包的独立可执行后端 zsb-backend.exe
    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(exe_dir) = exe_path.parent() {
            let sidecar = exe_dir.join("zsb-backend.exe");
            if sidecar.exists() {
                let mut cmd = Command::new(sidecar);
                cmd.env("ZSB_DB_PATH", db_path)
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null());
                #[cfg(target_os = "windows")]
                cmd.creation_flags(CREATE_NO_WINDOW);
                if let Ok(child) = cmd.spawn() {
                    return Some(child);
                }
            }
        }
    }

    // 2. 回退至工作区 backend\.venv\Scripts\python.exe 启动 uvicorn
    let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
    let backend_dir = find_workspace_backend(&cwd)?;
    let venv_py = backend_dir
        .join(".venv")
        .join("Scripts")
        .join("python.exe");
    let python_bin = if venv_py.exists() {
        venv_py
    } else {
        PathBuf::from("python")
    };

    let mut cmd = Command::new(python_bin);
    cmd.current_dir(&backend_dir)
        .args([
            "-m",
            "uvicorn",
            "app.main:app",
            "--host",
            "127.0.0.1",
            "--port",
            "8000",
        ])
        .env("ZSB_DB_PATH", db_path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);

    cmd.spawn().ok()
}

#[cfg(not(mobile))]
fn stop_backend(state: &BackendChild) {
    if let Ok(mut guard) = state.0.lock() {
        if let Some(mut child) = guard.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

fn allowed_external_url(url: &str) -> bool {
    const RELEASE_REPO: &str = "https://github.com/li2nengnai/ZSB";
    !url.chars().any(|ch| ch.is_whitespace() || ch.is_control() || ch == '\\')
        && (["weixin://", "wechat://", "shareddocuments://"]
            .iter()
            .any(|prefix| url.starts_with(prefix))
            || url.strip_prefix(RELEASE_REPO).is_some_and(|suffix| {
                suffix.is_empty() || suffix.starts_with(['/', '?', '#'])
            }))
}

#[tauri::command]
fn open_external_url(app: tauri::AppHandle, url: String) -> Result<(), String> {
    if !allowed_external_url(&url) {
        return Err("不支持打开该外部链接".into());
    }
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|_| "无法打开外部链接".into())
}

#[derive(Deserialize)]
#[cfg_attr(mobile, allow(dead_code))]
struct DesktopAiHttpRequest {
    method: String,
    url: String,
    #[serde(default)]
    headers: HashMap<String, String>,
    body: Option<String>,
    timeout_ms: Option<u64>,
}

#[derive(Serialize)]
struct DesktopAiHttpResponse {
    status: u16,
    ok: bool,
    body: String,
    latency_ms: u64,
}

#[cfg(not(mobile))]
fn is_public_ai_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => {
            let [a, b, c, _] = ip.octets();
            !(matches!(a, 0 | 10 | 127 | 224..=255)
                || (a == 100 && (64..=127).contains(&b))
                || (a == 169 && b == 254)
                || (a == 172 && (16..=31).contains(&b))
                || (a == 192 && ((b == 0 && (c == 0 || c == 2)) || b == 168))
                || (a == 198 && (matches!(b, 18 | 19) || (b == 51 && c == 100)))
                || (a == 203 && b == 0 && c == 113))
        }
        IpAddr::V6(ip) => {
            let [a, b, ..] = ip.segments();
            (0x2000..0x4000).contains(&a)
                && !(a == 0x2001 && (b < 0x200 || b == 0xdb8))
                && !matches!(a, 0x2002 | 0x3fff)
        }
    }
}

#[cfg(not(mobile))]
fn validate_desktop_ai_url(raw: &str) -> Result<reqwest::Url, String> {
    let denied = || "AI 请求仅支持本地回环地址或公网 HTTPS".to_string();
    let (_, address) = raw.split_once("://").ok_or_else(denied)?;
    let authority = address.split(['/', '?', '#']).next().unwrap_or_default();
    if raw.chars().any(|ch| ch.is_whitespace() || ch.is_control() || ch == '\\')
        || authority.is_empty()
        || authority.contains('@')
    {
        return Err(denied());
    }
    let url = reqwest::Url::parse(raw).map_err(|_| denied())?;
    let host = url.host_str().ok_or_else(denied)?;
    let allowed = if matches!(host, "localhost" | "127.0.0.1") {
        let original_host = authority.split(':').next().unwrap_or_default();
        matches!(url.scheme(), "http" | "https") && original_host.eq_ignore_ascii_case(host)
    } else if url.scheme() != "https" {
        false
    } else {
        match host.trim_matches(['[', ']']).parse::<IpAddr>() {
            Ok(ip) => is_public_ai_ip(ip),
            Err(_) => {
            let name = host.trim_end_matches('.');
            name.contains('.')
                && ![".localhost", ".local", ".internal", ".home.arpa"]
                    .iter()
                    .any(|suffix| name.ends_with(suffix))
            }
        }
    };
    if !allowed || url.fragment().is_some() {
        return Err(denied());
    }
    Ok(url)
}

#[cfg(not(mobile))]
struct AiDnsResolver;

#[cfg(not(mobile))]
impl reqwest::dns::Resolve for AiDnsResolver {
    fn resolve(&self, name: reqwest::dns::Name) -> reqwest::dns::Resolving {
        Box::pin(async move {
            let addresses = tauri::async_runtime::spawn_blocking(move || {
                let host = name.as_str();
                if host == "localhost" {
                    return Ok(vec![SocketAddr::from((Ipv4Addr::LOCALHOST, 0))]);
                }
                let addresses: Vec<_> = (host, 0).to_socket_addrs()?.collect();
                if addresses.is_empty() || !addresses.iter().all(|addr| is_public_ai_ip(addr.ip())) {
                    return Err(std::io::Error::new(
                        std::io::ErrorKind::PermissionDenied,
                        "AI 主机未解析到公网地址",
                    ));
                }
                Ok(addresses)
            })
            .await??;
            Ok(Box::new(addresses.into_iter()) as reqwest::dns::Addrs)
        })
    }
}

#[tauri::command]
#[cfg(not(mobile))]
async fn desktop_ai_http_request(req: DesktopAiHttpRequest) -> Result<DesktopAiHttpResponse, String> {
    let started = std::time::Instant::now();
    let method = match req.method.as_str() {
        "GET" => reqwest::Method::GET,
        "POST" => reqwest::Method::POST,
        _ => return Err("AI 请求仅支持 GET 或 POST".into()),
    };
    let url = validate_desktop_ai_url(&req.url)?;
    let client = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .dns_resolver(std::sync::Arc::new(AiDnsResolver))
        .timeout(Duration::from_millis(req.timeout_ms.unwrap_or(45_000).clamp(1, 120_000)))
        .build()
        .map_err(|_| "无法初始化 AI 请求")?;
    let mut request = client.request(method, url);
    let mut secrets = vec![];
    for (name, value) in &req.headers {
        let header = name.to_ascii_lowercase();
        match header.as_str() {
            "host" | "connection" | "proxy-authorization" | "content-length" | "transfer-encoding" => {
                return Err("不支持该 AI 请求头".into());
            }
            "authorization" => secrets.push(value.split_once(' ').map_or(value.as_str(), |(_, key)| key)),
            "x-goog-api-key" | "x-api-key" | "api-key" => secrets.push(value),
            _ => {}
        }
        request = request.header(name.as_str(), value.as_str());
    }
    if let Some(body) = req.body {
        request = request.body(body);
    }
    let response = request.send().await.map_err(|_| "AI 网络请求失败")?;
    let status = response.status();
    let mut body = response.text().await.map_err(|_| "AI 响应读取失败")?;
    for secret in secrets.into_iter().filter(|value| !value.is_empty()) {
        body = body.replace(secret, "[已脱敏]");
    }
    Ok(DesktopAiHttpResponse {
        status: status.as_u16(),
        ok: status.is_success(),
        body,
        latency_ms: started.elapsed().as_millis() as u64,
    })
}

#[tauri::command]
#[cfg(mobile)]
async fn desktop_ai_http_request(req: DesktopAiHttpRequest) -> Result<DesktopAiHttpResponse, String> {
    let _ = req;
    Err("移动端请直接使用前端 fetch 请求".into())
}

#[cfg(test)]
mod open_file_tests {
    use super::*;
    use std::fs;
    use std::io::Write;
    use std::time::{Duration, SystemTime, UNIX_EPOCH};

    struct TestInbox(PathBuf);

    impl TestInbox {
        fn new() -> Self {
            let stamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap();
            let path = std::env::temp_dir().join(format!(
                "zsb-open-files-{}-{}",
                std::process::id(),
                stamp.as_nanos()
            ));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
    }

    impl Drop for TestInbox {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn drains_supported_files_and_reports_unsupported_files() {
        let inbox = TestInbox::new();
        for (name, contents) in [
            ("notes.txt", "abc"),
            ("paper.pdf", "%PDF-1.7\n"),
            ("legacy.doc", "old document"),
            ("unsupported.mp4", "unsupported"),
            (".DS_Store", "hidden"),
            ("~$draft.txt", "temporary"),
        ] {
            fs::write(inbox.0.join(name), contents).unwrap();
        }
        fs::create_dir(inbox.0.join("nested.txt")).unwrap();

        let (mut files, errors) = drain_inbox_dir(&inbox.0);
        assert_eq!(files.len(), 3);
        files.sort_by(|a, b| a.name.cmp(&b.name));
        assert_eq!(files[0].name, "legacy.doc");
        assert_eq!(files[0].mime, "application/msword");
        assert_eq!(files[1].name, "notes.txt");
        assert_eq!(files[1].mime, "text/plain");
        assert_eq!(files[1].base64, "YWJj");
        assert_eq!(files[2].name, "paper.pdf");
        assert_eq!(files[2].mime, "application/pdf");
        assert_eq!(files[2].size_bytes, 9);
        assert_eq!(
            errors,
            ["「unsupported.mp4」暂不支持该文件类型导入，请转为 docx/pdf/txt/图片后重试"]
        );
        for name in ["notes.txt", "paper.pdf", "legacy.doc", "unsupported.mp4"] {
            assert!(!inbox.0.join(name).exists(), "{name}");
        }
        for name in [".DS_Store", "~$draft.txt", "nested.txt"] {
            assert!(inbox.0.join(name).exists(), "{name}");
        }
        for path in [&inbox.0, &inbox.0.join("missing"), &inbox.0.join(".DS_Store")] {
            let (files, errors) = drain_inbox_dir(path);
            assert!(files.is_empty() && errors.is_empty());
        }
    }

    #[test]
    fn drains_at_most_twenty_four_files_oldest_first() {
        let inbox = TestInbox::new();
        let now = SystemTime::now();
        for index in 0..25 {
            let path = inbox.0.join(format!("{index:02}.txt"));
            let mut file = fs::File::create(path).unwrap();
            file.write_all(b"file").unwrap();
            file.set_modified(now - Duration::from_secs(index)).unwrap();
        }

        let (files, errors) = drain_inbox_dir(&inbox.0);
        assert!(errors.is_empty());
        let names: Vec<_> = files.into_iter().map(|file| file.name).collect();
        let expected: Vec<_> = (1..=24).rev().map(|index| format!("{index:02}.txt")).collect();
        assert_eq!(names, expected);
        assert!(inbox.0.join("00.txt").is_file());
        let (files, errors) = drain_inbox_dir(&inbox.0);
        assert!(errors.is_empty());
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].name, "00.txt");
    }

    fn write_zip(path: &Path, entries: &[(&str, &[u8])]) {
        let mut archive = zip::ZipWriter::new(fs::File::create(path).unwrap());
        for &(name, content) in entries {
            archive
                .start_file(name, zip::write::SimpleFileOptions::default()
                    .compression_method(zip::CompressionMethod::Deflated))
                .unwrap();
            archive.write_all(content).unwrap();
        }
        archive.finish().unwrap();
    }

    #[test]
    fn opens_zip_from_inbox_in_text_document_image_order() {
        let inbox = TestInbox::new();
        let path = inbox.0.join("聊天记录_群聊.zip");
        write_zip(&path, &[
            ("photos/photo.png", b"image"),
            ("notes.pdf", b"%PDF"),
            ("chat.html", b"<p>Chat</p>"),
            ("chat.xml", b"<recordinfo/>"),
            ("video.mp4", b"video"),
            ("other.mp4", b"video"),
            ("attachment.zip", b"nested"),
            ("__MACOSX/hidden.txt", b"hidden"),
            ("._metadata.txt", b"hidden"),
        ]);
        let (files, warnings) = drain_inbox_dir(&inbox.0);
        assert_eq!(files.iter().map(|file| file.name.as_str()).collect::<Vec<_>>(),
            ["chat.html", "chat.xml", "notes.pdf", "photo.png"]);
        assert_eq!(files[0].base64, "PHA+Q2hhdDwvcD4=");
        assert_eq!(files[1].mime, "application/xml");
        assert_eq!(warnings, ["「聊天记录_群聊.zip」ZIP 已跳过不支持的文件类型：mp4、zip"]);
        assert!(!path.exists());
    }

    #[test]
    fn opens_zip_with_unflagged_utf8_filenames() {
        let inbox = TestInbox::new();
        let path = inbox.0.join("wechat.zip");
        let names = ["聊天记录.txt", "高数真题.pdf"];
        write_zip(&path, &[(names[0], b"chat"), (names[1], b"%PDF")]);

        let mut bytes = fs::read(&path).unwrap();
        let eocd = bytes.len() - 22;
        let mut central = u32::from_le_bytes(bytes[eocd + 16..eocd + 20].try_into().unwrap()) as usize;
        for name in names {
            assert_eq!(&bytes[central + 46..central + 46 + name.len()], name.as_bytes());
            let local = u32::from_le_bytes(bytes[central + 42..central + 46].try_into().unwrap()) as usize;
            // Clear bit 11 in both headers without changing the UTF-8 filename bytes.
            bytes[central + 9] &= !0x08;
            bytes[local + 7] &= !0x08;
            let variable_len: usize = [28, 30, 32].into_iter().map(|offset| {
                u16::from_le_bytes(bytes[central + offset..central + offset + 2].try_into().unwrap()) as usize
            }).sum();
            central += 46 + variable_len;
        }
        fs::write(&path, &bytes).unwrap();

        let (files, warnings) = read_open_file_payloads(&path).unwrap();
        assert_eq!(files.iter().map(|file| file.name.as_str()).collect::<Vec<_>>(), names);
        assert!(warnings.is_empty());
    }

    #[test]
    fn opens_zip_with_utf8_encoded_cp437_filenames() {
        let inbox = TestInbox::new();
        let path = inbox.0.join("wechat.zip");
        write_zip(&path, &[
            ("σ░ÅΦ»¡μ│ò(1).pdf", b"%PDF"),
            ("小语法.pdf", b"%PDF"),
            ("Café.pdf", b"%PDF"),
        ]);
        let (files, warnings) = read_open_file_payloads(&path).unwrap();
        assert_eq!(files.iter().map(|file| file.name.as_str()).collect::<Vec<_>>(),
            ["小语法(1).pdf", "小语法.pdf", "Café.pdf"]);
        assert!(warnings.is_empty());
    }

    #[test]
    fn skips_zip_entries_outside_archive_directory() {
        let inbox = TestInbox::new();
        let path = inbox.0.join("paths.zip");
        write_zip(&path, &[
            ("../outside.txt", b"invalid"),
            ("folder/../parent.txt", b"invalid"),
            ("..\\outside.txt", b"invalid"),
            ("C:\\absolute.txt", b"invalid"),
            ("/absolute.txt", b"invalid"),
            ("safe/chat.txt", b"valid"),
        ]);
        let (files, warnings) = read_open_file_payloads(&path).unwrap();
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].name, "chat.txt");
        assert!(warnings.is_empty());
    }

    #[test]
    fn describes_empty_or_unsupported_zip_contents() {
        let inbox = TestInbox::new();
        let path = inbox.0.join("empty.zip");
        write_zip(&path, &[]);
        assert!(read_open_file_payloads(&path).unwrap_err().contains("含文件后缀：无"));
        write_zip(&path, &[("video.mp4", b"video"), ("attachment.amr", b"audio")]);
        let (_, errors) = drain_inbox_dir(&inbox.0);
        assert_eq!(errors.len(), 1);
        assert!(errors[0].contains("ZIP 内没有可导入文件（含文件后缀：amr、mp4）"));
        assert!(!path.exists());
    }

    #[test]
    fn retains_only_the_eight_most_recent_errors() {
        let errors = PendingOpenFileErrors::default();
        errors.record((0..6).map(|index| index.to_string()));
        errors.record((6..10).map(|index| index.to_string()));
        assert_eq!(*errors.0.lock().unwrap(), ["2", "3", "4", "5", "6", "7", "8", "9"]);
    }

    #[test]
    fn deduplicates_pending_errors() {
        let errors = PendingOpenFileErrors::default();
        errors.record(["bad file".into(), "bad file".into(), "another error".into()]);
        errors.record(["bad file".into()]);
        assert_eq!(*errors.0.lock().unwrap(), ["bad file", "another error"]);
    }

    #[test]
    fn timestamps_and_caps_open_in_debug_log() {
        let log = OpenInDebugLog::default();
        for index in 0..25 {
            log.push(index);
        }
        let entries = log.0.lock().unwrap();
        assert_eq!(entries.len(), 20);
        for (index, entry) in (5..25).zip(entries.iter()) {
            let (timestamp, message) = entry.strip_prefix('[').unwrap().split_once("] ").unwrap();
            assert!(timestamp.parse::<u64>().unwrap() > 0);
            assert_eq!(message, index.to_string());
        }
    }
}

#[cfg(all(test, not(mobile)))]
mod ai_bridge_tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    #[test]
    fn validates_bridge_urls() {
        for url in [
            "weixin://", "wechat://", "shareddocuments://",
            "https://github.com/li2nengnai/ZSB/releases/latest",
        ] {
            assert!(allowed_external_url(url), "{url}");
        }
        for url in ["weixin://\n", "https://github.com/li2nengnai/ZSB-other", "https://github.com/other"] {
            assert!(!allowed_external_url(url), "{url:?}");
        }
        for url in ["http://localhost:11434", "http://127.0.0.1:8080", "https://api.openai.com/v1"] {
            assert!(validate_desktop_ai_url(url).is_ok(), "{url}");
        }
        for url in [
            "http://api.openai.com", "http://127.0.0.2", "https://192.168.0.1",
            "https://[::1]", "https://api.local", "https://api.internal",
        ] {
            assert!(validate_desktop_ai_url(url).is_err(), "{url}");
        }
    }

    #[test]
    fn native_request_keeps_redirect_status_and_redacts_credentials() {
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = server.local_addr().unwrap().port();
        let worker = std::thread::spawn(move || {
            let (mut connection, _) = server.accept().unwrap();
            connection.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
            let mut received = String::new();
            let mut buffer = [0; 2048];
            while !received.contains("\r\n\r\n") {
                let count = connection.read(&mut buffer).unwrap();
                assert!(count > 0);
                received.push_str(&String::from_utf8_lossy(&buffer[..count]));
            }
            assert!(received.starts_with("GET /models HTTP/1.1\r\n"));
            assert!(received.to_ascii_lowercase().contains("authorization: bearer bridge-test-key"));
            write!(
                connection,
                "HTTP/1.1 302 Found\r\nLocation: /redirected\r\nContent-Length: 15\r\nConnection: close\r\n\r\nbridge-test-key"
            ).unwrap();
        });
        let response = tauri::async_runtime::block_on(desktop_ai_http_request(DesktopAiHttpRequest {
            method: "GET".into(),
            url: format!("http://localhost:{port}/models"),
            headers: HashMap::from([("Authorization".into(), "Bearer bridge-test-key".into())]),
            body: None,
            timeout_ms: Some(5_000),
        })).unwrap();
        worker.join().unwrap();
        assert_eq!(response.status, 302);
        assert!(!response.ok);
        assert_eq!(response.body, "[已脱敏]");
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = ota::register(tauri::Builder::default())
        .manage(PendingOpenFiles::default())
        .manage(PendingOpenFileErrors::default())
        .manage(OpenInDebugLog::default())
        .invoke_handler(tauri::generate_handler![
            take_pending_open_files,
            take_pending_open_file_errors,
            get_open_in_debug_log,
            scan_wechat_files,
            pick_wechat_files,
            read_local_import_file,
            get_desktop_wechat_roots,
            read_local_import_files_batch,
            open_external_url,
            desktop_ai_http_request,
            ota::ota_get_status,
            ota::ota_begin_stage,
            ota::ota_append_chunk,
            ota::ota_commit_bundle,
            ota::ota_confirm_boot,
            ota::ota_rollback_to_builtin,
            ota::ota_save_storage_snapshot,
            ota::ota_take_storage_snapshot,
            ota::ota_navigate
        ]);

    #[cfg(not(mobile))]
    {
        let app = builder
            .plugin(tauri_plugin_opener::init())
            .manage(BackendChild(Mutex::new(None)))
            .setup(|app| {
                ota::setup(app.handle());
                let pending = std::env::args_os()
                    .skip(1)
                    .filter_map(|path| read_allowed_file_payload(Path::new(&path)).ok())
                    .take(MAX_PENDING_OPEN_FILES)
                    .collect();
                if let Ok(mut guard) = app.state::<PendingOpenFiles>().0.lock() {
                    *guard = pending;
                }

                let db_path = resolve_db_path();
                if let Some(child) = spawn_local_backend(&db_path) {
                    let state = app.state::<BackendChild>();
                    if let Ok(mut guard) = state.0.lock() {
                        *guard = Some(child);
                    };
                }
                Ok(())
            })
            .build(tauri::generate_context!())
            .expect("error while building ZSB Studio Tauri application");

        app.run(|app_handle, event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = &event {
                enqueue_opened_urls(app_handle, urls.clone());
            }
            if matches!(event, tauri::RunEvent::Exit | tauri::RunEvent::ExitRequested { .. }) {
                let state = app_handle.state::<BackendChild>();
                stop_backend(&state);
            }
        });
    }

    #[cfg(mobile)]
    {
        let app = builder
            .plugin(tauri_plugin_opener::init())
            .setup(|app| {
                ota::setup(app.handle());
                Ok(())
            })
            .build(tauri::generate_context!())
            .expect("error while building ZSB Studio iOS Tauri application");

        app.run(|app_handle, event| {
            #[cfg(target_os = "ios")]
            if let tauri::RunEvent::Opened { urls } = event {
                enqueue_opened_urls(app_handle, urls);
            }
            #[cfg(not(target_os = "ios"))]
            let _ = (app_handle, event);
        });
    }
}
