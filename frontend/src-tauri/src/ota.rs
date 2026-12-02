use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::cmp::Ordering;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{http, AppHandle, Manager};

const MAX_BUNDLE: u64 = 60 * 1024 * 1024;
const MAX_EXTRACTED: u64 = 80 * 1024 * 1024;
const MAX_SNAPSHOT: usize = 20 * 1024 * 1024;
const MAX_ENTRIES: usize = 500;
const NATIVE_VERSION: &str = env!("CARGO_PKG_VERSION");

const MIGRATION_PAGE: &str = r#"<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>迁移学习进度</title>
<p id="status">正在迁移学习进度，请稍候…</p>
<button id="retry" hidden>重试</button>
<script>
document.getElementById("retry").onclick = () => location.reload();
(async () => {
  const internals = window.__TAURI_INTERNALS__;
  const entries = Object.keys(localStorage).map(k => [k, localStorage.getItem(k)]);
  if (entries.length) {
    await internals.invoke("ota_save_storage_snapshot", {
      payloadJson: JSON.stringify(Object.fromEntries(entries))
    });
  }
  await internals.invoke("ota_rollback_to_builtin");
  await internals.invoke("ota_navigate", { target: "builtin" });
})().catch(() => {
  document.getElementById("status").textContent = "暂时无法迁移学习进度，请重试。";
  document.getElementById("retry").hidden = false;
});
</script></html>"#;

#[cfg(any(windows, target_os = "android"))]
const ORIGINS: (&str, &str) = ("http://zsbota.localhost/", "http://tauri.localhost/");
#[cfg(not(any(windows, target_os = "android")))]
const ORIGINS: (&str, &str) = ("zsbota://localhost/", "tauri://localhost/");

type Result<T> = std::result::Result<T, String>;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct OtaState {
    pub confirmed_version: Option<String>,
    pub pending_version: Option<String>,
    pub boot_attempts: u32,
    pub bad_versions: Vec<String>,
    pub updated_at: Option<String>,
}

#[derive(Serialize)]
pub struct OtaStatusPayload {
    supported: bool,
    native_version: &'static str,
    active_version: Option<String>,
    confirmed_version: Option<String>,
    pending_version: Option<String>,
    bad_versions: Vec<String>,
    ota_origin: &'static str,
    builtin_origin: &'static str,
}

struct Stage {
    version: String,
    sha256: String,
    total_bytes: u64,
}

struct Engine {
    root: PathBuf,
    state: OtaState,
    active: Option<String>,
    stage: Option<Stage>,
}

struct OtaRuntime(Mutex<Option<Engine>>);

fn valid_version(version: &str) -> bool {
    fn identifiers(value: &str, prerelease: bool) -> bool {
        value.split('.').all(|part| {
            !part.is_empty()
                && part.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
                && !(prerelease
                    && part.len() > 1
                    && part.starts_with('0')
                    && part.bytes().all(|b| b.is_ascii_digit()))
        })
    }

    if version.len() > 128 {
        return false;
    }
    let (version, build) = version
        .split_once('+')
        .map_or((version, None), |(v, b)| (v, Some(b)));
    let (core, pre) = version
        .split_once('-')
        .map_or((version, None), |(v, p)| (v, Some(p)));
    let mut numbers = core.split('.');
    (0..3).all(|_| {
        numbers.next().is_some_and(|part| {
            !part.is_empty()
                && part.bytes().all(|b| b.is_ascii_digit())
                && (part.len() == 1 || !part.starts_with('0'))
        })
    }) && numbers.next().is_none()
        && pre.is_none_or(|p| identifiers(p, true))
        && build.is_none_or(|b| identifiers(b, false))
}

fn compare_version_core(left: &str, right: &str) -> Ordering {
    fn numbers(version: &str) -> impl Iterator<Item = (usize, &str)> {
        let core = version.split(['-', '+']).next().unwrap_or_default();
        core.split('.').map(|number| (number.len(), number))
    }
    numbers(left).cmp(numbers(right))
}

fn is_stale(version: &str) -> bool {
    valid_version(version) && compare_version_core(version, NATIVE_VERSION).is_le()
}

