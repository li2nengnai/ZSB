from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="ZSB_", env_file=".env", extra="ignore")

    app_name: str = "ZSB 河北专升本学习助手"
    host: str = "127.0.0.1"
    port: int = 8000
    db_path: Path = Path(__file__).resolve().parents[2] / "data" / "zsb.db"

    default_user_id: str = "default_user"
    default_timezone: str = "Asia/Shanghai"
    day_rollover_hour: int = 4

    # Security & upload limits (M1 local boundary + M2 Tauri/AI)
    allowed_hosts: tuple[str, ...] = ("127.0.0.1", "localhost")
    allowed_origins: tuple[str, ...] = (
        "http://127.0.0.1:8000",
        "http://localhost:8000",
        "http://127.0.0.1:5173",
        "http://localhost:5173",
        "tauri://localhost",
        "http://tauri.localhost",
        "https://tauri.localhost",
        "zsbota://localhost",
        "http://zsbota.localhost",
    )
    max_upload_bytes_text: int = 10 * 1024 * 1024  # 10 MB (MD/JSON/Excel)
    max_upload_bytes_pdf: int = 20 * 1024 * 1024   # 20 MB (PDF)
    max_upload_bytes_image: int = 8 * 1024 * 1024  # 8 MB (M2 OCR images)
    max_import_items: int = 5000
    import_batch_ttl_sec: int = 1800  # 30 min

    # M2 Multi-channel AI security boundary
    ai_allowed_remote_hosts: tuple[str, ...] = (
        "api.openai.com",
        "api.deepseek.com",
        "dashscope.aliyuncs.com",
        "openrouter.ai",
        "generativelanguage.googleapis.com",
        "buddypool.ai",
        "api.buddypool.ai",
        "workbuddy.cn",
        "api.workbuddy.cn",
    )
    ai_extra_allowed_hosts: str = ""
    ai_allow_custom_https_hosts: bool = True
    ai_pool_cooldown_sec: float = 60.0
    ai_request_timeout_sec: float = 45.0

    @property
    def database_url(self) -> str:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        return f"sqlite+aiosqlite:///{self.db_path.as_posix()}"


settings = Settings()
