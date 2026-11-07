#!/usr/bin/env python3
"""Check source-commit toolchain declarations before allocating a scan fleet.

This is an admission check, not a claim that a repository builds. Exit codes:
0 declarations within the measured frontier, 2 input error,
3 source fetch/read failure, 4 unsupported or unresolved requirements.
Network mode resolves HEAD once and reads only declaration blobs at that SHA.
The resulting resolved_pins must also be used by the launcher, to avoid a
check/clone race when an upstream HEAD moves during fleet bootstrap.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import hashlib
import json
import math
import os
import re
import runpy
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
import tomllib
from collections import Counter
from contextlib import contextmanager
from http.client import HTTPException, HTTPSConnection
from pathlib import Path, PurePosixPath
from urllib.parse import quote, urlparse

ROOT = Path(__file__).resolve().parents[2]
SUPPORT_PATH = ROOT / "metricguard/data/toolchain_support.json"
SKIP_PARTS = {"node_modules", ".venv", "venv", ".git"}
SHA = re.compile(r"[0-9a-f]{40}\Z")
MAX_FILE_BYTES = 2 * 1024 * 1024
MAX_REPO_BYTES = 32 * 1024 * 1024
MAX_GIT_OUTPUT_BYTES = 32 * 1024 * 1024
MAX_GIT_STDERR_BYTES = 1024 * 1024
TS_COMPILER_PACKAGE = r"(?:typescript|@typescript/typescript\d+)"
TS_COMPILER_ALIAS = rf"npm:{TS_COMPILER_PACKAGE}@"


class InputError(ValueError):
    """Invalid user input or declaration."""


class FetchError(RuntimeError):
    """The requested source commit could not be inspected."""


def check_deadline(deadline: float | None) -> None:
    if deadline is not None and time.monotonic() >= deadline:
        raise FetchError("repository timeout while reading declarations")


def version(value: str) -> tuple[int, int, int]:
    match = re.fullmatch(r"(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?", value.strip())
    if not match:
        raise InputError(f"cannot read a version from {value!r}")
    return tuple(int(part or 0) for part in match.groups())


def requirement_floor(value: str) -> tuple[int, int, int] | None:
    """Validate the entire range before taking its minimum declared floor.

    This is a minimum-requirement check, not a dependency solver. Unsupported
    syntax is unresolved; numbers embedded in arbitrary expressions never
    constitute a requirement. Hyphen ranges use their left endpoint.
    """
    value = value.strip()
    alias = re.fullmatch(TS_COMPILER_ALIAS + r"(.+)", value)
    if alias:
        value = alias[1]
    atom = r"(?:\d+(?:\.(?:\d+|[xX*])){0,2}(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?|[xX*])"
    token = re.compile(rf"(===|==|!=|~=|>=|<=|>|<|=|~|\^)?\s*({atom})")
    floors = []
    for alternative in value.split("||"):
        alternative = alternative.strip()
        hyphen = re.fullmatch(rf"({atom})\s+-\s+({atom})", alternative)
        if hyphen:
            alternative = hyphen[1] + " <=" + hyphen[2]
        candidates = []
        offset = 0
        while offset < len(alternative):
            match = token.match(alternative, offset)
            if not match:
                return None
            op, raw = match[1] or "", match[2]
            if not op.startswith("<") and op != "!=":
                normalized = re.sub(r"[xX*]", "0", raw)
                if raw[0].isdigit():
                    floor = version(normalized)
                    candidates.append((*floor[:2], floor[2] + (op == ">")))
            offset = match.end()
            if offset < len(alternative):
                separator = re.match(r"(?:\s*,\s*|\s+)", alternative[offset:])
                if not separator:
                    return None
                offset += separator.end()
                if offset == len(alternative):
                    return None
        if not candidates:
            return None
        floors.append(max(candidates))
    return min(floors) if floors else None


def strip_comments(source: str) -> str:
    """Remove Gradle/JSON comments while preserving strings and line anchors."""
    tokens = re.compile(r"\"(?:\\.|[^\"\\])*\"|'(?:\\.|[^'\\])*'|//[^\n]*|/\*[\s\S]*?\*/")
    return tokens.sub(lambda m: re.sub(r"[^\n]", " ", m[0]) if m[0].startswith(("//", "/*")) else m[0], source)


def package_requirements(data: dict, source: str) -> list[tuple[str, str, int]]:
    """Compiler dependencies, aliases, and nested package-manager selectors."""
    result = []
    dependency_groups = ("dependencies", "devDependencies", "peerDependencies", "optionalDependencies")
    direct = {}
    for group in dependency_groups:
        values = data.get(group, {})
        if not isinstance(values, dict):
            raise InputError(f"{group} must be an object")
        direct.update(values)

    def visit(values: object, kind: str, selected: bool = False) -> None:
        if not isinstance(values, dict):
            raise InputError(f"{kind} must be an object")
        for key, value in values.items():
            compiler = bool(re.search(rf"(?:^|[/ >]){TS_COMPILER_PACKAGE}(?=$|@)", key))
            compiler = compiler or (selected and key == ".")
            alias = isinstance(value, str) and bool(re.match(TS_COMPILER_ALIAS, value))
            if isinstance(value, dict):
                visit(value, kind + "/" + key, compiler)
            elif compiler or alias:
                raw = str(value)
                numeric = direct.get(raw[1:], raw) if raw.startswith("$") else raw
                pattern = re.escape(json.dumps(key)) + r"\s*:\s*" + re.escape(json.dumps(value))
                match = re.search(pattern, source)
                line = source.count("\n", 0, match.start()) + 1 if match else 1
                result.append((str(numeric), kind + "/" + key, line))

    for group in (*dependency_groups, "resolutions", "overrides"):
        visit(data.get(group, {}), group)
    pnpm = data.get("pnpm", {})
    if not isinstance(pnpm, dict):
        raise InputError("pnpm must be an object")
    visit(pnpm.get("overrides", {}), "pnpm.overrides")
    return result


def loads_jsonc(source: str) -> dict:
    tokens = re.compile(r'"(?:\\.|[^"\\])*"|//[^\n]*|/\*[\s\S]*?\*/')
    cleaned = tokens.sub(lambda m: m[0] if m[0].startswith('"') else re.sub(r"[^\n]", " ", m[0]), source)
    cleaned = re.sub(r'"(?:\\.|[^"\\])*"|,(?=\s*[}\]])', lambda m: " " if m[0] == "," else m[0], cleaned)
    data = json.loads(cleaned)
    if not isinstance(data, dict):
        raise InputError("expected a JSON object")
    return data


def inherited_config(path: str, parent: str) -> str | None:
    if not parent.startswith("."):
        return None
    resolved = os.path.normpath(str(PurePosixPath(path).parent / parent))
    if resolved.startswith("../") or resolved.startswith("/"):
        return None
    return resolved if resolved.endswith(".json") else resolved + ".json"


def config_paths(files: dict[str, str], deadline: float | None = None) -> set[str]:
    """Follow local extends even when a config is named config/base.json."""
    paths = {path for path in files if PurePosixPath(path).name.startswith("tsconfig") and path.endswith(".json")}
    pending = list(paths)
    while pending:
        check_deadline(deadline)
        path = pending.pop()
        try:
            parents = loads_jsonc(files[path]).get("extends", [])
        except (InputError, json.JSONDecodeError):
            # parse_files emits a source-anchored refusal for this same file.
            continue
        for parent in parents if isinstance(parents, list) else [parents]:
            if isinstance(parent, str):
                resolved = inherited_config(path, parent)
                if resolved in files and resolved not in paths:
                    paths.add(resolved)
                    pending.append(resolved)
    return paths


def maven_properties(files: dict[str, str], path: str, seen: frozenset[str] = frozenset(), cache: dict | None = None) -> dict[str, str]:
    if path in seen or path not in files or len(seen) >= 20:
        return {}
    if cache is None:
        cache = {}
    if path in cache:
        return cache[path]
    source = re.sub(r"<!--[\s\S]*?-->", "", files[path])
    values = {}
    parent = re.search(r"<parent\b[^>]*>([\s\S]*?)</parent>", source)
    if parent:
        relative = re.search(r"<relativePath\b[^>]*>([^<]*)</relativePath>", parent[1])
        if relative is not None:
            parent_path = relative[1].strip()
        else:
            parent_path = "" if re.search(r"<relativePath\s*/>", parent[1]) else "../pom.xml"
        if parent_path:
            resolved = os.path.normpath(str(PurePosixPath(path).parent / parent_path))
            if not resolved.endswith(".xml"):
                resolved = str(PurePosixPath(resolved) / "pom.xml")
            values.update(maven_properties(files, resolved, seen | {path}, cache))
    for block in re.finditer(r"<properties\b[^>]*>([\s\S]*?)</properties>", source):
        values.update(re.findall(r"<([\w.]+)>\s*([^<>]+?)\s*</\1>", block[1]))
    cache[path] = values
    return values


def is_declaration(path: str) -> bool:
    parts = PurePosixPath(path).parts
    if any(part in SKIP_PARTS for part in parts[:-1]):
        return False
    name = parts[-1]
    return (
        name in {"go.mod", "go.work", "global.json", "package.json", "pom.xml", "pyproject.toml", "setup.cfg"}
        or (name.startswith("tsconfig") and name.endswith(".json"))
        or name.endswith((".csproj", ".fsproj", ".vbproj", ".props", ".targets", ".gradle", ".gradle.kts"))
    )


def _parse_file(files: dict[str, str], support: dict, only: str, ts_configs: set[str], maven_cache: dict) -> tuple[list[dict], list[dict]]:
    declarations: list[dict] = []
    issues: list[dict] = []

    def add(tool: str, raw: str, path: str, line: int, kind: str, numeric: str | None = None) -> None:
        frontier = support[tool]["max_supported"]
        required = requirement_floor(numeric if numeric is not None else raw)
        limit = version(frontier)
        # SDK/TFM and language syntax frontiers are major/minor, not SDK patches.
        if tool in {"dotnet", "java", "python"} and required is not None:
            required = required[: (2 if tool == "python" else 1)]
            limit = limit[:len(required)]
        state = "unresolved" if required is None else "exceeds" if required > limit else "within"
        row = {"toolchain": tool, "requirement": raw, "kind": kind, "file": path,
               "line": line, "supported": frontier, "status": state}
        declarations.append(row)
        if state != "within":
            issues.append(row)

    for path, source in [(only, files[only])]:
        name = PurePosixPath(path).name
        if name == "pom.xml" or name.endswith((".csproj", ".fsproj", ".vbproj", ".props", ".targets")):
            source = re.sub(r"<!--[\s\S]*?-->", lambda m: re.sub(r"[^\n]", " ", m[0]), source)
        lines = source.splitlines()
        if name in {"go.mod", "go.work"}:
            for index, text in enumerate(lines, 1):
                match = re.match(r"\s*(go|toolchain)\s+(?:go)?([^\s/]+)", text)
                if match and match[2] != "default":
                    add("go", match[2], path, index, match[1])
        elif name == "global.json":
            data = loads_jsonc(source)
            for group in ("sdk", "msbuild-sdks"):
                values = data.get(group, {})
                if not isinstance(values, dict):
                    raise InputError(f"{path}: {group} must be an object")
                if group == "sdk" and "version" in values:
                    raw = str(values["version"])
                    add("dotnet", raw, path, next((i for i, t in enumerate(lines, 1) if '"version"' in t), 1), "sdk")
        elif name.endswith((".csproj", ".fsproj", ".vbproj", ".props", ".targets")):
            for match in re.finditer(r"<TargetFrameworks?\b[^>]*>([^<]+)</TargetFrameworks?>", source):
                for raw in match[1].strip().split(";"):
                    raw = raw.strip()
                    tfm = re.fullmatch(r"net(?:coreapp|standard)?(\d+)(?:\.(\d+))?(?:-[\w.]+)?", raw)
                    # net48/net472 are .NET Framework, not .NET 48/472.
                    if tfm and "." not in raw and len(tfm[1]) > 1:
                        numeric = "4"
                    else:
                        numeric = f"{tfm[1]}.{tfm[2] or 0}" if tfm else raw
                    add("dotnet", raw, path, source.count("\n", 0, match.start()) + 1, "target_framework", numeric)
        elif name == "package.json":
            data = loads_jsonc(source)
            for raw, kind, line in package_requirements(data, source):
                add("typescript", raw, path, line, kind)
        elif path in ts_configs:
            data = loads_jsonc(source)
            options = data.get("compilerOptions", {})
            if not isinstance(options, dict):
                raise InputError(f"{path}: compilerOptions must be an object")
            for key, raw in options.items():
                index = next((i for i, t in enumerate(lines, 1) if f'"{key}"' in t), 1)
                option_support = support["typescript"].get("compiler_options", {})
                known_names = support["typescript"].get("compiler_option_names")
                if known_names is not None and key not in known_names:
                    row = {"toolchain": "typescript", "requirement": f"{key}={raw}", "kind": "unknown_compiler_option",
                           "file": path, "line": index, "supported": support["typescript"]["max_supported"], "status": "unresolved"}
                    declarations.append(row)
                    issues.append(row)
                elif key == "ignoreDeprecations":
                    add("typescript", str(raw), path, index, key)
                elif key in {"target", "lib", "module", "moduleResolution"}:
                    allowed = option_support.get(key)
                    vals = raw if isinstance(raw, list) else [raw]
                    if allowed is not None:
                        for val in vals:
                            if str(val).lower() not in {str(x).lower() for x in allowed}:
                                row = {"toolchain": "typescript", "requirement": str(val), "kind": key,
                                       "file": path, "line": index, "supported": support["typescript"]["max_supported"], "status": "unresolved"}
                                declarations.append(row)
                                issues.append(row)
            # Record inherited options and whether their source was available.
            parents = data.get("extends", [])
            for parent in parents if isinstance(parents, list) else [parents]:
                if not isinstance(parent, str):
                    raise InputError(f"{path}: extends must contain strings")
                resolved = inherited_config(path, parent)
                state = "inherited_local" if resolved in files else "missing_local_config" if parent.startswith(".") else "external_config_uninspected"
                row = {"toolchain": "typescript", "requirement": parent, "kind": "extends",
                       "file": path, "line": next((i for i, t in enumerate(lines, 1) if '"extends"' in t), 1), "status": state}
                declarations.append(row)
                if state != "inherited_local":
                    issues.append(row)
        elif name == "pom.xml":
            properties = maven_properties(files, path, cache=maven_cache)
            matches = [(match, 0) for match in re.finditer(r"<(maven\.compiler\.(?:release|source|target)|java\.version)>\s*([^<>]+?)\s*</\1>", source)]
            for plugin in re.finditer(r"<plugin\b[^>]*>([\s\S]*?)</plugin>", source):
                if re.search(r"<artifactId>\s*maven-compiler-plugin\s*</artifactId>", plugin[1]):
                    matches.extend((match, plugin.start(1)) for match in re.finditer(r"<(release|source|target)>\s*([^<>]+?)\s*</\1>", plugin[1]))
            for match, offset in matches:
                raw = match[2]
                for _ in range(8):
                    expanded = re.sub(r"\$\{([^}]+)\}", lambda m: properties.get(m[1], m[0]), raw)
                    if expanded == raw:
                        break
                    raw = expanded
                if re.fullmatch(r"1\.\d+", raw):
                    raw = raw[2:]
                add("java", raw, path, source.count("\n", 0, offset + match.start()) + 1, match[1])
        elif name.endswith((".gradle", ".gradle.kts")):
            source = strip_comments(source)
            pattern = r"(sourceCompatibility|targetCompatibility|options\.release(?:\.set)?|languageVersion(?:\.set)?|JavaLanguageVersion\.of|jvmToolchain)(?:\s*(?:=|\()\s*|\s+)([^\n;)}]+)"
            for match in re.finditer(pattern, source):
                raw = match[2].strip()
                raw_literal = raw.removeprefix("JavaLanguageVersion.of(").strip()
                literal = re.fullmatch(r"(?:JavaVersion\.VERSION_)?(?:[\"'](\d+(?:[._]\d+)?)[\"']|(\d+(?:[._]\d+)?))", raw_literal)
                numeric = (literal[1] or literal[2]).replace("_", ".") if literal else "unresolved"
                if numeric.startswith("1."):
                    numeric = numeric[2:]
                # An enclosing assignment can contain the toolchain call.
                # The call itself is also recorded at its own source anchor.
                add("java", raw, path, source.count("\n", 0, match.start()) + 1,
                    "java_release" if literal else "java_release_unresolved", numeric)
        elif name == "pyproject.toml":
            data = tomllib.loads(source)
            project = data.get("project", {})
            if not isinstance(project, dict):
                raise InputError("project must be a TOML table")
            if "requires-python" in project:
                raw = project["requires-python"]
                if not isinstance(raw, str):
                    raise InputError("project.requires-python must be a string")
                anchor = re.search(r"(?m)^\s*(?:[\"']requires-python[\"']|requires-python)\s*=", source)
                line = source.count("\n", 0, anchor.start()) + 1 if anchor else 1
                add("python", raw, path, line, "requires-python")
        elif name == "setup.cfg":
            for index, text in enumerate(lines, 1):
                match = re.match(r"\s*python_requires\s*=\s*([^#]+)", text)
                if match:
                    add("python", match[1].strip(), path, index, "python_requires")
    return declarations, issues


def parse_files(files: dict[str, str], support: dict, deadline: float | None = None) -> tuple[list[dict], list[dict]]:
    declarations, issues = [], []
    ts_configs = config_paths(files, deadline)
    maven_cache: dict = {}
    for path in sorted(files):
        check_deadline(deadline)
        try:
            found, refused = _parse_file(files, support, path, ts_configs, maven_cache)
        except (InputError, json.JSONDecodeError, tomllib.TOMLDecodeError) as exc:
            name = PurePosixPath(path).name
            tool = "typescript" if path in ts_configs or name == "package.json" else "python" if name in {"pyproject.toml", "setup.cfg"} else "dotnet"
            row = {"toolchain": tool, "file": path, "line": getattr(exc, "lineno", 1),
                   "kind": "invalid_declaration", "requirement": str(exc),
                   "supported": support[tool]["max_supported"], "status": "unresolved"}
            found, refused = [row], [row]
        declarations.extend(found)
        issues.extend(refused)
    return declarations, issues


def git_object_bytes(directory: Path) -> int:
    total = 0
    for path in (directory / ".git/objects").rglob("*"):
        try:
            total += path.stat().st_size if path.is_file() else 0
        except FileNotFoundError:
            # Fetch may rename a temporary pack between listing and stat.
            continue
    return total


def run_git(args: list[str], cwd: Path, deadline: float, input_bytes: bytes | None = None, *, allow_lazy_fetch: bool = False) -> bytes:
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise FetchError("repository timeout")
    env = dict(os.environ, GIT_TERMINAL_PROMPT="0", GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL="/dev/null",
               GIT_ATTR_NOSYSTEM="1", GIT_LFS_SKIP_SMUDGE="1",
               GIT_NO_LAZY_FETCH="0" if allow_lazy_fetch else "1",
               # Apple Git 2.39 ignores NO_LAZY_FETCH; deny all transports too.
               GIT_ALLOW_PROTOCOL="https" if allow_lazy_fetch else "")
    capability_probe = "ls-remote" in args and allow_lazy_fetch
    if capability_probe:
        env["GIT_TRACE_PACKET"] = "1"
    # Bound each output/pack file in the exec'd Git process, without preexec_fn
    # (this function also runs in threads). The wrapper execs Git immediately.
    wrapper = ("import os,resource,sys; "
               f"resource.setrlimit(resource.RLIMIT_FSIZE, ({MAX_GIT_OUTPUT_BYTES}, {MAX_GIT_OUTPUT_BYTES})); "
               "os.execvp('git', ['git', '-c', 'core.hooksPath=/dev/null', *sys.argv[1:]])")
    with tempfile.TemporaryFile() as stdin, tempfile.TemporaryFile() as stdout, tempfile.TemporaryFile() as stderr:
        stdin.write(input_bytes or b"")
        stdin.seek(0)
        process = subprocess.Popen([sys.executable, "-c", wrapper, *args], cwd=cwd, env=env,
                                   stdin=stdin, stdout=stdout, stderr=stderr, start_new_session=True)
        try:
            while process.poll() is None:
                check_deadline(deadline)
                if os.fstat(stdout.fileno()).st_size > MAX_GIT_OUTPUT_BYTES or os.fstat(stderr.fileno()).st_size > MAX_GIT_STDERR_BYTES:
                    raise FetchError("Git captured output exceeds byte budget")
                # Only our temporary remote clone can receive pack writes.
                if "fetch" in args:
                    if git_object_bytes(cwd) > MAX_REPO_BYTES:
                        raise FetchError("remote Git objects exceed repository byte budget")
                time.sleep(min(0.01, max(0, deadline - time.monotonic())))
            if os.fstat(stdout.fileno()).st_size > MAX_GIT_OUTPUT_BYTES or os.fstat(stderr.fileno()).st_size > MAX_GIT_STDERR_BYTES:
                raise FetchError("Git captured output exceeds byte budget")
            if "fetch" in args and git_object_bytes(cwd) > MAX_REPO_BYTES:
                raise FetchError("remote Git objects exceed repository byte budget")
        except (FetchError, OSError) as refusal:
            if process.poll() is None:
                try:
                    os.killpg(process.pid, signal.SIGKILL)
                except (ProcessLookupError, PermissionError):
                    # The child may finish between poll() and killpg(). Give
                    # that exit only a bounded grace within the repo deadline.
                    try:
                        process.wait(timeout=min(0.1, max(0, deadline - time.monotonic())))
                    except subprocess.TimeoutExpired:
                        still_live = True
                    else:
                        still_live = False
                    if still_live:
                        # Re-raise outside TimeoutExpired's handler so the
                        # original refusal stays the signal error's context.
                        raise
                else:
                    try:
                        process.wait(timeout=min(0.1, max(0, deadline - time.monotonic())))
                    except subprocess.TimeoutExpired:
                        # SIGKILL was sent, but an exit is not yet confirmed.
                        # Preserve the refusal without waiting past its deadline.
                        raise refusal from None
            else:
                process.wait(timeout=0)
            raise
        stdout.seek(0)
        stderr.seek(0)
        output = stdout.read(MAX_GIT_OUTPUT_BYTES + 1)
        error = stderr.read(MAX_GIT_STDERR_BYTES + 1).decode(errors="replace")
    if process.returncode:
        raise FetchError(f"git {args[0]} failed ({process.returncode}): {error[-1500:]}")
    if capability_probe and not re.search(r"fetch=[^\n]*\bfilter\b", error):
        raise FetchError("remote does not advertise the required partial-clone filter; fetch refused")
    if "fetch" in args and "filtering not recognized" in error:
        raise FetchError("remote ignored the required partial-clone filter")
    return output


@contextmanager
def raw_response(path: str, method: str, timeout: float):
    """Fixed HTTPS origin, no redirects, and an absolute request deadline."""
    connection = HTTPSConnection("raw.githubusercontent.com", timeout=timeout)
    active_socket = None

    def expire() -> None:
        if active_socket is not None:
            try:
                active_socket.shutdown(socket.SHUT_RDWR)
            except OSError:
                # Already closed: connection.close is still safe and prevents
                # further reads. The caller retains its typed timeout refusal.
                connection.close()
        connection.close()

    timer = threading.Timer(timeout, expire)
    timer.daemon = True
    timer.start()
    try:
        connection.request(method, path, headers={"Accept-Encoding": "identity"})
        active_socket = connection.sock
        response = connection.getresponse()
        if response.status != 200:
            raise FetchError(f"remote declaration HTTP status {response.status}")
        yield response
    finally:
        timer.cancel()
        connection.close()


def read_remote_blob(repo: Path, commit: str, path: str, oid: str, deadline: float, limit: int) -> bytes:
    """Read at most limit+1 bytes over HTTPS, bound to the tree's Git blob id.

    Git cannot report a missing promisor blob's size without fetching it. Use
    the provider's commit-addressed raw endpoint instead; never enable Git
    lazy fetching for a size query. Other providers fail closed until a bounded
    transport is supplied. HEAD rejects announced oversize bodies before GET;
    streaming still enforces the cap if length is absent or dishonest.
    """
    origin = run_git(["config", "--get", "remote.origin.url"], repo, deadline).decode().strip()
    parsed = urlparse(origin)
    if parsed.scheme != "https" or parsed.hostname != "github.com":
        raise FetchError("bounded remote blob transport unavailable for this provider")
    repo_path = parsed.path.strip("/").removesuffix(".git")
    raw_path = f"/{repo_path}/{commit}/{quote(path, safe='/')}"
    try:
        for method in ("HEAD", "GET"):
            check_deadline(deadline)
            with raw_response(raw_path, method, max(0.001, deadline - time.monotonic())) as response:
                length = response.headers.get("Content-Length")
                if length is not None and (not length.isdigit() or int(length) > limit):
                    raise FetchError(f"declaration exceeds {limit} bytes: {path}")
                if method == "HEAD":
                    continue
                body = bytearray()
                while len(body) <= limit:
                    check_deadline(deadline)
                    block = response.read(min(65536, limit + 1 - len(body)))
                    if not block:
                        break
                    body.extend(block)
                if len(body) > limit:
                    raise FetchError(f"declaration exceeds {limit} bytes: {path}")
                if length is not None and len(body) != int(length):
                    raise FetchError(f"truncated declaration body: {path}")
    except (OSError, HTTPException) as exc:
        raise FetchError(f"bounded declaration read failed: {path}: {exc}") from exc
    check_deadline(deadline)
    payload = bytes(body)
    digest = hashlib.sha1(b"blob " + str(len(payload)).encode() + b"\0" + payload, usedforsecurity=False).hexdigest()
    if digest != oid:
        raise FetchError(f"declaration blob identity mismatch: {path}")
    return payload


def admit_missing_blobs(repo: Path, commit: str, members: list[tuple[str, str]], deadline: float,
                        remote: bool, limit: int, budget: dict) -> None:
    requests = "".join(oid + "\n" for _, oid in members).encode()
    metadata = run_git(["cat-file", "--batch-check"], repo, deadline, requests).splitlines()
    if len(metadata) != len(members):
        raise FetchError("incomplete declaration blob size inventory")
    missing = []
    for (path, oid), row in zip(members, metadata, strict=True):
        fields = row.decode().split()
        if fields == [oid, "missing"] and remote:
            missing.append((path, oid))
        elif len(fields) != 3 or fields[:2] != [oid, "blob"]:
            raise FetchError(f"missing declaration blob: {path}")
        elif int(fields[2]) > limit:
            raise FetchError(f"declaration exceeds {limit} bytes: {path}")
        elif oid not in budget["seen"]:
            budget["bytes"] += int(fields[2])
            budget["seen"].add(oid)
    if budget["bytes"] > MAX_REPO_BYTES:
        raise FetchError("declarations exceed repository byte budget")
    for path, oid in missing:
        if oid in budget["seen"]:
            continue
        remaining = min(limit, MAX_REPO_BYTES - budget["bytes"])
        payload = read_remote_blob(repo, commit, path, oid, deadline, remaining)
        if len(payload) > remaining:
            raise FetchError(f"declaration exceeds {remaining} bytes: {path}")
        stored = run_git(["hash-object", "-w", "--stdin"], repo, deadline, payload).decode().strip()
        if stored != oid:
            raise FetchError(f"declaration blob identity mismatch: {path}")
        budget["bytes"] += len(payload)
        budget["seen"].add(oid)
    # Recheck admitted bytes in Git, with transports still disabled.
    if missing:
        admit_missing_blobs(repo, commit, members, deadline, False, limit, budget)


def resolve_declaration_link(repo: Path, path: str, catalog: dict, deadline: float, remote: bool, commit: str, budget: dict) -> tuple[str, str, list[str]]:
    """Resolve links within the immutable Git tree, never in the working tree."""
    current, chain = path, []
    while current not in chain and len(chain) < 32:
        check_deadline(deadline)
        chain.append(current)
        entry = catalog.get(current)
        if entry is None:
            raise FetchError(f"declaration symlink target absent in commit: {path} -> {current}")
        mode, kind, oid = entry
        if kind == "blob" and mode in {"100644", "100755"}:
            return current, oid, chain
        if kind != "blob" or mode != "120000":
            raise FetchError(f"declaration is not a regular Git blob (mode {mode}): {current}")
        admit_missing_blobs(repo, commit, [(current, oid)], deadline, remote, min(4096, MAX_FILE_BYTES), budget)
        target = run_git(["cat-file", "blob", oid], repo, deadline).decode()
        if not target or target.startswith("/") or any(char in target for char in "\0\r\n"):
            raise FetchError(f"external or invalid declaration symlink: {path}")
        current = os.path.normpath(str(PurePosixPath(current).parent / target))
        if current == ".." or current.startswith("../"):
            raise FetchError(f"external declaration symlink: {path}")
    raise FetchError(f"declaration symlink cycle or depth limit: {path}")


def read_blobs(repo: Path, commit: str, deadline: float, remote: bool = False,
               extra_paths: frozenset[str] = frozenset(), links: dict | None = None, budget: dict | None = None) -> dict[str, str]:
    if budget is None:
        budget = {"bytes": 0, "seen": set()}
    # Do not use ls-tree -l: computing missing blob sizes can itself fetch them.
    listing = run_git(["ls-tree", "-r", "-z", commit], repo, deadline)
    members = []
    catalog = {}
    if links is None:
        links = {}
    for entry in listing.split(b"\0"):
        check_deadline(deadline)
        if not entry:
            continue
        meta, raw_path = entry.split(b"\t", 1)
        mode, kind, oid = meta.decode().split()
        path = raw_path.decode("utf-8")
        catalog[path] = (mode, kind, oid)
    for path in catalog:
        if is_declaration(path) or path in extra_paths:
            if "\n" in path or "\r" in path:
                raise FetchError("declaration path contains a line separator")
            target, oid, chain = resolve_declaration_link(repo, path, catalog, deadline, remote, commit, budget)
            if target != path:
                links[path] = {"target": target, "blob": oid, "chain": chain}
            members.append((path, oid))
    if not members:
        return {}
    admitted_members = [(links.get(path, {}).get("target", path), oid) for path, oid in members]
    admit_missing_blobs(repo, commit, admitted_members, deadline, remote, MAX_FILE_BYTES, budget)
    requests = "".join(oid + "\n" for _, oid in members).encode()
    raw = run_git(["cat-file", "--batch"], repo, deadline, requests)
    offset = 0
    files = {}
    for path, oid in members:
        check_deadline(deadline)
        end = raw.find(b"\n", offset)
        header = raw[offset:end].decode().split()
        if len(header) != 3 or header[:2] != [oid, "blob"]:
            raise FetchError(f"missing declaration blob: {path}")
        size = int(header[2])
        if size > MAX_FILE_BYTES:
            raise FetchError(f"declaration exceeds {MAX_FILE_BYTES} bytes: {path}")
        offset = end + 1
        if len(raw[offset:offset + size]) != size:
            raise FetchError(f"truncated declaration blob: {path}")
        files[path] = raw[offset:offset + size].decode("utf-8-sig")
        offset += size + 1
    wanted = set(extra_paths)
    for path in config_paths(files, deadline):
        try:
            parents = loads_jsonc(files[path]).get("extends", [])
        except (InputError, json.JSONDecodeError):
            continue  # A typed unresolved declaration is emitted by parse_files.
        for parent in parents if isinstance(parents, list) else [parents]:
            if isinstance(parent, str):
                resolved = inherited_config(path, parent)
                if resolved in catalog and resolved not in files:
                    wanted.add(resolved)
    if wanted != set(extra_paths):
        return read_blobs(repo, commit, deadline, remote, frozenset(wanted), links, budget)
    return files


def repo_url(value: str) -> str:
    parsed = urlparse(value)
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment:
        raise InputError(f"expected an HTTPS repository URL: {value!r}")
    if not re.fullmatch(r"/[\w.-]+/[\w.-]+(?:\.git)?/?", parsed.path):
        raise InputError(f"expected an owner/repository URL: {value!r}")
    if any(part.removesuffix(".git") in {".", "..", ""} for part in parsed.path.strip("/").split("/")):
        raise InputError(f"unsafe owner/repository URL: {value!r}")
    return value.rstrip("/")


def repositories(source: str) -> list[dict]:
    if source == "corpus":
        launcher = (ROOT / "scripts/ec2/open_ec2_active_findings_scan.sh").read_text()
        block = re.search(r"^REPOS=\(\n([\s\S]*?)^\)", launcher, re.M)
        if not block:
            raise InputError("cannot locate launcher REPOS array")
        urls = re.findall(r'^\s*"(https://[^\"]+)"', block[1], re.M)
    else:
        urls = [line.strip() for line in Path(source).read_text().splitlines() if line.strip() and not line.lstrip().startswith("#")]
    if not urls or len(set(urls)) != len(urls):
        raise InputError("repository list must be nonempty and contain no duplicates")
    urls = [repo_url(url) for url in urls]
    basenames = [url.rsplit("/", 1)[-1].removesuffix(".git") for url in urls]
    launcher = (ROOT / "scripts/ec2/open_ec2_active_findings_scan.sh").read_text()
    match = re.search(r'^PINNED_COLLISION_NAMES="([^"]*)"', launcher, re.M)
    collisions = set(match[1].split()) if match else set()
    collisions.update(name for name, count in Counter(basenames).items() if count > 1)
    result = []
    for url, name in zip(urls, basenames, strict=True):
        owner = urlparse(url).path.strip("/").split("/")[0]
        result.append({"url": url, "name": f"{owner}-{name}" if name in collisions else name, "basename": name, "owner": owner})
    return result


def local_clone(root: Path, repo: dict, deadline: float) -> Path:
    mismatches = []
    for name in dict.fromkeys([repo["name"], repo["basename"], f'{repo["owner"]}-{repo["basename"]}']):
        for path in (root / name, root / name[0].upper() / name):
            if (path / ".git").exists():
                config = run_git(["config", "--local", "--null", "--list"], path, deadline).decode()
                origins = [item.split("\n", 1)[1] for item in config.split("\0") if item.startswith("remote.origin.url\n")]
                if origins:
                    origin = re.sub(r"^git@([^:]+):", r"https://\1/", origins[-1])
                    parsed = urlparse(origin)
                    wanted = urlparse(repo["url"])
                    if (parsed.hostname, parsed.path.rstrip("/").removesuffix(".git").lower()) != (wanted.hostname, wanted.path.removesuffix(".git").lower()):
                        mismatches.append(str(path))
                        continue
                return path
    raise FetchError(f"local clone absent or origin mismatch: {repo['name']} ({', '.join(mismatches)})")


def inspect_repository(repo: dict, pins: dict, local: Path | None, timeout: float, support: dict) -> dict:
    deadline = time.monotonic() + timeout
    result = {"repository": repo["name"], "url": repo["url"], "commit": None, "declarations": [], "issues": []}
    pin = pins.get(repo["name"])
    links: dict = {}
    try:
        if local is not None:
            directory = local_clone(local, repo, deadline)
            commit = run_git(["rev-parse", "--verify", f"{pin or 'HEAD'}^{{commit}}"], directory, deadline).decode().strip()
            files = read_blobs(directory, commit, deadline, links=links)
            result["source"] = str(directory)
        else:
            with tempfile.TemporaryDirectory(prefix="mg-frontier-") as scratch:
                directory = Path(scratch)
                commit = pin
                # Capability negotiation is mandatory even with an input pin.
                # ls-remote records HEAD once; a pin is never replaced by it.
                remote_head = run_git(["-c", "protocol.version=2", "ls-remote", "--exit-code", repo["url"], "HEAD"], directory, deadline, allow_lazy_fetch=True).decode().split()
                if not remote_head or not SHA.fullmatch(remote_head[0]):
                    raise FetchError("remote HEAD is not a full commit SHA")
                if commit is None:
                    commit = remote_head[0]
                run_git(["init", "--quiet"], directory, deadline)
                run_git(["remote", "add", "origin", repo["url"]], directory, deadline)
                run_git(["config", "remote.origin.promisor", "true"], directory, deadline)
                run_git(["config", "remote.origin.partialclonefilter", "blob:none"], directory, deadline)
                run_git(["-c", "protocol.version=2", "fetch", "--quiet", "--filter=blob:none", "--depth=1", "--no-tags", "origin", commit], directory, deadline, allow_lazy_fetch=True)
                objects = run_git(["cat-file", "--batch-all-objects", "--batch-check"], directory, deadline)
                if any(row.split()[1:2] == [b"blob"] for row in objects.splitlines()):
                    raise FetchError("remote ignored blob:none filter; unexpected blob bodies received")
                # This temporary store will never ask Git to retrieve blobs.
                # Apple Git otherwise aborts --batch-check on a missing promisor
                # object even when both lazy fetching and transports are denied.
                for marker in (directory / ".git/objects/pack").glob("*.promisor"):
                    marker.rename(marker.with_suffix(".offline-trees"))
                run_git(["config", "remote.origin.promisor", "false"], directory, deadline)
                files = read_blobs(directory, commit, deadline, remote=True, links=links)
                result["source"] = "remote_declaration_blobs"
        result["commit"] = commit
        result["files_read"] = len(files)
        result["declaration_links"] = links
        result["declarations"], result["issues"] = parse_files(files, support, deadline)
        result["status"] = (
            "frontier_exceeded" if any(issue["status"] == "exceeds" for issue in result["issues"])
            else "frontier_unresolved" if result["issues"] else "within_declared_frontier"
        )
    except (InputError, json.JSONDecodeError, tomllib.TOMLDecodeError) as exc:
        result.update(status="bad_declaration", error=str(exc))
    except (FetchError, OSError, UnicodeError) as exc:
        result.update(status="cannot_evaluate", error=str(exc))
    result["elapsed_seconds"] = round(time.monotonic() - (deadline - timeout), 3)
    return result


def render_table(report: dict) -> str:
    lines = [f"Toolchain frontier: {report['repository_count']} repositories; exit {report['exit_code']}",
             "Checks declared minimum requirements at recorded commits; build/syntax compatibility is not guaranteed."]
    for tool in report["support"]:
        rows = [(r["repository"], issue) for r in report["repositories"] for issue in r["issues"] if issue["toolchain"] == tool]
        lines.append(f"\n{tool} (supported {report['support'][tool]['max_supported']}): {len(rows)} issue(s)")
        for name, row in rows:
            lines.append(f"  {name}\t{row['requirement']}\t{row['file']}:{row['line']}\t{row['status']} ({row['kind']})")
    for repo in report["repositories"]:
        if "error" in repo:
            lines.append(f"  {repo['status']}\t{repo['repository']}\t{repo['error']}")
    lines.append(f"\nUninspected inherited TS configs: {report['external_tsconfigs']} (unresolved requirements refuse admission)")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("repos", help="newline HTTPS URL list, or 'corpus' for the launcher's REPOS")
    parser.add_argument("--pins", type=Path, help="launcher-compatible {repository_name: full_commit_sha}")
    parser.add_argument("--local", type=Path, help="read immutable commits in existing corpus clones, without fetching")
    parser.add_argument("--json", type=Path, dest="output")
    parser.add_argument("--support", type=Path, default=SUPPORT_PATH)
    parser.add_argument("--workers", type=int, default=16)
    parser.add_argument("--timeout", type=float, default=60, help="whole-repository timeout in seconds")
    args = parser.parse_args(argv)
    try:
        if not 1 <= args.workers <= 32 or not math.isfinite(args.timeout) or args.timeout <= 0:
            raise InputError("workers must be 1..32 and timeout positive and finite")
        repos = repositories(args.repos)
        pins = json.loads(args.pins.read_text()) if args.pins else {}
        if not isinstance(pins, dict) or (args.pins and not pins):
            raise InputError("pins must be a nonempty JSON object")
        names = {r["name"] for r in repos}
        for key, value in pins.items():
            if key not in names or not isinstance(value, str) or not SHA.fullmatch(value):
                raise InputError(f"unknown repository name or invalid full SHA in pins: {key!r}")
        if args.pins and names != set(pins):
            raise InputError("pins must cover every repository being checked")
        data = json.loads(args.support.read_text())
        if args.support.resolve() == SUPPORT_PATH.resolve():
            validator = runpy.run_path(str(ROOT / "scripts/ec2/generate_toolchain_support.py"))["validate_declaration"]
            drift = validator(data, ROOT)
            if drift:
                raise InputError("; ".join(drift))
        support = data["toolchains"]
        for tool in ("go", "dotnet", "typescript", "java", "python", "semgrep"):
            version(support[tool]["max_supported"])
        if args.local and not args.local.is_dir():
            raise InputError(f"local corpus directory absent: {args.local}")
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as exc:
        print(f"Bad input: {exc}", file=sys.stderr)
        return 2
    started = time.monotonic()
    with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as pool:
        results = list(pool.map(lambda repo: inspect_repository(repo, pins, args.local, args.timeout, support), repos))
    states = {r["status"] for r in results}
    code = 3 if "cannot_evaluate" in states else 2 if "bad_declaration" in states else 4 if states & {"frontier_exceeded", "frontier_unresolved"} else 0
    report = {"schema_version": 1, "mode": "local_commit" if args.local else "remote_commit",
              "repository_count": len(results), "exit_code": code, "support": support,
              "scope": "Minimum declarations in regular Git blobs; ignored dependency/cache directories: " + ", ".join(sorted(SKIP_PARTS)),
              "repositories": results, "elapsed_seconds": round(time.monotonic() - started, 3),
              "resolved_pins": {r["repository"]: r["commit"] for r in results if r["commit"]},
              "external_tsconfigs": sum(d["status"] == "external_config_uninspected" for r in results for d in r["declarations"])}
    try:
        if args.output:
            args.output.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n")
    except OSError as exc:
        print(f"Cannot write report: {exc}", file=sys.stderr)
        return 2
    print(render_table(report))
    return code


if __name__ == "__main__":
    raise SystemExit(main())