fn atomic_write(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let temporary = path.with_extension("tmp");
    let mut file = File::create(&temporary)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    drop(file);
    fs::rename(temporary, path)
}

fn nonempty_index(dir: &Path) -> bool {
    fs::metadata(dir.join("index.html")).is_ok_and(|meta| meta.is_file() && meta.len() > 0)
}

impl Engine {
    fn open(root: PathBuf) -> Result<Self> {
        fs::create_dir_all(root.join("staging")).map_err(|e| e.to_string())?;
        fs::create_dir_all(root.join("releases")).map_err(|e| e.to_string())?;
        let state = match fs::read(root.join("state.json")) {
            Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_default(),
            Err(e) if e.kind() == io::ErrorKind::NotFound => OtaState::default(),
            Err(e) => return Err(e.to_string()),
        };
        Ok(Self {
            root,
            state,
            active: None,
            stage: None,
        })
    }

    fn release(&self, version: &str) -> PathBuf {
        self.root.join("releases").join(version)
    }

    fn stage_path(&self, version: &str) -> PathBuf {
        self.root.join("staging").join(format!("{version}.zip"))
    }

    fn update_state(&mut self, mut state: OtaState) -> Result<()> {
        state.updated_at = Some(
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_secs()
                .to_string(),
        );
        let bytes = serde_json::to_vec(&state).map_err(|e| e.to_string())?;
        atomic_write(&self.root.join("state.json"), &bytes).map_err(|e| e.to_string())?;
        self.state = state;
        Ok(())
    }

    fn resolve_boot_version(&mut self) -> Result<Option<String>> {
        let mut state = self.state.clone();
        let usable = |version: &String| {
            valid_version(version)
                && !self.state.bad_versions.contains(version)
                && nonempty_index(&self.release(version))
        };
        let confirmed = state
            .confirmed_version
            .clone()
            .filter(|version| is_stale(version) || usable(version));
        if let Some(pending) = state.pending_version.take() {
            if is_stale(&pending) {
                if let Some(version) = confirmed.as_ref().filter(|version| !is_stale(version)) {
                    state.boot_attempts = 0;
                    self.update_state(state)?;
                    return Ok(Some(version.clone()));
                }
                // Keep the stale state on disk until the webview saves its snapshot.
                return Ok(Some(pending));
            }
            if state.boot_attempts < 2 && usable(&pending) {
                state.boot_attempts += 1;
                state.pending_version = Some(pending.clone());
                self.update_state(state)?;
                return Ok(Some(pending));
            }
            if valid_version(&pending) && !state.bad_versions.contains(&pending) {
                state.bad_versions.push(pending);
            }
            state.confirmed_version = confirmed
                .clone()
                .filter(|v| is_stale(v) || !state.bad_versions.contains(v));
            state.boot_attempts = 0;
            let fallback = state.confirmed_version.clone();
            self.update_state(state)?;
            return Ok(fallback);
        }
        if confirmed != state.confirmed_version {
            state.confirmed_version = confirmed.clone();
            self.update_state(state)?;
        }
        Ok(confirmed)
    }

    fn status(&self) -> OtaStatusPayload {
        OtaStatusPayload {
            supported: true,
            native_version: NATIVE_VERSION,
            active_version: self.active.clone(),
            confirmed_version: self.state.confirmed_version.clone(),
            pending_version: self.state.pending_version.clone(),
            bad_versions: self.state.bad_versions.clone(),
            ota_origin: ORIGINS.0,
            builtin_origin: ORIGINS.1,
        }
    }

    fn begin(&mut self, version: String, sha256: String, total_bytes: u64) -> Result<()> {
        if !valid_version(&version)
            || sha256.len() != 64
            || !sha256.bytes().all(|b| b.is_ascii_hexdigit())
            || !(1..=MAX_BUNDLE).contains(&total_bytes)
        {
            return Err("OTA 暂存参数无效".into());
        }
        if compare_version_core(&version, NATIVE_VERSION).is_le() {
            return Err(format!("OTA 版本必须高于原生底座版本 {NATIVE_VERSION}"));
        }
        if self.active.is_some() && self.active == self.state.pending_version {
            return Err("请先确认当前 OTA 版本启动成功".into());
        }
        if [
            &self.active,
            &self.state.confirmed_version,
            &self.state.pending_version,
        ]
        .into_iter()
        .any(|current| current.as_ref() == Some(&version))
        {
            return Err("该 OTA 版本已安装".into());
        }
        self.stage = None;
        let staging = self.root.join("staging");
        remove_dir(&staging).map_err(|e| e.to_string())?;
        fs::create_dir(&staging).map_err(|e| e.to_string())?;
        File::create(self.stage_path(&version)).map_err(|e| e.to_string())?;
        self.stage = Some(Stage {
            version,
            sha256: sha256.to_ascii_lowercase(),
            total_bytes,
        });
        Ok(())
    }

