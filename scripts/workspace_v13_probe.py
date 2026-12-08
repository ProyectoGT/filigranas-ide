#!/usr/bin/env python3
"""VT-01 reproducible local host capability probe for Filigranas v1.3.

Stdlib-only, local CLI inspection:
- Probes availability and versions of local CLIs via bounded --version/--help calls.
- Zero reader threads: uses non-blocking OS pipes + selectors on POSIX with bounded
  per-slice reads, terminating only the probe's own process group on timeout or
  lingering descendant pipe writers. Non-POSIX subprocess capture is explicitly
  unsupported/unavailable without spawning processes or creating temporary files.
- Emits versioned JSON with validated version tokens and static reason codes only
  (never raw subprocess logs or personal paths).
- Distinguishes declared invocation policy from unverified child binary behavior,
  and distinguishes binary presence / confirmed CLI output from runtime verification.
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import io
import json
import math
import os
import platform
import re
import selectors
import shutil
import signal
import subprocess
import sys
import time
from typing import Any, Callable, Mapping, Sequence

SCHEMA_VERSION = "1.1.0"
PROBE_ID = "vt01-host-capabilities"
DEFAULT_TIMEOUT_SECONDS = 3.0
MAX_TIMEOUT_SECONDS = 30.0
MAX_OUTPUT_BYTES = 16384
READ_CHUNK_BYTES = 4096
MAX_DRAIN_READS_PER_SLICE = 32
MAX_OUTPUT_CHARS = 240
POST_EXIT_DRAIN_SECONDS = 0.05

SENSITIVE_ENV_MARKERS = (
    "TOKEN",
    "SECRET",
    "KEY",
    "PASS",
    "AUTH",
    "COOKIE",
    "CREDENTIAL",
    "SESSION",
)

STANDARD_TOOL_SPECS: tuple[tuple[str, str, tuple[str, ...]], ...] = (
    ("node", "node", ("--version",)),
    ("pnpm", "pnpm", ("--version",)),
    ("cargo", "cargo", ("--version",)),
    ("rustc", "rustc", ("--version",)),
    ("git", "git", ("--version",)),
    ("gh", "gh", ("--version",)),
    ("claude", "claude", ("--version",)),
    ("codex", "codex", ("--version",)),
    ("agy", "agy", ("--version",)),
    ("sbx", "sbx", ("--version",)),
)

# Terminal escape and control-character stripping patterns.
OSC_ESCAPE_RE = re.compile(r"\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?")
ANSI_STRING_RE = re.compile(r"\x1b[P^_X][^\x07\x1b]*(?:\x07|\x1b\\)?")
ANSI_CSI_RE = re.compile(r"\x1b(?:\[[0-9;?]*[ -/]*[@-~]|[@-Z\\-_])")
CONTROL_CHARS_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]")

# Personal path redaction patterns, supporting spaces in user, directory, and file names.
MAC_USER_PATH_RE = re.compile(
    r"/Users/(?:"
    r"(?:[^/\x00\r\n'\"`:;,\)\]\}>]{1,80}/)+"
    r"(?:[^/\x00\r\n'\"`:;,\)\]\}>]{1,80}\.[A-Za-z0-9]{1,10}|[^\s'\"`:;,\)\]\}>]+)?"
    r"|[^\s'\"`:;,\)\]\}>]+"
    r")"
)
LINUX_USER_PATH_RE = re.compile(
    r"/home/(?:"
    r"(?:[^/\x00\r\n'\"`:;,\)\]\}>]{1,80}/)+"
    r"(?:[^/\x00\r\n'\"`:;,\)\]\}>]{1,80}\.[A-Za-z0-9]{1,10}|[^\s'\"`:;,\)\]\}>]+)?"
    r"|[^\s'\"`:;,\)\]\}>]+"
    r")"
)
WIN_USER_PATH_RE = re.compile(
    r"[A-Za-z]:[\\/](?:Users|Documents and Settings)[\\/](?:"
    r"(?:[^\\/\x00\r\n'\"`;,\)\]\}>]{1,80}[\\/])+"
    r"(?:[^\\/\x00\r\n'\"`;,\)\]\}>]{1,80}\.[A-Za-z0-9]{1,10}|[^\s'\"`;,\)\]\}>]+)?"
    r"|[^\s'\"`;,\)\]\}>]+"
    r")",
    re.IGNORECASE,
)

SEMVER_TOKEN = r"v?\d+\.\d+(?:\.\d+)?(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?"
STRICT_SEMVER_TOKEN = r"\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?"

PRODUCT_VERSION_PATTERNS: dict[str, tuple[re.Pattern[str], ...]] = {
    "node": (
        re.compile(rf"(?m)^\s*(v{STRICT_SEMVER_TOKEN})\s*$"),
        re.compile(rf"(?i)\bnode(?:\.js)?\b[^\n]{{0,40}}?\b({SEMVER_TOKEN})\b"),
    ),
    "pnpm": (
        re.compile(rf"\A\s*({STRICT_SEMVER_TOKEN})\s*\Z"),
        re.compile(rf"(?i)\bpnpm\b[^\n]{{0,40}}?\b({SEMVER_TOKEN})\b"),
    ),
    "cargo": (re.compile(rf"(?i)\bcargo\s+({STRICT_SEMVER_TOKEN})\b"),),
    "rustc": (re.compile(rf"(?i)\brustc\s+({STRICT_SEMVER_TOKEN})\b"),),
    "git": (
        re.compile(
            r"(?i)\bgit\s+version\s+(\d+\.\d+(?:\.\d+)?(?:[.-][0-9A-Za-z.-]+)?)\b"
        ),
    ),
    "gh": (re.compile(rf"(?i)\bgh\s+version\s+({STRICT_SEMVER_TOKEN})\b"),),
    "claude": (
        re.compile(rf"(?i)\bclaude\b[^\n]{{0,60}}?\b({SEMVER_TOKEN})\b"),
        re.compile(rf"(?i)\b({SEMVER_TOKEN})\b[^\n]{{0,60}}?\bclaude\b"),
    ),
    "codex": (
        re.compile(rf"(?i)\bcodex(?:-[a-z0-9]+)?\b[^\n]{{0,60}}?\b({SEMVER_TOKEN})\b"),
        re.compile(rf"(?i)\b({SEMVER_TOKEN})\b[^\n]{{0,60}}?\bcodex\b"),
    ),
    "agy": (
        re.compile(
            rf"(?i)\b(?:agy|antigravity)\b[^\n]{{0,60}}?\b({SEMVER_TOKEN})\b"
        ),
        re.compile(
            rf"(?i)\b({SEMVER_TOKEN})\b[^\n]{{0,60}}?\b(?:agy|antigravity)\b"
        ),
        re.compile(
            rf"\A\s*({STRICT_SEMVER_TOKEN})\s*\n\s*[0-9a-f]{{7,40}}\s*\n\s*(?:x64|arm64|ia32|aarch64|x86_64)\s*\Z"
        ),
    ),
    "sbx": (
        re.compile(rf"(?i)\bsbx\b[^\n]{{0,60}}?\b({SEMVER_TOKEN})\b"),
        re.compile(
            rf"(?i)\bdocker\s+sandbox(?:es)?\b[^\n]{{0,60}}?\b({SEMVER_TOKEN})\b"
        ),
    ),
}

DOCKER_GENERIC_USAGE_RE = re.compile(
    r"usage:\s+docker\s+\[options\]\s+command\b", re.IGNORECASE
)
DOCKER_SANDBOX_USAGE_RE = re.compile(
    r"usage:\s+docker\s+sandbox\b", re.IGNORECASE
)
DOCKER_UNKNOWN_CMD_RE = re.compile(
    r"(?:'sandbox'\s+is\s+not\s+a\s+docker\s+command|unknown\s+(?:command|shorthand\s+flag|flag)\b)",
    re.IGNORECASE,
)


def validate_timeout(timeout_seconds: Any) -> float:
    """Validate that timeout_seconds is a finite float strictly in (0, MAX_TIMEOUT_SECONDS]."""
    if isinstance(timeout_seconds, bool) or not isinstance(
        timeout_seconds, (int, float)
    ):
        raise ValueError("timeout_seconds must be a finite number")
    value = float(timeout_seconds)
    if not math.isfinite(value) or value <= 0.0 or value > MAX_TIMEOUT_SECONDS:
        raise ValueError(
            f"timeout_seconds must be finite and in (0, {MAX_TIMEOUT_SECONDS}]"
        )
    return value


def validate_max_bytes(max_bytes: Any) -> int:
    """Validate positive integer byte cap."""
    if isinstance(max_bytes, bool) or not isinstance(max_bytes, int) or max_bytes <= 0:
        raise ValueError("max_bytes must be a positive integer")
    return max_bytes


def build_probe_env(base_env: Mapping[str, str] | None = None) -> dict[str, str]:
    """Return a sanitized environment without credential-like variables."""
    source = os.environ if base_env is None else base_env
    sanitized = {
        k: v
        for k, v in source.items()
        if not any(marker in k.upper() for marker in SENSITIVE_ENV_MARKERS)
    }
    sanitized["NO_COLOR"] = "1"
    sanitized["CLICOLOR"] = "0"
    sanitized["LC_ALL"] = "C"
    return sanitized


def decode_bytes_safely(raw: bytes | str | None) -> tuple[str, bool]:
    """Decode bounded bytes without raising on non-UTF-8 sequences."""
    if raw is None:
        return "", False
    if isinstance(raw, str):
        return raw[:MAX_OUTPUT_BYTES], False
    bounded = raw[:MAX_OUTPUT_BYTES]
    try:
        return bounded.decode("utf-8", errors="strict"), False
    except UnicodeDecodeError:
        return bounded.decode("utf-8", errors="replace"), True


def strip_terminal_controls(text: str) -> str:
    """Remove OSC, DCS/APC, CSI/ESC sequences, NUL, BEL, and C0/C1 control chars."""
    cleaned = OSC_ESCAPE_RE.sub("", text)
    cleaned = ANSI_STRING_RE.sub("", cleaned)
    cleaned = ANSI_CSI_RE.sub("", cleaned)
    cleaned = cleaned.replace("\r\n", "\n").replace("\r", "\n").replace("\t", " ")
    return CONTROL_CHARS_RE.sub("", cleaned)


def sanitize_text(
    text: str,
    *,
    max_chars: int = MAX_OUTPUT_CHARS,
    extra_redactions: Sequence[str] = (),
) -> str:
    """Strip terminal/control sequences, redact personal/workspace paths, and bound length."""
    cleaned = strip_terminal_controls(text)
    targets = [c for c in extra_redactions if c and len(c) > 1]
    for getter in (lambda: os.path.expanduser("~"), os.getcwd):
        try:
            val = getter()
            if val and val != "~" and len(val) > 1:
                targets.append(val)
        except Exception:
            pass
    for target in sorted(set(targets), key=len, reverse=True):
        cleaned = cleaned.replace(target, "<REDACTED_PATH>")

    cleaned = MAC_USER_PATH_RE.sub("<REDACTED_PATH>", cleaned)
    cleaned = LINUX_USER_PATH_RE.sub("<REDACTED_PATH>", cleaned)
    cleaned = WIN_USER_PATH_RE.sub("<REDACTED_PATH>", cleaned)

    lines = [line.strip() for line in cleaned.split("\n") if line.strip()]
    compact = " | ".join(lines)
    if len(compact) > max_chars:
        suffix = "... [truncated]"
        compact = compact[: max(0, max_chars - len(suffix))].rstrip() + suffix
    return compact


def confirm_tool_identity(tool_id: str, raw_text: str) -> tuple[bool, str | None]:
    """Confirm expected product signature and extract clean version token."""
    cleaned = strip_terminal_controls(raw_text).strip()
    if not cleaned:
        return False, None
    patterns = PRODUCT_VERSION_PATTERNS.get(tool_id, ())
    for pattern in patterns:
        match = pattern.search(cleaned)
        if match:
            return True, match.group(1)
    return False, None


def _cleanup_probe_process_group(proc: Any, *, started_new_session: bool) -> None:
    """Terminate only the process group created by this probe, never foreign groups."""
    pid = getattr(proc, "pid", None)
    if (
        started_new_session
        and os.name == "posix"
        and hasattr(os, "killpg")
        and isinstance(pid, int)
        and pid > 1
        and pid != os.getpid()
    ):
        try:
            own_pgid = os.getpgid(0)
        except OSError:
            own_pgid = None
        if own_pgid != pid:
            try:
                os.killpg(pid, signal.SIGKILL)
            except (ProcessLookupError, PermissionError, OSError):
                pass
    try:
        proc.kill()
    except (ProcessLookupError, OSError, AttributeError):
        pass
    try:
        proc.wait(timeout=0.2)
    except Exception:
        pass


def _stream_fd_or_none(stream: Any) -> int | None:
    if stream is None or isinstance(stream, io.BytesIO):
        return None
    try:
        fd = stream.fileno()
    except (AttributeError, OSError, io.UnsupportedOperation, ValueError):
        return None
    return fd if isinstance(fd, int) and fd >= 0 else None


def _read_bytesio_bounded(
    stream: io.BytesIO, max_bytes: int
) -> tuple[bytes, bool]:
    chunk = stream.read(max_bytes + 1)
    if len(chunk) > max_bytes:
        return chunk[:max_bytes], True
    return chunk, False


def _drain_fd_nonblocking(
    fd: int, max_bytes: int, sink: bytearray, trunc_flag: list[bool]
) -> bool:
    """Read bounded chunks from non-blocking fd, yielding back to deadline loop.

    Returns True only when EOF (or terminal fd error) is reached."""
    for _ in range(MAX_DRAIN_READS_PER_SLICE):
        try:
            chunk = os.read(fd, READ_CHUNK_BYTES)
        except BlockingIOError:
            return False
        except OSError:
            return True
        if not chunk:
            return True
        remaining = max_bytes - len(sink)
        if remaining > 0:
            sink.extend(chunk[:remaining])
            if len(chunk) > remaining:
                trunc_flag[0] = True
        else:
            trunc_flag[0] = True
    return False


def execute_bounded_command(
    argv: Sequence[str],
    *,
    timeout_seconds: float,
    probe_env: Mapping[str, str],
    popen_cls: Callable[..., Any] | None = None,
    max_bytes: int = MAX_OUTPUT_BYTES,
) -> dict[str, Any]:
    """Execute argv without shell or reader threads, with bounded memory and cleanup."""
    timeout_val = validate_timeout(timeout_seconds)
    cap_bytes = validate_max_bytes(max_bytes)
    effective_popen = subprocess.Popen if popen_cls is None else popen_cls
    started = time.monotonic()

    if os.name != "posix" and popen_cls is None:
        return {
            "returncode": None,
            "stdout": b"",
            "stderr": b"",
            "timed_out": False,
            "output_truncated": False,
            "incomplete_read": False,
            "capture_unavailable": True,
            "os_error_code": None,
            "duration_ms": 0,
        }

    popen_kwargs: dict[str, Any] = {
        "stdout": subprocess.PIPE,
        "stderr": subprocess.PIPE,
        "stdin": subprocess.DEVNULL,
        "shell": False,
        "env": dict(probe_env),
        "bufsize": 0,
    }
    started_new_session = False
    if os.name == "posix":
        popen_kwargs["start_new_session"] = True
        started_new_session = True

    try:
        proc = effective_popen(list(argv), **popen_kwargs)
    except OSError as exc:
        return {
            "returncode": None,
            "stdout": b"",
            "stderr": b"",
            "timed_out": False,
            "output_truncated": False,
            "incomplete_read": False,
            "capture_unavailable": False,
            "os_error_code": type(exc).__name__,
            "duration_ms": int((time.monotonic() - started) * 1000),
        }

    stdout_buf = bytearray()
    stderr_buf = bytearray()
    stdout_trunc = [False]
    stderr_trunc = [False]
    timed_out = False
    incomplete_read = False
    returncode: int | None = None

    out_stream = getattr(proc, "stdout", None)
    err_stream = getattr(proc, "stderr", None)
    out_fd = _stream_fd_or_none(out_stream)
    err_fd = _stream_fd_or_none(err_stream)

    sel: selectors.BaseSelector | None = None
    try:
        for stream, fd in ((out_stream, out_fd), (err_stream, err_fd)):
            if stream is not None and fd is None and not isinstance(stream, io.BytesIO):
                incomplete_read = True

        if incomplete_read:
            try:
                returncode = proc.wait(timeout=timeout_val)
            except subprocess.TimeoutExpired:
                timed_out = True
        elif out_fd is None and err_fd is None:
            try:
                returncode = proc.wait(timeout=timeout_val)
            except subprocess.TimeoutExpired:
                timed_out = True
            if isinstance(out_stream, io.BytesIO):
                data, trunc = _read_bytesio_bounded(out_stream, cap_bytes)
                stdout_buf.extend(data)
                stdout_trunc[0] = trunc
            if isinstance(err_stream, io.BytesIO):
                data, trunc = _read_bytesio_bounded(err_stream, cap_bytes)
                stderr_buf.extend(data)
                stderr_trunc[0] = trunc
        else:
            if isinstance(out_stream, io.BytesIO):
                data, trunc = _read_bytesio_bounded(out_stream, cap_bytes)
                stdout_buf.extend(data)
                stdout_trunc[0] = trunc
            if isinstance(err_stream, io.BytesIO):
                data, trunc = _read_bytesio_bounded(err_stream, cap_bytes)
                stderr_buf.extend(data)
                stderr_trunc[0] = trunc

            sel = selectors.DefaultSelector()
            active_fds: dict[int, tuple[bytearray, list[bool]]] = {}
            for fd, buf, flag in (
                (out_fd, stdout_buf, stdout_trunc),
                (err_fd, stderr_buf, stderr_trunc),
            ):
                if fd is not None:
                    os.set_blocking(fd, False)
                    sel.register(fd, selectors.EVENT_READ)
                    active_fds[fd] = (buf, flag)

            deadline = started + timeout_val
            post_exit_deadline: float | None = None

            while active_fds:
                now = time.monotonic()
                if now >= deadline:
                    timed_out = True
                    break

                if returncode is None:
                    returncode = proc.poll()
                    if returncode is not None:
                        post_exit_deadline = min(
                            deadline, time.monotonic() + POST_EXIT_DRAIN_SECONDS
                        )

                if post_exit_deadline is not None and now >= post_exit_deadline:
                    for fd in list(active_fds):
                        buf, flag = active_fds[fd]
                        if _drain_fd_nonblocking(fd, cap_bytes, buf, flag):
                            sel.unregister(fd)
                            active_fds.pop(fd, None)
                    if active_fds:
                        incomplete_read = True
                    break

                limit = (
                    min(deadline, post_exit_deadline)
                    if post_exit_deadline is not None
                    else deadline
                )
                wait_slice = max(0.0, min(0.02, limit - now))
                events = sel.select(timeout=wait_slice)
                for key, _ in events:
                    fd = key.fd
                    if fd not in active_fds:
                        continue
                    buf, flag = active_fds[fd]
                    if _drain_fd_nonblocking(fd, cap_bytes, buf, flag):
                        sel.unregister(fd)
                        active_fds.pop(fd, None)

            if not timed_out and not incomplete_read and returncode is None:
                remaining_wait = max(0.001, deadline - time.monotonic())
                try:
                    returncode = proc.wait(timeout=remaining_wait)
                except subprocess.TimeoutExpired:
                    timed_out = True
    finally:
        if sel is not None:
            try:
                sel.close()
            except Exception:
                pass
        if timed_out or incomplete_read:
            _cleanup_probe_process_group(
                proc, started_new_session=started_new_session
            )
        for stream in (out_stream, err_stream):
            if stream is not None:
                try:
                    stream.close()
                except Exception:
                    pass
        if not timed_out and returncode is None:
            try:
                returncode = proc.wait(timeout=0.1)
            except Exception:
                pass

    return {
        "returncode": None if timed_out else returncode,
        "stdout": bytes(stdout_buf),
        "stderr": bytes(stderr_buf),
        "timed_out": timed_out,
        "output_truncated": stdout_trunc[0] or stderr_trunc[0],
        "incomplete_read": incomplete_read,
        "capture_unavailable": False,
        "os_error_code": None,
        "duration_ms": int((time.monotonic() - started) * 1000),
    }


def classify_docker_sandbox_help(
    exit_code: int | None, stdout_text: str, stderr_text: str
) -> tuple[str, str, bool, bool, list[str]]:
    """Classify `docker sandbox --help`, rejecting generic Docker help on exit 0."""
    combined = strip_terminal_controls(
        "\n".join(p for p in (stdout_text, stderr_text) if p)
    ).strip()
    if DOCKER_UNKNOWN_CMD_RE.search(combined):
        return (
            "absent",
            "docker_sandbox_subcommand_absent",
            False,
            False,
            [
                "Docker CLI reported that 'sandbox' is not a valid subcommand.",
                "Docker Engine fallback is prohibited (SB-01).",
            ],
        )
    if exit_code != 0:
        return (
            "absent",
            "nonzero_exit",
            False,
            False,
            [
                f"docker sandbox --help exited with code {exit_code}.",
                "Docker Engine fallback is prohibited (SB-01).",
            ],
        )

    has_sandbox_usage = bool(DOCKER_SANDBOX_USAGE_RE.search(combined))
    has_generic_usage = bool(DOCKER_GENERIC_USAGE_RE.search(combined))
    lower = combined.lower()
    has_generic_markers = (
        "a self-sufficient runtime for containers" in lower
        or "common commands:" in lower
        or "management commands:" in lower
    )
    if has_generic_usage or (has_generic_markers and not has_sandbox_usage):
        return (
            "false_positive_generic_help",
            "docker_generic_help_false_positive",
            False,
            True,
            [
                "docker sandbox --help returned generic Docker CLI help with exit 0; rejected as false positive.",
                "Docker Engine fallback is prohibited (SB-01).",
            ],
        )
    if has_sandbox_usage:
        return (
            "present",
            "docker_sandbox_help_confirmed",
            True,
            False,
            [
                "docker sandbox subcommand help confirmed (CLI help only; real microVM runtime not tested).",
                "Standalone sbx CLI is preferred per SB-01.",
            ],
        )
    return (
        "false_positive_generic_help",
        "unconfirmed_docker_sandbox_help",
        False,
        True,
        [
            "docker sandbox --help exited 0 without confirming 'Usage: docker sandbox'; rejected conservatively.",
            "Docker Engine fallback is prohibited (SB-01).",
        ],
    )


def _probe_tool(
    tool_id: str,
    binary: str,
    args: tuple[str, ...],
    *,
    is_docker_sandbox: bool,
    timeout_seconds: float,
    which_fn: Callable[[str], str | None],
    popen_cls: Callable[..., Any] | None,
    probe_env: Mapping[str, str],
) -> tuple[dict[str, Any], bool]:
    logical_command = [binary, *args]
    resolved = which_fn(binary)
    if not resolved:
        notes = (
            [
                "docker CLI not found in PATH.",
                "Docker Engine fallback is prohibited (SB-01).",
            ]
            if is_docker_sandbox
            else ["Binary not found in PATH."]
        )
        return (
            {
                "binary_present": False,
                "product_confirmed": False,
                "status": "absent",
                "reason_code": "binary_not_found",
                "command": logical_command,
                "exit_code": None,
                "version": None,
                "output_truncated": False,
                "incomplete_read": False,
                "non_utf8_detected": False,
                "timed_out": False,
                "duration_ms": 0,
                "notes": notes,
            },
            False,
        )

    res = execute_bounded_command(
        [resolved, *args],
        timeout_seconds=timeout_seconds,
        probe_env=probe_env,
        popen_cls=popen_cls,
    )
    if res.get("capture_unavailable"):
        notes = [
            "Bounded non-POSIX subprocess capture is unsupported/unavailable; process was not launched."
        ]
        if is_docker_sandbox:
            notes.append("Docker Engine fallback is prohibited (SB-01).")
        return (
            {
                "binary_present": False if is_docker_sandbox else True,
                "product_confirmed": False,
                "status": "unavailable",
                "reason_code": "non_posix_capture_unsupported",
                "command": logical_command,
                "exit_code": None,
                "version": None,
                "output_truncated": False,
                "incomplete_read": False,
                "non_utf8_detected": False,
                "timed_out": False,
                "duration_ms": res["duration_ms"],
                "notes": notes,
            },
            False,
        )
    if res["os_error_code"] is not None:
        return (
            {
                "binary_present": False,
                "product_confirmed": False,
                "status": "error",
                "reason_code": f"os_error:{res['os_error_code']}",
                "command": logical_command,
                "exit_code": None,
                "version": None,
                "output_truncated": False,
                "incomplete_read": False,
                "non_utf8_detected": False,
                "timed_out": False,
                "duration_ms": res["duration_ms"],
                "notes": [
                    f"OS error ({res['os_error_code']}) while launching binary."
                ],
            },
            False,
        )

    out_text, out_non_utf8 = decode_bytes_safely(res["stdout"])
    err_text, err_non_utf8 = decode_bytes_safely(res["stderr"])
    non_utf8 = out_non_utf8 or err_non_utf8

    extra_notes: list[str] = []
    if non_utf8:
        extra_notes.append("Non-UTF-8 bytes detected in output and safely replaced.")
    if res["output_truncated"]:
        extra_notes.append(
            f"Captured stream exceeded {MAX_OUTPUT_BYTES} bytes and was capped."
        )

    if res["timed_out"]:
        base_notes = (
            [
                f"docker sandbox --help timed out after {timeout_seconds:.1f}s.",
                "Docker Engine fallback is prohibited (SB-01).",
            ]
            if is_docker_sandbox
            else [f"Probe timed out after {timeout_seconds:.1f}s."]
        )
        return (
            {
                "binary_present": False if is_docker_sandbox else True,
                "product_confirmed": False,
                "status": "timeout",
                "reason_code": "timeout",
                "command": logical_command,
                "exit_code": None,
                "version": None,
                "output_truncated": res["output_truncated"],
                "incomplete_read": res["incomplete_read"],
                "non_utf8_detected": non_utf8,
                "timed_out": True,
                "duration_ms": res["duration_ms"],
                "notes": base_notes + extra_notes,
            },
            False,
        )

    if res["incomplete_read"]:
        return (
            {
                "binary_present": False if is_docker_sandbox else True,
                "product_confirmed": False,
                "status": "incomplete_read",
                "reason_code": "incomplete_stream_after_exit",
                "command": logical_command,
                "exit_code": res["returncode"],
                "version": None,
                "output_truncated": res["output_truncated"],
                "incomplete_read": True,
                "non_utf8_detected": non_utf8,
                "timed_out": False,
                "duration_ms": res["duration_ms"],
                "notes": [
                    "Output stream remained open after child exit; probe process group cleaned up and product left unconfirmed."
                ]
                + extra_notes,
            },
            False,
        )

    if is_docker_sandbox:
        status, reason_code, plugin_confirmed, generic_fp, notes = (
            classify_docker_sandbox_help(res["returncode"], out_text, err_text)
        )
        return (
            {
                "binary_present": plugin_confirmed,
                "product_confirmed": plugin_confirmed,
                "status": status,
                "reason_code": reason_code,
                "command": logical_command,
                "exit_code": res["returncode"],
                "version": None,
                "output_truncated": res["output_truncated"],
                "incomplete_read": False,
                "non_utf8_detected": non_utf8,
                "timed_out": False,
                "duration_ms": res["duration_ms"],
                "notes": notes + extra_notes,
            },
            generic_fp,
        )

    if res["returncode"] == 0:
        combined = "\n".join(p for p in (out_text, err_text) if p)
        confirmed, version = confirm_tool_identity(tool_id, combined)
        if not confirmed:
            return (
                {
                    "binary_present": True,
                    "product_confirmed": False,
                    "status": "unconfirmed",
                    "reason_code": "unconfirmed_product_output",
                    "command": logical_command,
                    "exit_code": 0,
                    "version": None,
                    "output_truncated": res["output_truncated"],
                    "incomplete_read": False,
                    "non_utf8_detected": non_utf8,
                    "timed_out": False,
                    "duration_ms": res["duration_ms"],
                    "notes": [
                        "Executable exited 0, but expected product identity/version signature was not confirmed."
                    ]
                    + extra_notes,
                },
                False,
            )
        return (
            {
                "binary_present": True,
                "product_confirmed": True,
                "status": "present",
                "reason_code": "confirmed_cli_version",
                "command": logical_command,
                "exit_code": 0,
                "version": version,
                "output_truncated": res["output_truncated"],
                "incomplete_read": False,
                "non_utf8_detected": non_utf8,
                "timed_out": False,
                "duration_ms": res["duration_ms"],
                "notes": extra_notes,
            },
            False,
        )

    return (
        {
            "binary_present": True,
            "product_confirmed": False,
            "status": "error",
            "reason_code": "nonzero_exit",
            "command": logical_command,
            "exit_code": res["returncode"],
            "version": None,
            "output_truncated": res["output_truncated"],
            "incomplete_read": False,
            "non_utf8_detected": non_utf8,
            "timed_out": False,
            "duration_ms": res["duration_ms"],
            "notes": extra_notes
            + [f"Command exited with code {res['returncode']}."],
        },
        False,
    )


def _provider_capability(
    tool_name: str, tool_result: Mapping[str, Any]
) -> dict[str, Any]:
    if tool_result["status"] == "present" and tool_result["product_confirmed"]:
        return {
            "status": "pendiente_de_prueba",
            "binary_present": True,
            "product_confirmed": True,
            "integration_verified": False,
            "reason": (
                f"{tool_name} CLI version output matched expected signature, but authentication, "
                "model catalog, ordered multimodal payloads, streaming, permissions, cancel, "
                "and steer were not tested."
            ),
            "blocking_tools": [],
            "next_trial": f"Run VT-01 provider adapter trial for {tool_name}.",
        }
    return {
        "status": "bloqueada",
        "binary_present": bool(tool_result["binary_present"]),
        "product_confirmed": False,
        "integration_verified": False,
        "reason": (
            f"{tool_name} CLI is unavailable or unconfirmed "
            f"(status={tool_result['status']}, reason={tool_result['reason_code']})."
        ),
        "blocking_tools": [tool_name],
        "next_trial": f"Install/verify {tool_name} CLI before VT-01 adapter trial.",
    }


def build_capabilities(
    tools: Mapping[str, Mapping[str, Any]],
    docker_sandboxes_summary: Mapping[str, Any],
) -> dict[str, dict[str, Any]]:
    """Derive VT-01 capability states dynamically; CLI versions never certify runtime."""
    toolchain = ("node", "pnpm", "cargo", "rustc", "git")
    missing_tc = [
        n
        for n in toolchain
        if not (tools[n]["status"] == "present" and tools[n]["product_confirmed"])
    ]
    host_toolchain = (
        {
            "status": "bloqueada",
            "binary_present": False,
            "product_confirmed": False,
            "integration_verified": False,
            "reason": "Missing or unconfirmed local build toolchain CLI(s): "
            + ", ".join(missing_tc)
            + ".",
            "blocking_tools": missing_tc,
            "next_trial": "Restore/verify toolchain binaries and run pnpm build / cargo check.",
        }
        if missing_tc
        else {
            "status": "pendiente_de_prueba",
            "binary_present": True,
            "product_confirmed": True,
            "integration_verified": False,
            "reason": (
                "Local build CLI versions confirmed; CLI versions do not certify "
                "pnpm build, Rust compilation, or native test suites."
            ),
            "blocking_tools": [],
            "next_trial": "Execute repository build and test baseline.",
        }
    )

    sbx_ok = bool(docker_sandboxes_summary["sbx_cli_confirmed"])
    plugin_ok = bool(docker_sandboxes_summary["docker_sandbox_plugin_confirmed"])
    generic_fp = bool(docker_sandboxes_summary["docker_generic_help_false_positive"])
    if sbx_ok or plugin_ok:
        cli_label = "Standalone sbx CLI" if sbx_ok else "docker sandbox plugin CLI"
        docker_sandbox_cap = {
            "status": "pendiente_de_prueba",
            "binary_present": True,
            "product_confirmed": True,
            "integration_verified": False,
            "reason": (
                f"{cli_label} signature confirmed, but CLI version/help never proves "
                "sandbox runtime: microVM creation, private daemon, isolated checkout, "
                "native agent transport, PTY, loopback preview, and host-daemon non-use "
                "remain untested. Docker Engine fallback is prohibited."
            ),
            "blocking_tools": [],
            "next_trial": "Run VT-01 Docker Sandboxes runtime isolation trial.",
        }
    else:
        fp_note = (
            " (docker sandbox --help returned generic Docker CLI help and was rejected as false positive)"
            if generic_fp
            else ""
        )
        docker_sandbox_cap = {
            "status": "bloqueada",
            "binary_present": bool(docker_sandboxes_summary["sbx_binary_present"]),
            "product_confirmed": False,
            "integration_verified": False,
            "reason": (
                "Neither a confirmed sbx CLI nor a confirmed docker sandbox plugin CLI is available"
                f"{fp_note}. Docker Engine fallback is prohibited (SB-01)."
            ),
            "blocking_tools": ["sbx", "docker_sandbox"],
            "next_trial": "Install Docker Sandboxes (sbx standalone preferred) before E3 trials.",
        }

    gh_ok = (
        tools["gh"]["status"] == "present" and bool(tools["gh"]["product_confirmed"])
    )
    return {
        "host_toolchain": host_toolchain,
        "core_runtime_ownership": {
            "status": "pendiente_de_prueba",
            "binary_present": None,
            "product_confirmed": None,
            "integration_verified": False,
            "reason": (
                "Requires HEAD ownership inspection (SQLite, streams, PTY, scheduler) "
                "and snapshot/replay trial; cannot be inferred from CLI versions."
            ),
            "blocking_tools": [],
            "next_trial": "Run VT-01 core runtime ownership & snapshot/replay trial.",
        },
        "provider_claude": _provider_capability("claude", tools["claude"]),
        "provider_codex": _provider_capability("codex", tools["codex"]),
        "provider_agy": _provider_capability("agy", tools["agy"]),
        "docker_sandboxes": docker_sandbox_cap,
        "browser_qa": {
            "status": "pendiente_de_prueba",
            "binary_present": None,
            "product_confirmed": None,
            "integration_verified": False,
            "reason": (
                "Requires isolated browser/Playwright session, frame authenticity, "
                "lease control, origin policy, and trace trial."
            ),
            "blocking_tools": [],
            "next_trial": "Run VT-01 Browser QA isolation and frame verification trial.",
        },
        "remote_host_client": {
            "status": "pendiente_de_prueba",
            "binary_present": None,
            "product_confirmed": None,
            "integration_verified": False,
            "reason": (
                "Requires host-client pairing over private route, mutual identity, "
                "snapshot/delta sync, and revocation trial."
            ),
            "blocking_tools": [],
            "next_trial": "Run VT-01 Remote host/client pairing and reconnect trial.",
        },
        "github_integration": {
            "status": "pendiente_de_prueba" if gh_ok else "bloqueada",
            "binary_present": bool(tools["gh"]["binary_present"]),
            "product_confirmed": gh_ok,
            "integration_verified": False,
            "reason": (
                "gh CLI version confirmed; credentials, repository access, PRs, and CI checks "
                "were not intentionally queried."
                if gh_ok
                else f"gh CLI unavailable or unconfirmed (status={tools['gh']['status']})."
            ),
            "blocking_tools": [] if gh_ok else ["gh"],
            "next_trial": "Verify authorized GitHub integration in E2/E4 scope.",
        },
        "coolify_api": {
            "status": "bloqueada",
            "binary_present": None,
            "product_confirmed": None,
            "integration_verified": False,
            "reason": (
                "No staging instance or API token queried in local VT-01 host probe; "
                "blocked until authorized staging contract trial."
            ),
            "blocking_tools": [],
            "next_trial": "Confirm product/instance contract and run authorized staging trial.",
        },
        "cloudflare_api": {
            "status": "bloqueada",
            "binary_present": None,
            "product_confirmed": None,
            "integration_verified": False,
            "reason": (
                "No test zone or API token queried in local VT-01 host probe; "
                "blocked until authorized DNS contract trial."
            ),
            "blocking_tools": [],
            "next_trial": "Run authorized test-zone DNS plan/reconcile contract trial.",
        },
    }


def run_probe(
    *,
    timeout_seconds: float = DEFAULT_TIMEOUT_SECONDS,
    which_fn: Callable[[str], str | None] | None = None,
    popen_cls: Callable[..., Any] | None = None,
    now_fn: Callable[[], datetime] | None = None,
    base_env: Mapping[str, str] | None = None,
) -> dict[str, Any]:
    """Run all bounded local VT-01 host CLI probes and return versioned JSON data."""
    validated_timeout = validate_timeout(timeout_seconds)
    effective_which = shutil.which if which_fn is None else which_fn
    effective_now = (
        (lambda: datetime.now(timezone.utc)) if now_fn is None else now_fn
    )
    probe_env = build_probe_env(base_env)

    tools: dict[str, dict[str, Any]] = {}
    for tool_id, binary, args in STANDARD_TOOL_SPECS:
        tools[tool_id], _ = _probe_tool(
            tool_id,
            binary,
            args,
            is_docker_sandbox=False,
            timeout_seconds=validated_timeout,
            which_fn=effective_which,
            popen_cls=popen_cls,
            probe_env=probe_env,
        )

    tools["docker_sandbox"], generic_fp = _probe_tool(
        "docker_sandbox",
        "docker",
        ("sandbox", "--help"),
        is_docker_sandbox=True,
        timeout_seconds=validated_timeout,
        which_fn=effective_which,
        popen_cls=popen_cls,
        probe_env=probe_env,
    )

    sbx_binary_present = bool(tools["sbx"]["binary_present"])
    sbx_confirmed = bool(
        tools["sbx"]["status"] == "present" and tools["sbx"]["product_confirmed"]
    )
    docker_plugin_confirmed = bool(
        tools["docker_sandbox"]["status"] == "present"
        and tools["docker_sandbox"]["product_confirmed"]
    )
    preferred_cli = (
        "sbx"
        if sbx_confirmed
        else ("docker sandbox" if docker_plugin_confirmed else None)
    )
    docker_sandboxes_summary = {
        "sbx_binary_present": sbx_binary_present,
        "sbx_cli_confirmed": sbx_confirmed,
        "docker_sandbox_plugin_confirmed": docker_plugin_confirmed,
        "docker_generic_help_false_positive": generic_fp,
        "preferred_cli": preferred_cli,
        "docker_engine_fallback_allowed": False,
        "sandbox_runtime_verified": False,
    }

    ts = effective_now()
    ts = (
        ts.replace(tzinfo=timezone.utc)
        if ts.tzinfo is None
        else ts.astimezone(timezone.utc)
    )

    return {
        "schema_version": SCHEMA_VERSION,
        "probe_id": PROBE_ID,
        "collected_at_utc": ts.isoformat().replace("+00:00", "Z"),
        "platform": {
            "system": platform.system(),
            "release": platform.release(),
            "machine": platform.machine(),
            "python_version": platform.python_version(),
        },
        "probe_policy": {
            "mode": "declared_invocation_policy_not_syscall_verified",
            "allowed_flags_only": ["--version", "--help"],
            "intentional_credential_queries": False,
            "intentional_network_queries": False,
            "intentional_docker_daemon_queries": False,
            "docker_engine_fallback_allowed": False,
            "shell_used": False,
            "sensitive_env_vars_stripped": True,
            "raw_stdout_emitted": False,
            "child_side_effects_observable": False,
            "child_network_or_daemon_certified_absent": False,
            "timeout_seconds": validated_timeout,
            "max_output_bytes": MAX_OUTPUT_BYTES,
        },
        "tools": tools,
        "docker_sandboxes": docker_sandboxes_summary,
        "capabilities": build_capabilities(tools, docker_sandboxes_summary),
        "limitations": [
            "Binary presence and --version/--help output never certify provider, sandbox, Browser QA, Remote, or API integrations.",
            "Probe policy avoids intentional credential, network, or daemon commands, but opaque child binaries are not syscall-traced so absence of child network/daemon side effects is not certified.",
            "Raw subprocess stdout/stderr is omitted by design to prevent log or personal-path leakage.",
            "VT-01 host probe is a Phase 0 diagnostic cut and does not certify E1, gates G0..GE5, or product completion.",
        ],
    }


def _parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Run local VT-01 host capability probe and emit sanitized JSON to stdout."
    )
    parser.add_argument(
        "--timeout",
        type=float,
        default=DEFAULT_TIMEOUT_SECONDS,
        help=f"Finite per-command timeout in seconds in (0, {MAX_TIMEOUT_SECONDS}] (default: {DEFAULT_TIMEOUT_SECONDS}).",
    )
    parser.add_argument(
        "--compact",
        action="store_true",
        help="Emit compact single-line JSON.",
    )
    args = parser.parse_args(argv)
    try:
        args.timeout = validate_timeout(args.timeout)
    except ValueError as exc:
        parser.error(str(exc))
    return args


def main(argv: Sequence[str] | None = None) -> int:
    args = _parse_args(argv)
    report = run_probe(timeout_seconds=args.timeout)
    if args.compact:
        json.dump(report, sys.stdout, ensure_ascii=False, separators=(",", ":"))
    else:
        json.dump(report, sys.stdout, ensure_ascii=False, indent=2)
    sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
