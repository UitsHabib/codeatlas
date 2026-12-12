"""Resolves a "cli" key to the command and environment that launches it.

"claude" and "copilot" always exist. Any other key is a user-defined AIProvider row: kind claude/copilot reuses the
built-in flag handling with a different command/env (e.g. a second account); kind "custom" runs the command as typed.
"""
import os
import shlex
import shutil
from dataclasses import dataclass, field

from sqlalchemy import select

from . import models as m
from .config import settings
from .db import SessionLocal

BUILTIN_KEYS = ("claude", "copilot")


def split_command(command: str) -> list[str]:
    return shlex.split(command, posix=os.name != "nt")


def executable_exists(command: list[str]) -> bool:
    return bool(command) and shutil.which(command[0]) is not None


@dataclass
class ProviderConfig:
    key: str
    kind: str  # claude | copilot | custom
    command: list[str]
    env: dict[str, str] = field(default_factory=dict)


def _builtin_command(key: str) -> str:
    return settings.claude_bin if key == "claude" else settings.copilot_bin


def resolve(key: str) -> ProviderConfig:
    if key in BUILTIN_KEYS:
        return ProviderConfig(key, key, [_builtin_command(key)])
    with SessionLocal() as s:
        row = s.scalar(select(m.AIProvider).where(m.AIProvider.key == key))
    if row is None:
        raise ValueError(f"unknown AI provider: {key}")
    return ProviderConfig(row.key, row.kind, split_command(row.command), {str(k): str(v) for k, v in (row.env or {}).items()})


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
    builtin = [{"key": k, "name": k.capitalize(), "kind": k, "command": _builtin_command(k), "env": {}, "builtin": True,
                "available": executable_exists([_builtin_command(k)])} for k in BUILTIN_KEYS]
    with SessionLocal() as s:
        rows = s.scalars(select(m.AIProvider).order_by(m.AIProvider.created_at)).all()
    return [*builtin, *(row_entry(r) for r in rows)]
