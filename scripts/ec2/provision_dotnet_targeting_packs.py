#!/usr/bin/env python3
"""Provision the .NET targeting packs that the installed SDKs request for the corpus.

The C# SSA helper loads directory units through a design-time MSBuild build
without a project restore (``cs_scanner._restore_cs_dependencies_once`` skips
directories).  For such a build the SDK resolves each framework reference only
from ``$(NetCoreTargetingPackRoot)`` (``<dotnet root>/packs``); a target
framework whose pack is absent binds zero framework references, which the
helper now reports as ``build_failed`` / ``missing_targeting_pack``.

This script makes those analyses complete instead of exempting them:

1. Inventory the target frameworks and framework-reference families the shard's
   C# sources declare (``*.csproj``/``*.props``/``*.targets``; XML comments are
   ignored; platform suffixes such as ``-windows`` are reduced to the base
   framework).
2. For every installed SDK (``<root>/sdk/*``) read the exact
   ``KnownFrameworkReference`` items from that SDK's
   ``Microsoft.NETCoreSdk.BundledVersions.props``.  The pack name and version are
   taken verbatim from those items: no version is guessed, rolled or
   substituted.
3. Install each requested pack that is not already present into
   ``<root>/packs/<PackName>/<version>``, the SDK's default
   ``NetCoreTargetingPackRoot`` (the same layout ``dotnet-install.sh`` uses), so
   every SDK under the root resolves it with no engine change.
4. Every download is verified against nuget.org's published catalog hash
   (SHA-512 and size) before anything is extracted, and installed atomically.

A pack that cannot be provisioned is recorded and logged; its units remain
honestly degraded (the helper's ``GenerateErrorForMissingTargetingPacks`` and
binding guard report them), never silently healthy.  Re-running is idempotent:
present packs are left untouched.

netstandard2.0 has no targeting pack: its framework references come from the
``NETStandard.Library`` *package* that a restore would download.  When the
corpus declares netstandard2.0, the package version each installed SDK makes
implicit (``NETStandardImplicitPackageVersion`` in that SDK's
``Microsoft.NET.Sdk.DefaultItems.targets``, read verbatim) is provisioned the
same way, verified against the same catalog hash, into
``<root>/packs/NETStandard.Library/<version>``.  The SDK never reads that
directory (netstandard2.0 has no ``KnownFrameworkReference``); only the C# SSA
helper's reference fallback does, and it pins the exact 2.0.3 reference set.

An unreachable nuget.org never stalls the caller.  Every connect (including the
TLS handshake) and every socket read waits at most ``FETCH_TIMEOUT_SECONDS``
(``MG_CS_PACKS_FETCH_TIMEOUT_S`` overrides it), one line is printed before each
pack is fetched, and after the first transport failure (timeout, connection,
DNS or TLS error, HTTP 5xx) no further pack is fetched in that run: the rest
are recorded ``skipped`` with ``skip_reason`` ``nuget_unreachable`` and named in
one WARN line.  A refused package (hash, identity, layout, HTTP 4xx) stays a
per-pack failure.  SIGINT or SIGTERM (the bootstrap's time bound) stops the run
the same way (``interrupted``), removes the staging directory and still writes
the record.
"""

from __future__ import annotations

import argparse
import base64
import gzip
import hashlib
import json
import math
import os
import re
import shutil
import signal
import sys
import tempfile
import zipfile
import zlib
from collections.abc import Callable, Iterable, Mapping
from http.client import HTTPException, HTTPSConnection
from pathlib import Path, PurePosixPath
from types import FrameType
from typing import Any
from urllib.parse import urlsplit