    fn stage(&self, version: &str) -> Result<&Stage> {
        self.stage
            .as_ref()
            .filter(|stage| stage.version == version)
            .ok_or("OTA 暂存未初始化".into())
    }

    fn append(&self, version: &str, chunk: &str) -> Result<u64> {
        let stage = self.stage(version)?;
        let mut file = OpenOptions::new()
            .append(true)
            .open(self.stage_path(version))
            .map_err(|e| e.to_string())?;
        let written = file.metadata().map_err(|e| e.to_string())?.len();
        let remaining = stage.total_bytes.saturating_sub(written);
        if chunk.len() as u64 > remaining.div_ceil(3) * 4 {
            return Err("OTA 分片超出预期大小".into());
        }
        let bytes = decode_base64(chunk)?;
        let total = written + bytes.len() as u64;
        if total > stage.total_bytes {
            return Err("OTA 分片超出预期大小".into());
        }
        if let Err(e) = file.write_all(&bytes) {
            let _ = file.set_len(written);
            return Err(e.to_string());
        }
        Ok(total)
    }

    fn commit(&mut self, version: &str, expected_sha256: &str) -> Result<()> {
        let stage = self.stage(version)?;
        let zip_path = self.stage_path(version);
        let mut file = File::open(&zip_path).map_err(|e| e.to_string())?;
        let mut hash = Sha256::new();
        if io::copy(&mut file, &mut hash).map_err(|e| e.to_string())? != stage.total_bytes
            || !stage.sha256.eq_ignore_ascii_case(expected_sha256)
            || format!("{:x}", hash.finalize()) != stage.sha256
        {
            return Err("OTA 安装包大小或 SHA-256 校验失败".into());
        }
        let temporary = self.root.join("staging").join("extracting");
        let release = self.release(version);
        remove_dir(&temporary).map_err(|e| e.to_string())?;
        fs::create_dir(&temporary).map_err(|e| e.to_string())?;
        let result = (|| {
            extract_bundle(file, &temporary)?;
            remove_dir(&release).map_err(|e| e.to_string())?;
            fs::rename(&temporary, &release).map_err(|e| e.to_string())?;
            let mut state = self.state.clone();
            state.pending_version = Some(version.into());
            state.boot_attempts = 0;
            state.bad_versions.retain(|bad| bad != version);
            self.update_state(state)
        })();
        let _ = remove_dir(&temporary);
        result?;
        self.stage = None;
        let _ = fs::remove_file(zip_path);
        self.clean_releases();
        Ok(())
    }

    fn clean_releases(&self) {
        if let Ok(entries) = fs::read_dir(self.root.join("releases")) {
            for entry in entries.flatten() {
                let name = entry.file_name();
                let retained = [
                    &self.active,
                    &self.state.confirmed_version,
                    &self.state.pending_version,
                ]
                .into_iter()
                .flatten()
                .any(|version| name == version.as_str());
                if !retained {
                    let _ = remove_dir(&entry.path());
                }
            }
        }
    }

    fn confirm(&mut self, version: &str) -> Result<()> {
        if self.active.as_deref() == Some(version)
            && self.state.pending_version.as_deref() == Some(version)
        {
            let mut state = self.state.clone();
            state.confirmed_version = state.pending_version.take();
            state.boot_attempts = 0;
            self.update_state(state)?;
        }
        Ok(())
    }

    fn rollback(&mut self) -> Result<()> {
        let mut state = self.state.clone();
        state.confirmed_version = None;
        state.pending_version = None;
        state.boot_attempts = 0;
        self.update_state(state)
    }
}

