"""Deterministic repository walk. It only decides *which files may contain entry points or schema*; reading them is the
LLM's job. Detection is by keyword, not by language, so any language works."""
import hashlib
import os
import re
import subprocess
from dataclasses import dataclass
from pathlib import Path

from .config import settings

LANGUAGES = {
    ".py": "python", ".go": "go", ".java": "java", ".kt": "kotlin", ".kts": "kotlin", ".scala": "scala",
    ".js": "javascript", ".jsx": "javascript", ".mjs": "javascript", ".cjs": "javascript", ".ts": "typescript",
    ".tsx": "typescript", ".php": "php", ".rb": "ruby", ".rs": "rust", ".cs": "csharp", ".ex": "elixir",
    ".exs": "elixir", ".clj": "clojure", ".swift": "swift", ".dart": "dart", ".lua": "lua", ".pl": "perl",
    ".sql": "sql", ".prisma": "prisma", ".graphql": "graphql", ".gql": "graphql", ".proto": "protobuf",
    ".yaml": "yaml", ".yml": "yaml", ".json": "json", ".xml": "xml", ".sh": "shell",
}
# Config-ish formats are only candidates when their name suggests an API spec, job schedule or schema.
CONFIG_LANGS = {"yaml", "json", "xml"}
CONFIG_NAME = re.compile(r"openapi|swagger|cron|schedule|job|worker|queue|schema|changelog|migration", re.I)
SKIP_DIRS = {".git", "node_modules", "vendor", "dist", "build", "target", ".venv", "venv", "__pycache__", ".next",
             ".gradle", ".idea", ".tox", "coverage", "bin", "obj", "out", ".terraform", "site-packages"}
SKIP_PATH = re.compile(r"(^|/)(tests?|__tests__|__mocks__|spec|specs|e2e|fixtures|testdata|mocks?)/|"
                       r"[._-](test|spec|mock)s?\.[a-z]+$|_test\.go$|\.min\.|\.generated\.|\.pb\.go$|\.lock$", re.I)
INTERESTING = re.compile(
    r"route|router|controller|endpoint|handler|@(get|post|put|patch|delete|request)\w*|app\.(get|post|put|patch|delete|use)|"
    r"\.(get|post|put|patch|delete)\(|handlefunc|servemux|mapget|mappost|httpget|httppost|resource|api_view|viewset|"
    r"path\(|url\(|graphql|resolver|grpc|rpc|"
    r"worker|consumer|subscribe|listener|kafka|rabbit|amqp|sqs|pubsub|nats|celery|sidekiq|bull|queue|job|"
    r"cron|schedule|@scheduled|periodic|"
    r"create\s+table|alter\s+table|references|foreign\s*key|@entity|@table|@column|model\b|schema|migration|"
    r"sequelize|typeorm|prisma|gorm|activerecord|hibernate|mongoose|sqlalchemy|knex|eloquent|ecto",
    re.I,
)


@dataclass
class FileInfo:
    path: str
    language: str
    size: int
    sha1: str
    candidate: bool


def list_paths(root: Path) -> list[str]:
    try:
        out = subprocess.run(["git", "-C", str(root), "ls-files", "-co", "--exclude-standard", "-z"],
                             capture_output=True, check=True, timeout=60).stdout
        paths = [p for p in out.decode(errors="replace").split("\0") if p]
        return [p for p in paths if (root / p).is_file() and not set(p.split("/")[:-1]) & SKIP_DIRS]
    except (subprocess.SubprocessError, FileNotFoundError, OSError):
        paths = []
        for dirpath, dirnames, files in os.walk(root):
            dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS and not d.startswith(".git")]
            paths += [os.path.relpath(os.path.join(dirpath, f), root) for f in files]
        return paths


def analyse(root: Path) -> list[FileInfo]:
    infos = []
    for rel in sorted(list_paths(root)):
        lang = LANGUAGES.get(Path(rel).suffix.lower())
        if not lang:
            continue
        try:
            data = (root / rel).read_bytes()
        except OSError:
            continue
        candidate = False
        if len(data) <= settings.max_file_bytes and b"\0" not in data[:2048] and not SKIP_PATH.search(rel):
            text = data.decode(errors="replace")
            if lang in CONFIG_LANGS:
                candidate = bool(CONFIG_NAME.search(rel)) and bool(INTERESTING.search(text))
            else:
                candidate = bool(INTERESTING.search(rel) or INTERESTING.search(text))
        infos.append(FileInfo(rel, lang, len(data), hashlib.sha1(data).hexdigest(), candidate))
    return infos


def batches(files: list[FileInfo]) -> list[list[FileInfo]]:
    """Group files of the same directory together (shared context), bounded by count and total size."""
    out, cur, size = [], [], 0
    for f in sorted(files, key=lambda f: (os.path.dirname(f.path), f.path)):
        if cur and (len(cur) >= settings.batch_max_files or size + f.size > settings.batch_max_bytes):
            out.append(cur)
            cur, size = [], 0
        cur.append(f)
        size += f.size
    if cur:
        out.append(cur)
    return out


def head_commit(root: Path) -> str | None:
    try:
        return subprocess.run(["git", "-C", str(root), "rev-parse", "HEAD"], capture_output=True, check=True,
                              timeout=10).stdout.decode().strip() or None
    except (subprocess.SubprocessError, FileNotFoundError, OSError):
        return None


def file_hash(root: Path, rel: str) -> str | None:
    try:
        return hashlib.sha1((root / rel).read_bytes()).hexdigest()
    except OSError:
        return None