SCHEMA = "metricguard-dotnet-targeting-packs-v1"
NUGET_REGISTRATION = "https://api.nuget.org/v3/registration5-gz-semver2"
BUNDLED_VERSIONS = "Microsoft.NETCoreSdk.BundledVersions.props"
FRAMEWORK_LIST = PurePosixPath("data/FrameworkList.xml")
# netstandard2.0's framework references live in this package, not in a pack.
REFERENCE_PACKAGE = "NETStandard.Library"
REFERENCE_PACKAGE_MARKERS = (
    PurePosixPath("build/netstandard2.0/ref/netstandard.dll"),
    PurePosixPath("build/netstandard2.0/NETStandard.Library.targets"),
)
SDK_DEFAULT_ITEMS = PurePosixPath("Sdks/Microsoft.NET.Sdk/targets/Microsoft.NET.Sdk.DefaultItems.targets")
NETSTANDARD20 = (".NETStandard", "2.0")
PROJECT_SUFFIXES = (".csproj", ".props", ".targets")
SKIP_DIRS = {".git", "node_modules", "bin", "obj", "vendor", "packages", "artifacts"}
# NuGet package metadata that dotnet-install does not lay down in packs/.
NUPKG_METADATA = ("_rels/", "package/", "[Content_Types].xml", ".signature.p7s")
MAX_PACK_BYTES = 512 * 1024 * 1024
# nuget.org serves registration, catalog and package content from this origin.
NUGET_HOSTS = frozenset({"api.nuget.org"})
# Connect (TLS handshake included) and every socket read wait at most this long.
# The EC2 stall guard stops a bootstrap that prints nothing for 600 s.
FETCH_TIMEOUT_SECONDS = 30.0
FETCH_TIMEOUT_ENV = "MG_CS_PACKS_FETCH_TIMEOUT_S"
# Typed reasons on a pack that was not provisioned (``failure_kind`` on a failed
# pack, ``skip_reason`` on a pack that was not fetched after the run stopped).
NUGET_UNREACHABLE = "nuget_unreachable"
INTERRUPTED = "interrupted"
PACK_ERROR = "pack_error"
_KFR_RE = re.compile(r"<KnownFrameworkReference\b([^>]*?)/?>", re.S)
_ATTR_RE = re.compile(r"([A-Za-z_][\w.]*)\s*=\s*\"([^\"]*)\"")

_COMMENT_RE = re.compile(r"<!--.*?-->", re.S)
_ELEMENT_TEXT_RE = re.compile(r"<([A-Za-z_][\w.]*)(?:\s[^>]*)?(?<!/)>([^<]*)</\1\s*>")
_TFM_ELEMENTS = {"targetframework", "targetframeworks"}
_SDK_ATTR_RE = re.compile(
    r"<(?:Project|Import|Sdk)\b[^>]*\b(?:Sdk|Name)\s*=\s*\"([^\"]+)\"", re.I
)
_FRAMEWORK_REFERENCE_RE = re.compile(
    r"<FrameworkReference\b[^>]*\bInclude\s*=\s*\"([^\"]+)\"", re.I
)
_DESKTOP_RE = re.compile(r"<(UseWPF|UseWindowsForms)>\s*true\s*</\1\s*>", re.I)
_IMPLICIT_NETSTANDARD_RE = re.compile(
    r"<NETStandardImplicitPackageVersion\b([^>]*)>([^<]*)</NETStandardImplicitPackageVersion\s*>", re.S
)
_CONDITION_RE = re.compile(r"\bCondition\s*=\s*\"([^\"]*)\"")

NETCORE = "Microsoft.NETCore.App"
NETSTANDARD = "NETStandard.Library"
ASPNETCORE = "Microsoft.AspNetCore.App"
WINDOWSDESKTOP = "Microsoft.WindowsDesktop.App"

Fetch = Callable[[str], bytes]


class NuGetUnreachableError(Exception):
    """nuget.org did not answer: a timeout, connection, DNS or TLS failure, or HTTP 5xx.

    It says nothing about one package, so it stops the run's fetching instead of
    failing only the current pack: every later fetch would wait on the same
    endpoint.
    """


class ProvisionInterrupted(BaseException):
    """SIGINT or SIGTERM arrived (the bootstrap's time bound): stop and record."""


def framework_identity(token: str) -> tuple[str, str] | None:
    """Parse one target-framework token into (identifier, major.minor).

    Only the families that can carry SDK targeting packs are returned;
    .NET Framework, portable and unknown tokens return ``None``.  Platform
    suffixes (``net8.0-windows10.0.19041.0``) reduce to the base framework,
    exactly as the SDK keys ``KnownFrameworkReference.TargetFramework``.
    """
    value = token.strip().lower()
    if not value or "$(" in value:
        return None
    value = value.split("-", 1)[0]
    match = re.fullmatch(r"netcoreapp(\d+)\.(\d+)", value)
    if match:
        return ".NETCoreApp", f"{int(match[1])}.{int(match[2])}"
    match = re.fullmatch(r"netstandard(\d+)\.(\d+)", value)
    if match:
        return ".NETStandard", f"{int(match[1])}.{int(match[2])}"
    match = re.fullmatch(r"net(\d+)\.(\d+)", value)
    if match and int(match[1]) >= 5:
        return ".NETCoreApp", f"{int(match[1])}.{int(match[2])}"
    # NuGet's compact form (net50, net60) for .NET 5+; net4x stays .NETFramework.
    match = re.fullmatch(r"net([5-9])(\d)", value)
    if match:
        return ".NETCoreApp", f"{int(match[1])}.{int(match[2])}"
    return None


