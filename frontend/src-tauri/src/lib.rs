use serde::Serialize;
#[cfg(not(mobile))]
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
#[cfg(not(mobile))]
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
#[cfg(not(mobile))]
use std::time::{Duration, UNIX_EPOCH};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(any(target_os = "macos", target_os = "ios"))]
use tauri::Emitter;
use tauri::Manager;

#[cfg(not(mobile))]
const BACKEND_ADDR: &str = "127.0.0.1:8000";
#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;
const MAX_IMPORT_FILE_BYTES: u64 = 15 * 1024 * 1024;
const ALLOWED_EXTS: &[&str] = &[
    "pdf", "docx", "txt", "md", "json", "xlsx", "csv", "html", "htm", "png", "jpg", "jpeg",
    "webp", "heic",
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

#[derive(Default)]
struct PendingOpenFiles(Mutex<Vec<PendingOpenFilePayload>>);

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
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "txt" => "text/plain",
        "md" => "text/markdown",
        "json" => "application/json",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "csv" => "text/csv",
        "html" | "htm" => "text/html",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "heic" => "image/heic",
        _ => "application/octet-stream",
    }
}

fn read_allowed_file_payload(path: &Path) -> Result<PendingOpenFilePayload, String> {
    let ext = normalized_ext(path).ok_or_else(|| "不支持该文件类型导入".to_string())?;
    let meta = std::fs::metadata(path).map_err(|e| format!("无法读取文件信息: {e}"))?;
    if !meta.is_file() {
        return Err("目标路径不是文件".to_string());
    }
    if meta.len() == 0 {
        return Err("文件内容为空".to_string());
    }
    if meta.len() > MAX_IMPORT_FILE_BYTES {
        return Err("单文件超过 15MB 上限，请拆分后导入".to_string());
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

#[cfg(any(target_os = "macos", target_os = "ios"))]
fn enqueue_opened_urls(app_handle: &tauri::AppHandle, urls: Vec<tauri::Url>) {
    let state = app_handle.state::<PendingOpenFiles>();
    for url in urls {
        if url.scheme() != "file" {
            continue;
        }
        if let Ok(path) = url.to_file_path() {
            if let Ok(payload) = read_allowed_file_payload(&path) {
                if let Ok(mut guard) = state.0.lock() {
                    if guard.len() >= 12 {
                        guard.remove(0);
                    }
                    guard.push(payload.clone());
                }
                let _ = app_handle.emit("zsb-open-file", payload);
                if let Some(win) = app_handle.get_webview_window("main") {
                    let _ = win.eval("window.dispatchEvent(new CustomEvent('zsb-open-file-ready'));");
                }
            }
        }
    }
}

#[tauri::command]
fn take_pending_open_files(state: tauri::State<'_, PendingOpenFiles>) -> Vec<PendingOpenFilePayload> {
    if let Ok(mut guard) = state.0.lock() {
        std::mem::take(&mut *guard)
    } else {
        Vec::new()
    }
}

#[cfg(not(mobile))]
fn collect_candidate_roots(custom_dir: Option<String>) -> Vec<(PathBuf, String)> {
    let mut roots = Vec::new();
    if let Some(dir) = custom_dir {
        let trimmed = dir.trim();
        if !trimmed.is_empty() {
            let p = PathBuf::from(trimmed);
            if p.is_dir() {
                roots.push((p, "自定义目录".to_string()));
            }
            return roots;
        }
    }

    let home = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from);

    if let Some(home_dir) = home {
        let docs = home_dir.join("Documents");
        // Windows 微信 3.x: Documents\WeChat Files\<wxid>\FileStorage\File
        let wx3 = docs.join("WeChat Files");
        if let Ok(entries) = std::fs::read_dir(&wx3) {
            for entry in entries.flatten() {
                let p = entry.path();
                if !p.is_dir() {
                    continue;
                }
                let fs_file = p.join("FileStorage").join("File");
                if fs_file.is_dir() {
                    roots.push((fs_file, "微信 3.x 聊天文件".to_string()));
                }
                let fs_fav = p.join("FileStorage").join("Fav");
                if fs_fav.is_dir() {
                    roots.push((fs_fav, "微信 3.x 收藏附件".to_string()));
                }
            }
        }
        // Windows 微信 4.x: Documents\xwechat_files\<wxid>\msg\file
        let wx4 = docs.join("xwechat_files");
        if let Ok(entries) = std::fs::read_dir(&wx4) {
            for entry in entries.flatten() {
                let p = entry.path();
                if !p.is_dir() {
                    continue;
                }
                let msg_file = p.join("msg").join("file");
                if msg_file.is_dir() {
                    roots.push((msg_file, "微信 4.x 聊天文件".to_string()));
                }
            }
        }
        // 兜底：常用下载目录
        let downloads = home_dir.join("Downloads");
        if downloads.is_dir() {
            roots.push((downloads, "系统下载目录".to_string()));
        }
    }
    roots
}

#[cfg(not(mobile))]
fn walk_wechat_dir(
    dir: &Path,
    source_hint: &str,
    depth: usize,
    visited: &mut usize,
    out: &mut Vec<LocalWechatFileEntry>,
) {
    if depth > 5 || *visited >= 3000 {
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
            walk_wechat_dir(&path, source_hint, depth + 1, visited, out);
            continue;
        }
        if !meta.is_file() || meta.len() == 0 || meta.len() > MAX_IMPORT_FILE_BYTES {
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
    custom_dir: Option<String>,
    limit: Option<usize>,
) -> Result<Vec<LocalWechatFileEntry>, String> {
    #[cfg(mobile)]
    {
        let _ = (custom_dir, limit);
        return Ok(Vec::new());
    }
    #[cfg(not(mobile))]
    {
        let roots = collect_candidate_roots(custom_dir);
        let mut results = Vec::new();
        let mut visited = 0usize;
        for (root, hint) in roots {
            walk_wechat_dir(&root, &hint, 0, &mut visited, &mut results);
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(not(mobile))]
    {
        let app = tauri::Builder::default()
            .manage(BackendChild(Mutex::new(None)))
            .manage(PendingOpenFiles::default())
            .invoke_handler(tauri::generate_handler![
                take_pending_open_files,
                scan_wechat_files,
                read_local_import_file
            ])
            .setup(|app| {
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
        let app = tauri::Builder::default()
            .manage(PendingOpenFiles::default())
            .invoke_handler(tauri::generate_handler![
                take_pending_open_files,
                scan_wechat_files,
                read_local_import_file
            ])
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
