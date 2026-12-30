"""Resolves a "cli" key to the command and environment that launches it.

"claude", "copilot" and "opencode" always exist. Any other key is a user-defined AIProvider row: kind claude/copilot/
opencode reuses the built-in flag handling with a different command/env (e.g. a second account); kind "custom" runs the
command as typed.
"""
import json
import os
import shlex
import shutil
from dataclasses import dataclass, field

from sqlalchemy import select

from . import models as m
from .config import settings
from .db import SessionLocal

BUILTIN_KEYS = ("claude", "copilot", "opencode")
BUILTIN_NAMES = {"claude": "Claude", "copilot": "Copilot", "opencode": "OpenCode"}

# OpenCode is given only read-only file tools, in a dedicated agent whose rules are appended after any user config.
# Project config is disabled so a scanned repository cannot add tools, plugins or looser permissions.
OPENCODE_AGENT = "codeatlas"
OPENCODE_READONLY_PERMISSIONS = [
    {"action": "*", "resource": "*", "effect": "deny"},
    {"action": "read", "resource": "*", "effect": "allow"},
    {"action": "glob", "resource": "*", "effect": "allow"},
    {"action": "grep", "resource": "*", "effect": "allow"},
]


def split_command(command: str) -> list[str]:
    return shlex.split(command, posix=os.name != "nt")


def executable_exists(command: list[str]) -> bool:
    return bool(command) and shutil.which(command[0]) is not None


@dataclass
class ProviderConfig:
    key: str
    kind: str  # claude | copilot | opencode | custom
    command: list[str]
    env: dict[str, str] = field(default_factory=dict)


def _builtin_command(key: str) -> str:
    if key == "claude":
        return settings.claude_bin
    if key == "copilot":
        return settings.copilot_bin
    return settings.opencode_bin


def _rules(value) -> list:
    return [r for r in value if isinstance(r, dict)] if isinstance(value, list) else []


def _opencode_env(env: dict[str, str]) -> dict[str, str]:
    """Force OpenCode's read-only agent and ignore repo-local config; preserve any inline config the provider had."""
    config: dict = {}
    raw = env.get("OPENCODE_CONFIG_CONTENT")
    if raw:
        try:
            loaded = json.loads(raw)
        except json.JSONDecodeError:
            loaded = None
        if isinstance(loaded, dict):
            config = loaded
    agents = config.get("agents") if isinstance(config.get("agents"), dict) else {}
    agent = agents.get(OPENCODE_AGENT) if isinstance(agents.get(OPENCODE_AGENT), dict) else {}
    config["permissions"] = [*_rules(config.get("permissions")), *OPENCODE_READONLY_PERMISSIONS]
    config["agents"] = {
        **agents,
        OPENCODE_AGENT: {**agent, "description": "Read-only code analysis for CodeAtlas", "mode": "primary",
                         "permissions": OPENCODE_READONLY_PERMISSIONS},
    }
    return {**env, "OPENCODE_DISABLE_PROJECT_CONFIG": "1", "OPENCODE_CONFIG_CONTENT": json.dumps(config)}


def _env_for(kind: str, env: dict[str, str]) -> dict[str, str]:
    return _opencode_env(env) if kind == "opencode" else env


def resolve(key: str) -> ProviderConfig:
    if key in BUILTIN_KEYS:
        return ProviderConfig(key, key, [_builtin_command(key)], _env_for(key, {}))
    with SessionLocal() as s:
        row = s.scalar(select(m.AIProvider).where(m.AIProvider.key == key))
    if row is None:
        raise ValueError(f"unknown AI provider: {key}")
    env = {str(k): str(v) for k, v in (row.env or {}).items()}
    return ProviderConfig(row.key, row.kind, split_command(row.command), _env_for(row.kind, env))


def exists(key: str) -> bool:
    if key in BUILTIN_KEYS:
        return True
    with SessionLocal() as s:
        return s.scalar(select(m.AIProvider.id).where(m.AIProvider.key == key)) is not None


def row_entry(row: m.AIProvider) -> dict:
    try:
        available = executable_exists(split_command(row.command))
    except ValueError:
        available = False
    return {"key": row.key, "name": row.name, "kind": row.kind, "command": row.command,
            "env": {str(k): str(v) for k, v in (row.env or {}).items()}, "builtin": False, "available": available}


def list_providers() -> list[dict]:
    builtin = [{"key": k, "name": BUILTIN_NAMES[k], "kind": k, "command": _builtin_command(k), "env": {}, "builtin": True,
                "available": executable_exists([_builtin_command(k)])} for k in BUILTIN_KEYS]
    with SessionLocal() as s:
        rows = s.scalars(select(m.AIProvider).order_by(m.AIProvider.created_at)).all()
    return [*builtin, *(row_entry(r) for r in rows)]