def _tfm_tokens(element: str, value: str) -> list[str]:
    """TFM tokens declared by one element's literal text.

    ``TargetFramework(s)`` elements contribute every literal list item.  Any
    other element contributes only when its whole value is a list of TFM
    tokens (for example ``<DefaultTargetFramework>net8.0</...>``), which is how
    shared props declare the frameworks their projects later select.
    """
    items = [item.strip() for item in value.split(";") if item.strip()]
    if element.lower() in _TFM_ELEMENTS:
        return [item for item in items if "$(" not in item]
    if items and all(framework_identity(item) is not None for item in items):
        return items
    return []


def scan_corpus(repos_dir: Path) -> dict[str, Any]:
    """Inventory the frameworks each framework-reference family needs under ``repos_dir``.

    ``Microsoft.NETCore.App`` covers every declared .NETCoreApp framework and
    ``NETStandard.Library`` every .NETStandard one.  ASP.NET Core (Web/Razor
    SDK or an explicit FrameworkReference) and Windows Desktop (UseWPF,
    UseWindowsForms, the WindowsDesktop SDK or FrameworkReference) are bound to
    the literal frameworks of the file that uses them; a file that inherits its
    framework from shared props binds the family to every declared framework.
    """
    frameworks: dict[tuple[str, str], int] = {}
    usage: dict[str, list[set[tuple[str, str]] | None]] = {ASPNETCORE: [], WINDOWSDESKTOP: []}
    files = 0
    for dirpath, dirnames, filenames in os.walk(repos_dir, followlinks=False):
        dirnames[:] = sorted(
            name for name in dirnames if name not in SKIP_DIRS and not name.startswith(".")
        )
        for filename in sorted(filenames):
            if not filename.lower().endswith(PROJECT_SUFFIXES):
                continue
            path = Path(dirpath) / filename
            try:
                text = _COMMENT_RE.sub("", path.read_text(encoding="utf-8", errors="replace"))
            except OSError:
                continue
            files += 1
            file_frameworks: set[tuple[str, str]] = set()
            for element, value in _ELEMENT_TEXT_RE.findall(text):
                for token in _tfm_tokens(element, value):
                    identity = framework_identity(token)
                    if identity is not None:
                        frameworks[identity] = frameworks.get(identity, 0) + 1
                        file_frameworks.add(identity)
            sdks = [sdk.split("/", 1)[0].lower() for sdk in _SDK_ATTR_RE.findall(text)]
            references = {ref.lower() for ref in _FRAMEWORK_REFERENCE_RE.findall(text)}
            if any(
                sdk in {"microsoft.net.sdk.web", "microsoft.net.sdk.razor"} for sdk in sdks
            ) or ASPNETCORE.lower() in references:
                usage[ASPNETCORE].append(file_frameworks or None)
            if (
                _DESKTOP_RE.search(text)
                or "microsoft.net.sdk.windowsdesktop" in sdks
                or any(ref.startswith(WINDOWSDESKTOP.lower()) for ref in references)
            ):
                usage[WINDOWSDESKTOP].append(file_frameworks or None)
    declared = set(frameworks)
    by_family: dict[str, set[tuple[str, str]]] = {
        NETCORE: {f for f in declared if f[0] == ".NETCoreApp"},
        NETSTANDARD: {f for f in declared if f[0] == ".NETStandard"},
    }
    for family, uses in usage.items():
        bound: set[tuple[str, str]] = set()
        for used_with in uses:
            bound |= declared if used_with is None else used_with
        by_family[family] = bound
    return {
        "files_scanned": files,
        "frameworks": {f"{ident},{version}": count for (ident, version), count in sorted(frameworks.items())},
        "framework_families": {
            family: sorted(f"{ident},{version}" for ident, version in bound)
            for family, bound in sorted(by_family.items())
            if bound
        },
    }


def _family(framework_include: str) -> str:
    return WINDOWSDESKTOP if framework_include.startswith(WINDOWSDESKTOP) else framework_include