fn remove_dir(path: &Path) -> io::Result<()> {
    match fs::remove_dir_all(path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        result => result,
    }
}

fn decode_base64(value: &str) -> Result<Vec<u8>> {
    fn digit(byte: u8) -> Option<u8> {
        match byte {
            b'A'..=b'Z' => Some(byte - b'A'),
            b'a'..=b'z' => Some(byte - b'a' + 26),
            b'0'..=b'9' => Some(byte - b'0' + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    }
    let invalid = || "OTA 分片 Base64 无效".to_string();
    if value.is_empty() || value.len() % 4 != 0 {
        return Err(invalid());
    }
    let mut bytes = Vec::with_capacity(value.len() / 4 * 3);
    let mut groups = value.as_bytes().chunks_exact(4).peekable();
    while let Some(group) = groups.next() {
        let a = digit(group[0]).ok_or_else(invalid)?;
        let b = digit(group[1]).ok_or_else(invalid)?;
        bytes.push((a << 2) | (b >> 4));
        if group[2..] == *b"==" && groups.peek().is_none() && b & 15 == 0 {
            break;
        }
        let c = digit(group[2]).ok_or_else(invalid)?;
        bytes.push((b << 4) | (c >> 2));
        if group[3] == b'=' && groups.peek().is_none() && c & 3 == 0 {
            break;
        }
        bytes.push((c << 6) | digit(group[3]).ok_or_else(invalid)?);
    }
    Ok(bytes)
}

fn safe_relative(path: &str) -> bool {
    !path.starts_with('/')
        && !path.contains(['\\', ':', '\0'])
        && path.split('/').all(|part| {
            !part.contains("..")
                && !part.ends_with(['.', ' '])
                && !part.chars().any(char::is_control)
        })
}

fn extract_bundle(file: File, dir: &Path) -> Result<()> {
    let mut archive = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;
    if archive.len() > MAX_ENTRIES {
        return Err("OTA 安装包文件数超过上限".into());
    }
    let mut remaining = MAX_EXTRACTED;
    for index in 0..archive.len() {
        let mut entry = archive.by_index(index).map_err(|e| e.to_string())?;
        if !safe_relative(entry.name()) || entry.enclosed_name().is_none() || entry.is_symlink() {
            return Err("OTA 安装包含不安全路径或符号链接".into());
        }
        let target = dir.join(entry.name());
        if entry.is_dir() {
            fs::create_dir_all(&target).map_err(|e| e.to_string())?;
            continue;
        }
        if entry.size() > remaining {
            return Err("OTA 解压大小超过上限".into());
        }
        fs::create_dir_all(target.parent().ok_or("OTA 文件路径无效")?)
            .map_err(|e| e.to_string())?;
        let mut output = File::create_new(&target).map_err(|e| e.to_string())?;
        let copied = io::copy(&mut entry.by_ref().take(remaining + 1), &mut output)
            .map_err(|e| e.to_string())?;
        if copied > remaining || copied != entry.size() {
            return Err("OTA 解压大小无效".into());
        }
        remaining -= copied;
    }
    if !nonempty_index(dir) {
        return Err("OTA 安装包缺少非空 index.html".into());
    }
    Ok(())
}

fn decode_path(path: &str) -> Option<String> {
    let mut decoded = Vec::with_capacity(path.len());
    let mut bytes = path.bytes();
    while let Some(byte) = bytes.next() {
        decoded.push(if byte == b'%' {
            let high = char::from(bytes.next()?).to_digit(16)?;
            let low = char::from(bytes.next()?).to_digit(16)?;
            (high * 16 + low) as u8
        } else {
            byte
        });
    }
    let decoded = String::from_utf8(decoded).ok()?;
    safe_relative(&decoded).then_some(decoded)
}

fn content_type(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|ext| ext.to_str())
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        Some("html") => "text/html; charset=utf-8",
        Some("js" | "mjs") => "text/javascript",
        Some("css") => "text/css",
        Some("json" | "map") => "application/json",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("woff") => "font/woff",
        Some("woff2") => "font/woff2",
        Some("ttf") => "font/ttf",
        Some("wasm") => "application/wasm",
        Some("ico") => "image/x-icon",
        _ => "application/octet-stream",
    }
}

