#[cfg(not(mobile))]
use std::net::{SocketAddr, TcpStream};
#[cfg(not(mobile))]
use std::path::{Path, PathBuf};
#[cfg(not(mobile))]
use std::process::{Child, Command, Stdio};
#[cfg(not(mobile))]
use std::sync::Mutex;
#[cfg(not(mobile))]
use std::time::Duration;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(not(mobile))]
use tauri::Manager;

#[cfg(not(mobile))]
const BACKEND_ADDR: &str = "127.0.0.1:8000";
#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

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
            if matches!(event, tauri::RunEvent::Exit | tauri::RunEvent::ExitRequested { .. }) {
                let state = app_handle.state::<BackendChild>();
                stop_backend(&state);
            }
        });
    }

    #[cfg(mobile)]
    {
        tauri::Builder::default()
            .run(tauri::generate_context!())
            .expect("error while building ZSB Studio iOS Tauri application");
    }
}