def known_framework_references(props_path: Path) -> list[dict[str, str]]:
    """Exact ``KnownFrameworkReference`` targeting-pack requests of one SDK."""
    text = _COMMENT_RE.sub("", props_path.read_text(encoding="utf-8"))
    rows: list[dict[str, str]] = []
    seen: set[tuple[str, str, str, str]] = set()
    for match in _KFR_RE.finditer(text):
        attributes = dict(_ATTR_RE.findall(match[1]))
        include = attributes.get("Include", "")
        tfm = attributes.get("TargetFramework", "")
        pack = attributes.get("TargetingPackName", "")
        version = attributes.get("TargetingPackVersion", "")
        if not (include and tfm and pack and version) or "$(" in pack + version:
            continue
        key = (tfm, _family(include), pack, version)
        if key in seen:
            continue
        seen.add(key)
        rows.append(
            {"target_framework": tfm, "framework": _family(include), "pack": pack, "version": version}
        )
    return rows


def netstandard_implicit_package_version(sdk_dir: Path) -> str | None:
    """The NETStandard.Library version one SDK makes implicit for netstandard2.0.

    Read verbatim from that SDK's ``Microsoft.NET.Sdk.DefaultItems.targets``:
    the default whose only condition is "not already set" (the other default is
    the 1.6.1 graph for netstandard1.x).  ``None`` when the SDK carries no such
    default; nothing is guessed.
    """
    path = sdk_dir.joinpath(*SDK_DEFAULT_ITEMS.parts)
    try:
        text = _COMMENT_RE.sub("", path.read_text(encoding="utf-8"))
    except OSError:
        return None
    versions = set()
    for attributes, value in _IMPLICIT_NETSTANDARD_RE.findall(text):
        condition = _CONDITION_RE.search(attributes)
        if condition is None or "_TargetFrameworkVersionWithoutV" in condition[1]:
            continue
        version = value.strip()
        if re.fullmatch(r"\d+\.\d+\.\d+", version):
            versions.add(version)
    return versions.pop() if len(versions) == 1 else None


def required_reference_packages(
    sdks: Iterable[tuple[str, Path]],
    family_frameworks: dict[str, set[tuple[str, str]]],
) -> list[dict[str, Any]]:
    """NETStandard.Library versions the installed SDKs make implicit for netstandard2.0.

    Required only when the corpus declares netstandard2.0.  Each SDK's version
    is taken verbatim; an SDK without a readable default requests nothing.
    """
    if NETSTANDARD20 not in family_frameworks.get(NETSTANDARD, set()):
        return []
    union: dict[str, dict[str, Any]] = {}
    for sdk_version, props_path in sdks:
        version = netstandard_implicit_package_version(props_path.parent)
        if version is None:
            continue
        entry = union.setdefault(
            version, {"pack": REFERENCE_PACKAGE, "version": version, "requested_by": []}
        )
        entry["requested_by"].append(
            {"sdk": sdk_version, "target_framework": "netstandard2.0", "framework": NETSTANDARD}
        )
    return [union[key] for key in sorted(union)]


def installed_sdks(dotnet_root: Path) -> list[tuple[str, Path]]:
    sdk_root = dotnet_root / "sdk"
    if not sdk_root.is_dir():
        return []
    return sorted(
        (child.name, child / BUNDLED_VERSIONS)
        for child in sdk_root.iterdir()
        if (child / BUNDLED_VERSIONS).is_file()
    )