fn response(status: u16, mime: &str, body: Vec<u8>) -> http::Response<Vec<u8>> {
    http::Response::builder()
        .status(status)
        .header(http::header::CONTENT_TYPE, mime)
        .header(http::header::CACHE_CONTROL, "no-store")
        .header(http::header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(body)
        .expect("valid OTA response headers")
}

fn serve(engine: &Engine, path: &str) -> http::Response<Vec<u8>> {
    let Some(path) = path.strip_prefix('/').and_then(decode_path) else {
        return response(403, "text/plain", Vec::new());
    };
    let Some(version) = engine.active.as_deref() else {
        return response(404, "text/plain", Vec::new());
    };
    if is_stale(version) {
        return response(
            200,
            "text/html; charset=utf-8",
            MIGRATION_PAGE.as_bytes().to_vec(),
        );
    }
    let release = engine.release(version);
    let mut file = release.join(&path);
    if path.is_empty() || (file.extension().is_none() && !file.is_file()) {
        file = release.join("index.html");
    }
    match fs::read(&file) {
        Ok(bytes) => response(200, content_type(&file), bytes),
        Err(_) => response(404, "text/plain", Vec::new()),
    }
}

fn lock(runtime: &OtaRuntime) -> Result<MutexGuard<'_, Option<Engine>>> {
    runtime.0.lock().map_err(|e| e.to_string())
}

fn with_engine<T>(app: &AppHandle, action: impl FnOnce(&mut Engine) -> Result<T>) -> Result<T> {
    let runtime = app.state::<OtaRuntime>();
    let mut engine = lock(&runtime)?;
    action(engine.as_mut().ok_or("OTA 存储不可用")?)
}

pub fn register(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    builder
        .manage(OtaRuntime(Mutex::new(None)))
        .register_uri_scheme_protocol("zsbota", |context, request| {
            let result = with_engine(context.app_handle(), |engine| {
                Ok(serve(engine, request.uri().path()))
            });
            result.unwrap_or_else(|_| response(404, "text/plain", Vec::new()))
        })
}

pub fn setup(app: &AppHandle) {
    let result = (|| -> Result<()> {
        let path = app
            .path()
            .app_data_dir()
            .map_err(|e| e.to_string())?
            .join("ota");
        let engine = Engine::open(path)?;
        *lock(&app.state::<OtaRuntime>())? = Some(engine);
        if with_engine(app, |engine| {
            Ok(engine.state.pending_version.is_some() || engine.state.confirmed_version.is_some())
        })? {
            navigate(app, "ota", true)?;
        }
        Ok(())
    })();
    if let Err(error) = result {
        eprintln!("OTA 启动失败: {error}");
    }
}

fn navigate(app: &AppHandle, target: &str, startup: bool) -> Result<()> {
    let window = app.get_webview_window("main").ok_or("找不到主窗口")?;
    let (origin, previous) = with_engine(app, |engine| {
        let (origin, next) = match target {
            "ota" => {
                let selected = engine.resolve_boot_version()?;
                if selected.is_none() && !startup {
                    return Err("没有可启动的 OTA 版本".into());
                }
                (
                    if selected.is_some() {
                        ORIGINS.0
                    } else {
                        ORIGINS.1
                    },
                    selected,
                )
            }
            "builtin" => (ORIGINS.1, None),
            _ => return Err("OTA 导航目标无效".into()),
        };
        Ok((origin, std::mem::replace(&mut engine.active, next)))
    })?;
    if startup && origin == ORIGINS.1 {
        return Ok(());
    }
    if let Err(error) = window.navigate(tauri::Url::parse(origin).expect("valid OTA origin")) {
        with_engine(app, |engine| {
            engine.active = previous;
            Ok(())
        })?;
        return Err(error.to_string());
    }
    Ok(())
}

#[tauri::command]
pub fn ota_get_status(app: AppHandle) -> Result<OtaStatusPayload> {
    with_engine(&app, |engine| Ok(engine.status()))
}

#[tauri::command]
pub fn ota_begin_stage(
    app: AppHandle,
    version: String,
    expected_sha256: String,
    total_bytes: u64,
) -> Result<()> {
    with_engine(&app, |engine| {
        engine.begin(version, expected_sha256, total_bytes)
    })
}