def required_packs(
    sdks: Iterable[tuple[str, Path]],
    family_frameworks: dict[str, set[tuple[str, str]]],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Return (per-SDK request lists, union of required packs).

    A pack is required when an installed SDK lists it, verbatim, for a
    framework-reference family and a framework that the corpus binds together.
    """
    per_sdk: list[dict[str, Any]] = []
    union: dict[tuple[str, str], dict[str, Any]] = {}
    for sdk_version, props_path in sdks:
        requested = []
        for row in known_framework_references(props_path):
            identity = framework_identity(row["target_framework"])
            if identity is None or identity not in family_frameworks.get(row["framework"], set()):
                continue
            requested.append(row)
            entry = union.setdefault(
                (row["pack"], row["version"]),
                {"pack": row["pack"], "version": row["version"], "requested_by": []},
            )
            entry["requested_by"].append(
                {"sdk": sdk_version, "target_framework": row["target_framework"], "framework": row["framework"]}
            )
        per_sdk.append({"sdk": sdk_version, "bundled_versions": str(props_path), "requested": requested})
    packs = [union[key] for key in sorted(union, key=lambda k: (k[0].lower(), k[1]))]
    return per_sdk, packs


def pack_dir(dotnet_root: Path, pack: str, version: str) -> Path:
    return dotnet_root / "packs" / pack / version


def _markers(pack: str) -> tuple[PurePosixPath, ...]:
    """Files whose presence makes an install complete: a pack's FrameworkList, or
    the reference package's netstandard2.0 reference set and its targets."""
    return REFERENCE_PACKAGE_MARKERS if pack == REFERENCE_PACKAGE else (FRAMEWORK_LIST,)


def pack_is_present(dotnet_root: Path, pack: str, version: str) -> bool:
    directory = pack_dir(dotnet_root, pack, version)
    return all(directory.joinpath(*marker.parts).is_file() for marker in _markers(pack))


def _http_fetch(url: str, timeout: float = FETCH_TIMEOUT_SECONDS) -> bytes:
    """GET one nuget.org URL over HTTPS: fixed origin, no redirects, bounded body.

    ``timeout`` bounds the connect (TLS handshake included) and every socket
    read.  A transport failure or an HTTP 5xx raises :class:`NuGetUnreachableError`;
    any other unusable answer (HTTP 4xx, redirect, oversized or undecodable
    body) raises ``ValueError`` and concerns only this package.
    """
    parts = urlsplit(url)
    if parts.scheme != "https" or parts.hostname not in NUGET_HOSTS or parts.port not in (None, 443):
        raise ValueError(f"refusing URL outside the nuget.org HTTPS origin: {url!r}")
    connection = HTTPSConnection(parts.hostname, timeout=timeout)
    try:
        path = parts.path + (f"?{parts.query}" if parts.query else "")
        try:
            connection.request(
                "GET", path, headers={"User-Agent": "metricguard-ec2-bootstrap", "Accept-Encoding": "gzip"}
            )
            response = connection.getresponse()
            status = response.status
            data = response.read(MAX_PACK_BYTES + 1) if status == 200 else b""
        except (OSError, HTTPException) as exc:
            raise NuGetUnreachableError(f"{type(exc).__name__}: {exc} ({url})") from exc
        if status >= 500:
            raise NuGetUnreachableError(f"HTTP {status} for {url}")
        if status != 200:
            raise ValueError(f"HTTP {status} for {url}")
        if len(data) > MAX_PACK_BYTES:
            raise ValueError(f"response exceeds {MAX_PACK_BYTES} bytes: {url}")
        if (response.getheader("Content-Encoding") or "").lower() == "gzip":
            try:
                data = gzip.decompress(data)
            except (OSError, EOFError, zlib.error) as exc:
                raise ValueError(f"undecodable gzip body for {url}: {exc}") from exc
        return data
    finally:
        connection.close()


def _classified(fetch: Fetch) -> Fetch:
    """Type a transport failure raised by any fetch implementation.

    ``_http_fetch`` already raises :class:`NuGetUnreachableError`; an injected fetch
    that raises a raw ``OSError`` (timeout, refused or reset connection, DNS,
    TLS) or ``HTTPException`` is classified the same way.  Everything else
    passes through unchanged and fails only the current pack.
    """

    def classified(url: str) -> bytes:
        try:
            return fetch(url)
        except NuGetUnreachableError:
            raise
        except (OSError, HTTPException) as exc:
            raise NuGetUnreachableError(f"{type(exc).__name__}: {exc} ({url})") from exc

    return classified


def _json(data: bytes) -> dict[str, Any]:
    if data[:2] == b"\x1f\x8b":
        data = gzip.decompress(data)
    value = json.loads(data.decode("utf-8"))
    if not isinstance(value, dict):
        raise ValueError("NuGet metadata is not a JSON object")
    return value


def published_package(pack: str, version: str, fetch: Fetch, registration: str) -> dict[str, Any]:
    """nuget.org's published identity, size, SHA-512 and content URL for one package."""
    leaf = _json(fetch(f"{registration}/{pack.lower()}/{version.lower()}.json"))
    catalog_url = leaf.get("catalogEntry")
    content_url = leaf.get("packageContent")
    if not isinstance(catalog_url, str) or not isinstance(content_url, str):
        raise ValueError("registration leaf lacks catalogEntry/packageContent")
    for url in (catalog_url, content_url):
        parts = urlsplit(url)
        if parts.scheme != "https" or parts.hostname not in NUGET_HOSTS:
            raise ValueError(f"refusing metadata URL outside nuget.org HTTPS: {url!r}")
    catalog = _json(fetch(catalog_url))
    if str(catalog.get("id", "")).lower() != pack.lower() or str(
        catalog.get("version", "")
    ).lower() != version.lower():
        raise ValueError(
            f"catalog identity {catalog.get('id')}/{catalog.get('version')} != {pack}/{version}"
        )
    if catalog.get("packageHashAlgorithm") != "SHA512":
        raise ValueError(f"unsupported published hash algorithm {catalog.get('packageHashAlgorithm')!r}")
    package_hash = catalog.get("packageHash")
    package_size = catalog.get("packageSize")
    if not isinstance(package_hash, str) or type(package_size) is not int or package_size <= 0:
        raise ValueError("catalog lacks packageHash/packageSize")
    return {"content_url": content_url, "catalog_url": catalog_url, "sha512": package_hash, "size": package_size}


def _safe_member(name: str) -> PurePosixPath | None:
    """Relative extraction path for a nupkg member, or None for NuGet metadata."""
    if name.startswith(NUPKG_METADATA) or name.lower().endswith(".nuspec"):
        return None
    path = PurePosixPath(name)
    if path.is_absolute() or ".." in path.parts or "\\" in name or not path.parts:
        raise ValueError(f"unsafe archive member {name!r}")
    return path


def install_pack(
    dotnet_root: Path, pack: str, version: str, fetch: Fetch, registration: str
) -> dict[str, Any]:
    """Download, verify and atomically install one targeting pack."""
    published = published_package(pack, version, fetch, registration)
    data = fetch(published["content_url"])
    actual = base64.b64encode(hashlib.sha512(data).digest()).decode("ascii")
    if len(data) != published["size"] or actual != published["sha512"]:
        raise ValueError(
            f"downloaded package does not match nuget.org's published hash "
            f"(size {len(data)} vs {published['size']})"
        )
    destination = pack_dir(dotnet_root, pack, version)
    destination.parent.mkdir(parents=True, exist_ok=True)
    staging = Path(tempfile.mkdtemp(prefix=f".mg-staging-{version}-", dir=destination.parent))
    try:
        with tempfile.TemporaryFile() as archive_file:
            archive_file.write(data)
            archive_file.seek(0)
            with zipfile.ZipFile(archive_file) as archive:
                for member in archive.infolist():
                    relative = _safe_member(member.filename)
                    if relative is None or member.is_dir():
                        continue
                    target = staging.joinpath(*relative.parts)
                    target.parent.mkdir(parents=True, exist_ok=True)
                    with archive.open(member) as source, target.open("wb") as sink:
                        shutil.copyfileobj(source, sink)
        for marker in _markers(pack):
            if not staging.joinpath(*marker.parts).is_file():
                kind = "reference package" if pack == REFERENCE_PACKAGE else "targeting pack"
                raise ValueError(f"{pack} {version} is not a {kind}: {marker} missing")
        for path in staging.rglob("*"):
            path.chmod(0o755 if path.is_dir() else 0o644)
        staging.chmod(0o755)
        if destination.exists():
            # A concurrent or earlier writer won; keep the existing install only
            # when it is complete, otherwise replace the partial directory.
            if pack_is_present(dotnet_root, pack, version):
                return {**published, "installed": False, "sha512_verified": actual}
            shutil.rmtree(destination)
        os.rename(staging, destination)
    finally:
        if staging.exists():
            shutil.rmtree(staging, ignore_errors=True)
    return {**published, "installed": True, "sha512_verified": actual}


def provision(
    dotnet_root: Path,
    repos_dir: Path | None,
    *,
    dry_run: bool = False,
    fetch: Fetch | None = None,
    registration: str = NUGET_REGISTRATION,
    frameworks: list[str] | None = None,
    families: list[str] | None = None,
    progress: Callable[[str], None] | None = None,
) -> dict[str, Any]:
    """Inventory, then fetch every requested pack that is not present.

    ``progress`` receives one line before each pack is fetched.  The first
    :class:`NuGetUnreachableError` or :class:`ProvisionInterrupted` stops fetching:
    that pack is ``failed`` and every later pack still to fetch is ``skipped``
    with the same typed reason, so a dead endpoint costs one bounded attempt.
    """
    fetch = _classified(fetch or _http_fetch)
    sdks = installed_sdks(dotnet_root)
    if frameworks is not None:
        identities = {identity for token in frameworks if (identity := framework_identity(token))}
        chosen = families or [NETCORE, NETSTANDARD]
        corpus: dict[str, Any] = {
            "source": "--frameworks",
            "frameworks": {f"{i},{v}": 1 for i, v in sorted(identities)},
            "framework_families": {
                family: sorted(f"{i},{v}" for i, v in identities) for family in sorted(chosen)
            },
        }
    else:
        if repos_dir is None:
            raise ValueError("either --repos-dir or --frameworks is required")
        corpus = {"source": str(repos_dir), **scan_corpus(repos_dir)}
        if families is not None:
            corpus["framework_families"] = {
                family: bound
                for family, bound in corpus["framework_families"].items()
                if family in families
            }
    family_frameworks: dict[str, set[tuple[str, str]]] = {
        family: {(key.split(",", 1)[0], key.split(",", 1)[1]) for key in keys}
        for family, keys in corpus["framework_families"].items()
    }
    per_sdk, packs = required_packs(sdks, family_frameworks)
    reference_packages = required_reference_packages(sdks, family_frameworks)
    to_fetch: list[dict[str, Any]] = []
    for entry in packs + reference_packages:
        destination = pack_dir(dotnet_root, entry["pack"], entry["version"])
        entry["destination"] = str(destination)
        if pack_is_present(dotnet_root, entry["pack"], entry["version"]):
            entry["status"] = "present"
        elif dry_run:
            entry["status"] = "would_fetch"
            entry["registration_url"] = (
                f"{registration}/{entry['pack'].lower()}/{entry['version'].lower()}.json"
            )
        else:
            to_fetch.append(entry)
    stopped: dict[str, Any] | None = None
    for index, entry in enumerate(to_fetch, 1):
        if stopped is not None:
            entry["status"] = "skipped"
            entry["skip_reason"] = stopped["kind"]
            entry["reason"] = (
                f"not fetched: {stopped['kind']} at {stopped['pack']} {stopped['version']} "
                f"({stopped['reason']})"
            )[:500]
            continue
        try:
            if progress is not None:
                progress(
                    f"C# targeting packs: fetching {index}/{len(to_fetch)} {entry['pack']} {entry['version']}"
                )
            result = install_pack(dotnet_root, entry["pack"], entry["version"], fetch, registration)
        except (NuGetUnreachableError, ProvisionInterrupted) as exc:
            # Not about this package: stop fetching, so a dead endpoint or the
            # bootstrap's time bound costs one attempt, never one per pack.
            kind = NUGET_UNREACHABLE if isinstance(exc, NuGetUnreachableError) else INTERRUPTED
            entry["status"] = "failed"
            entry["failure_kind"] = kind
            entry["reason"] = f"{type(exc).__name__}: {exc}"[:500]
            stopped = {"kind": kind, "pack": entry["pack"], "version": entry["version"],
                       "reason": entry["reason"]}
            continue
        except Exception as exc:  # noqa: BLE001 - fail closed: record the cause, install nothing, units stay degraded
            entry["status"] = "failed"
            entry["failure_kind"] = PACK_ERROR
            entry["reason"] = f"{type(exc).__name__}: {exc}"[:500]
            continue
        entry.update(result)
        entry["status"] = "provisioned" if result["installed"] else "present"
    counts: dict[str, int] = {}
    for entry in packs:
        counts[entry["status"]] = counts.get(entry["status"], 0) + 1
    reference_counts: dict[str, int] = {}
    for entry in reference_packages:
        reference_counts[entry["status"]] = reference_counts.get(entry["status"], 0) + 1
    return {
        "schema": SCHEMA,
        "dotnet_root": str(dotnet_root),
        "dry_run": dry_run,
        "corpus": corpus,
        "sdks": per_sdk,
        "packs": packs,
        "counts": counts,
        "reference_packages": reference_packages,
        "reference_counts": reference_counts,
        "stopped_fetching": stopped,
    }


def fetch_timeout(environ: Mapping[str, str]) -> float:
    """Per-connect/read timeout: ``MG_CS_PACKS_FETCH_TIMEOUT_S`` when it is a
    positive finite number of seconds, else ``FETCH_TIMEOUT_SECONDS``."""
    raw = environ.get(FETCH_TIMEOUT_ENV, "").strip()
    if not raw:
        return FETCH_TIMEOUT_SECONDS
    try:
        value = float(raw)
    except ValueError:
        value = math.nan
    if math.isfinite(value) and value > 0:
        return value
    print(
        f"WARN: ignoring invalid {FETCH_TIMEOUT_ENV}={raw!r}; using {FETCH_TIMEOUT_SECONDS:g} s",
        file=sys.stderr,
    )
    return FETCH_TIMEOUT_SECONDS


def _raise_interrupted(signum: int, _frame: FrameType | None) -> None:
    raise ProvisionInterrupted(signal.Signals(signum).name)


def _progress(line: str) -> None:
    # Flushed: the EC2 stall guard counts log growth as progress.
    print(line, flush=True)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--dotnet-root", type=Path, default=Path(os.environ.get("DOTNET_ROOT") or "/usr/share/dotnet"))
    parser.add_argument("--repos-dir", type=Path)
    parser.add_argument("--frameworks", help="comma-separated TFMs instead of a corpus scan")
    parser.add_argument("--families", help="comma-separated framework-reference families")
    parser.add_argument("--record", type=Path, help="write the JSON record here")
    parser.add_argument("--dry-run", action="store_true", help="report, download nothing, write no pack")
    parser.add_argument("--registration", default=NUGET_REGISTRATION)
    args = parser.parse_args(argv)
    if not installed_sdks(args.dotnet_root):
        print(f"ERROR: no .NET SDK with {BUNDLED_VERSIONS} under {args.dotnet_root}", file=sys.stderr)
        return 2
    timeout = fetch_timeout(os.environ)
    # The bootstrap bounds this process with SIGINT, the stall guard with
    # SIGTERM. Either one ends the run through the recorded path (staging
    # removed, record written) even when the parent left SIGINT ignored.
    previous = {sig: signal.signal(sig, _raise_interrupted) for sig in (signal.SIGINT, signal.SIGTERM)}
    try:
        return _provision_and_report(args, timeout)
    except ProvisionInterrupted as exc:
        print(
            f"WARN: C# targeting pack provisioning interrupted by {exc} outside a pack fetch; "
            "affected C# units stay honestly degraded",
            file=sys.stderr,
        )
        return 1
    finally:
        for sig, handler in previous.items():
            if handler is not None:
                signal.signal(sig, handler)


def _provision_and_report(args: argparse.Namespace, timeout: float) -> int:
    record = provision(
        args.dotnet_root,
        args.repos_dir,
        dry_run=args.dry_run,
        fetch=lambda url: _http_fetch(url, timeout=timeout),
        registration=args.registration,
        frameworks=args.frameworks.split(",") if args.frameworks else None,
        families=args.families.split(",") if args.families else None,
        progress=_progress,
    )
    if args.record is not None:
        args.record.parent.mkdir(parents=True, exist_ok=True)
        temporary = args.record.with_name(args.record.name + ".tmp")
        temporary.write_text(json.dumps(record, indent=2, sort_keys=True) + "\n", encoding="utf-8")
        os.replace(temporary, args.record)
    entries = record["packs"] + record["reference_packages"]
    for entry in entries:
        kind = "reference package" if entry["pack"] == REFERENCE_PACKAGE else "targeting pack"
        if entry["status"] == "failed":
            print(
                f"WARN: C# {kind} {entry['pack']} {entry['version']} not provisioned "
                f"({entry['reason']}); its units stay honestly degraded",
                file=sys.stderr,
            )
        elif entry["status"] == "would_fetch":
            print(f"DRY-RUN: would fetch {entry['pack']} {entry['version']} -> {entry['destination']}")
    skipped = [entry for entry in entries if entry["status"] == "skipped"]
    if skipped:
        stopped = record["stopped_fetching"]
        print(
            f"WARN: C# packs not fetched after {stopped['kind']} at {stopped['pack']} "
            f"{stopped['version']} ({len(skipped)}): "
            + ", ".join(f"{entry['pack']} {entry['version']}" for entry in skipped)
            + "; their units stay honestly degraded",
            file=sys.stderr,
        )
    summary = " ".join(f"{key}={value}" for key, value in sorted(record["counts"].items()))
    print(
        f"C# targeting packs: sdks={len(record['sdks'])} required={len(record['packs'])} "
        f"{summary or 'none'}"
    )
    if record["reference_packages"]:
        reference = " ".join(
            f"{key}={value}" for key, value in sorted(record["reference_counts"].items())
        )
        print(f"C# reference packages: required={len(record['reference_packages'])} {reference}")
    incomplete = any(entry["status"] in ("failed", "skipped") for entry in entries)
    return 1 if incomplete else 0


if __name__ == "__main__":
    sys.exit(main())