#[tauri::command]
pub fn ota_append_chunk(app: AppHandle, version: String, chunk_base64: String) -> Result<u64> {
    with_engine(&app, |engine| engine.append(&version, &chunk_base64))
}

#[tauri::command]
pub async fn ota_commit_bundle(
    app: AppHandle,
    version: String,
    expected_sha256: String,
) -> Result<OtaStatusPayload> {
    tauri::async_runtime::spawn_blocking(move || {
        with_engine(&app, |engine| {
            engine.commit(&version, &expected_sha256)?;
            Ok(engine.status())
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn ota_confirm_boot(app: AppHandle, version: String) -> Result<OtaStatusPayload> {
    with_engine(&app, |engine| {
        engine.confirm(&version)?;
        Ok(engine.status())
    })
}

#[tauri::command]
pub fn ota_rollback_to_builtin(app: AppHandle) -> Result<OtaStatusPayload> {
    with_engine(&app, |engine| {
        engine.rollback()?;
        Ok(engine.status())
    })
}

#[tauri::command]
pub fn ota_save_storage_snapshot(app: AppHandle, payload_json: String) -> Result<()> {
    if payload_json.len() > MAX_SNAPSHOT {
        return Err("OTA 学习进度快照超过 20MB".into());
    }
    with_engine(&app, |engine| {
        atomic_write(
            &engine.root.join("storage_snapshot.json"),
            payload_json.as_bytes(),
        )
        .map_err(|e| e.to_string())
    })
}

#[tauri::command]
pub fn ota_take_storage_snapshot(app: AppHandle) -> Result<Option<String>> {
    with_engine(&app, |engine| {
        let path = engine.root.join("storage_snapshot.json");
        match fs::read_to_string(&path) {
            Ok(json) => {
                fs::remove_file(path).map_err(|e| e.to_string())?;
                Ok(Some(json))
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    })
}

#[tauri::command]
pub fn ota_navigate(app: AppHandle, target: String) -> Result<()> {
    navigate(&app, &target, false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;
    use std::sync::atomic::{AtomicU32, Ordering as AtomicOrdering};
    use zip::write::SimpleFileOptions;

    const OLD: &str = "90.0.0";
    const NEW: &str = "90.0.1";

    struct TestRoot(PathBuf);

    impl TestRoot {
        fn new() -> Self {
            static NEXT: AtomicU32 = AtomicU32::new(0);
            Self(std::env::temp_dir().join(format!(
                "zsb-ota-{}-{}-{}",
                std::process::id(),
                SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos(),
                NEXT.fetch_add(1, AtomicOrdering::Relaxed),
            )))
        }

        fn engine(&self) -> Engine {
            Engine::open(self.0.clone()).unwrap()
        }
    }

    impl Drop for TestRoot {
        fn drop(&mut self) {
            let _ = remove_dir(&self.0);
        }
    }

    fn bundle(entries: &[(&str, &str)]) -> Vec<u8> {
        let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
        for (path, contents) in entries {
            zip.start_file(
                *path,
                SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated),
            )
            .unwrap();
            zip.write_all(contents.as_bytes()).unwrap();
        }
        zip.finish().unwrap().into_inner()
    }

    fn stage(engine: &mut Engine, version: &str, bytes: &[u8], digest: &str) {
        engine
            .begin(version.into(), digest.into(), bytes.len() as u64)
            .unwrap();
        let mut written = 0;
        for chunk in bytes.chunks(17) {
            written += chunk.len() as u64;
            assert_eq!(
                engine
                    .append(version, &crate::encode_base64(chunk))
                    .unwrap(),
                written
            );
        }
    }

    fn install(engine: &mut Engine, version: &str) {
        let bytes = bundle(&[("index.html", version), ("assets/app.js", "export {}")]);
        let digest = format!("{:x}", Sha256::digest(&bytes));
        stage(engine, version, &bytes, &digest);
        engine.commit(version, &digest).unwrap();
    }

    #[test]
    fn rejects_zip_slip_and_symlinks() {
        let root = TestRoot::new();
        let mut engine = root.engine();
        let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
        zip.add_symlink("assets/link", "../index.html", SimpleFileOptions::default())
            .unwrap();
        let link = zip.finish().unwrap().into_inner();
        for bytes in [
            bundle(&[("index.html", "ok"), ("../../../escaped.txt", "blocked")]),
            bundle(&[("index.html", "ok"), ("assets\\..\\escape", "blocked")]),
            link,
        ] {
            let digest = format!("{:x}", Sha256::digest(&bytes));
            stage(&mut engine, OLD, &bytes, &digest);
            assert!(engine
                .commit(OLD, &digest)
                .unwrap_err()
                .contains("不安全路径或符号链接"));
            assert!(!root.0.join("escaped.txt").exists());
            assert!(!engine.release(OLD).exists());
            assert!(root.engine().state.pending_version.is_none());
        }
    }

    #[test]
    fn rejects_tampered_bundle_without_changing_confirmed_release() {
        let root = TestRoot::new();
        let mut engine = root.engine();
        install(&mut engine, OLD);
        engine.active = engine.resolve_boot_version().unwrap();
        engine.confirm(OLD).unwrap();
        let good = bundle(&[("index.html", "good")]);
        let mut tampered = good.clone();
        tampered[0] ^= 1;
        let digest = format!("{:x}", Sha256::digest(&good));
        stage(&mut engine, NEW, &tampered, &digest);
        assert!(engine.commit(NEW, &digest).unwrap_err().contains("SHA-256"));
        assert!(!engine.release(NEW).exists());
        assert!(root.engine().state.pending_version.is_none());
        assert_eq!(root.engine().state.confirmed_version.as_deref(), Some(OLD));
    }

    #[test]
    fn publishes_only_complete_bundle_and_switches_atomically() {
        let root = TestRoot::new();
        let mut engine = root.engine();
        let bytes = bundle(&[("index.html", "candidate"), ("assets/app.js", "export {}")]);
        let digest = format!("{:x}", Sha256::digest(&bytes));
        engine
            .begin(OLD.into(), digest.clone(), bytes.len() as u64)
            .unwrap();
        assert_eq!(
            engine
                .append(OLD, &crate::encode_base64(&bytes[..17]))
                .unwrap(),
            17
        );
        assert!(engine.commit(OLD, &digest).is_err());
        assert!(!engine.release(OLD).exists());
        assert!(!root.0.join("state.json").exists());
        assert_eq!(
            engine
                .append(OLD, &crate::encode_base64(&bytes[17..]))
                .unwrap(),
            bytes.len() as u64
        );
        assert!(engine.append(OLD, "YQ==").is_err());
        engine.commit(OLD, &digest).unwrap();
        assert!(!engine.stage_path(OLD).exists());
        assert!(!root.0.join("state.tmp").exists());
        assert_eq!(
            fs::read_to_string(engine.release(OLD).join("index.html")).unwrap(),
            "candidate"
        );
        assert!(engine.status().active_version.is_none());
        let mut engine = root.engine();
        assert_eq!(engine.state.pending_version.as_deref(), Some(OLD));
        assert_eq!(engine.state.boot_attempts, 0);
        engine.active = engine.resolve_boot_version().unwrap();
        engine.confirm(OLD).unwrap();
        assert_eq!(root.engine().state.confirmed_version.as_deref(), Some(OLD));
        assert!(root.engine().state.pending_version.is_none());
    }

    #[test]
    fn rolls_back_after_two_unconfirmed_boots() {
        for fallback in [None, Some(OLD)] {
            let root = TestRoot::new();
            let mut engine = root.engine();
            if let Some(version) = fallback {
                install(&mut engine, version);
                engine.active = engine.resolve_boot_version().unwrap();
                engine.confirm(version).unwrap();
            }
            install(&mut engine, NEW);
            for attempt in 1..=2 {
                assert_eq!(
                    root.engine().resolve_boot_version().unwrap().as_deref(),
                    Some(NEW)
                );
                assert_eq!(root.engine().state.boot_attempts, attempt);
            }
            assert_eq!(
                root.engine().resolve_boot_version().unwrap().as_deref(),
                fallback
            );
            let state = root.engine().state;
            assert_eq!(state.confirmed_version.as_deref(), fallback);
            assert_eq!(state.bad_versions, [NEW]);
            assert_eq!(state.boot_attempts, 0);
            assert!(state.pending_version.is_none());
        }
    }

    #[test]
    fn compares_numeric_semver_core() {
        assert_eq!(compare_version_core("0.10.0", "0.9.99"), Ordering::Greater);
        assert_eq!(compare_version_core("1.0.0", "2.0.0"), Ordering::Less);
        assert_eq!(
            compare_version_core("0.8.5-rc.1+build", "0.8.5"),
            Ordering::Equal
        );
        assert_eq!(
            compare_version_core(NATIVE_VERSION, NATIVE_VERSION),
            Ordering::Equal
        );
    }

    #[test]
    fn refuses_ota_at_or_below_native_version() {
        let root = TestRoot::new();
        let mut engine = root.engine();
        for version in ["0.0.0", NATIVE_VERSION] {
            let error = engine.begin(version.into(), "0".repeat(64), 1).unwrap_err();
            assert!(error.contains("OTA 版本必须高于原生底座版本"));
            assert!(engine.stage.is_none());
        }
    }

    #[test]
    fn serves_migration_for_stale_versions_until_rollback() {
        for (confirmed_version, pending_version) in [
            (Some(NATIVE_VERSION.into()), None),
            (None, Some("0.0.0".into())),
            (Some("0.0.0".into()), Some(NEW.into())),
        ] {
            let root = TestRoot::new();
            let mut engine = root.engine();
            let state = OtaState {
                confirmed_version,
                pending_version,
                boot_attempts: 2,
                ..OtaState::default()
            };
            engine.update_state(state).unwrap();
            engine.active = engine.resolve_boot_version().unwrap();
            assert!(is_stale(engine.active.as_deref().unwrap()));
            assert!(root.engine().resolve_boot_version().unwrap().is_some());

            let result = serve(&engine, "/");
            assert_eq!(result.status(), 200);
            assert_eq!(result.headers()[http::header::CACHE_CONTROL], "no-store");
            let page = std::str::from_utf8(result.body()).unwrap();
            let snapshot = page.find("ota_save_storage_snapshot").unwrap();
            let rollback = page.find("ota_rollback_to_builtin").unwrap();
            let navigate = page.find("ota_navigate").unwrap();
            assert!(snapshot < rollback && rollback < navigate);
            assert!(page.contains("Object.keys(localStorage)"));

            engine.rollback().unwrap();
            assert!(root.engine().resolve_boot_version().unwrap().is_none());
        }
    }

    #[test]
    fn serves_spa_routes_and_assets_with_no_cache() {
        let root = TestRoot::new();
        let mut engine = root.engine();
        install(&mut engine, OLD);
        engine.active = engine.resolve_boot_version().unwrap();
        for path in ["/", "/study/questions", "/study/"] {
            let result = serve(&engine, path);
            assert_eq!(result.status(), 200);
            assert_eq!(
                result.headers()[http::header::CONTENT_TYPE],
                "text/html; charset=utf-8"
            );
            assert_eq!(result.headers()[http::header::CACHE_CONTROL], "no-store");
            assert_eq!(result.body(), OLD.as_bytes());
        }
        let result = serve(&engine, "/assets/%61pp.js");
        assert_eq!(result.body(), b"export {}");
        assert_eq!(
            result.headers()[http::header::CONTENT_TYPE],
            "text/javascript"
        );
        assert_eq!(serve(&engine, "/assets/missing.js").status(), 404);
        for path in [
            "/../state.json",
            "/%2e%2e/state.json",
            "/assets%5c..%5cstate.json",
            "//state.json",
        ] {
            assert_eq!(serve(&engine, path).status(), 403, "{path}");
        }
        for (ext, mime) in [
            ("mjs", "text/javascript"),
            ("css", "text/css"),
            ("json", "application/json"),
            ("svg", "image/svg+xml"),
            ("png", "image/png"),
            ("jpg", "image/jpeg"),
            ("webp", "image/webp"),
            ("woff", "font/woff"),
            ("woff2", "font/woff2"),
            ("ttf", "font/ttf"),
            ("wasm", "application/wasm"),
            ("ico", "image/x-icon"),
        ] {
            assert_eq!(content_type(Path::new(&format!("asset.{ext}"))), mime);
        }
    }
}
