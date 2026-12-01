"""Verify alternate Git transport for an immutable corpus input."""

from __future__ import annotations

import argparse
import os
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import urljoin

from scripts.ec2 import fleet_assignment as fleet


def worker_transports(path, digest, round_id, engine):
    data = path.read_bytes()
    if fleet.sha256(data) != digest:
        raise ValueError("fleet assignment SHA-256 differs from the reviewed value")
    assignment = fleet.object_from_bytes(data)
    if (assignment["schema_version"], assignment["round"], assignment["engine"]) != (
        fleet.ASSIGNMENT_SCHEMA, round_id, engine
    ):
        raise ValueError("fleet assignment schema, round or engine mismatch")
    transports = fleet.source_transports(assignment["audit"])
    if not transports:
        raise ValueError("fleet assignment does not contain source transports")
    return transports


def worker_entry(path, digest, round_id, engine, canonical, pin):
    source = worker_transports(path, digest, round_id, engine).get(canonical)
    if source is None or source["commit"] != pin:
        raise ValueError("source transport does not match the shard's canonical URL and pin")
    return source


def git(repo, protocol, *args):
    # Scope Git's protocol and config to this command, including commands that
    # would otherwise read URL rewrites, credentials, filters or Git templates.
    env = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
    env.update(GIT_ALLOW_PROTOCOL=protocol, GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull,
               GIT_TERMINAL_PROMPT="0", GIT_NO_REPLACE_OBJECTS="1", GIT_OPTIONAL_LOCKS="0")
    if protocol == "https":
        # HTTPS is used only inside a fresh checkout scratch directory. Keep
        # personal curl configuration and netrc credentials out of public Git.
        env["HOME"] = str(Path(repo).parent)
        env.pop("CURL_HOME", None)
        env.pop("NETRC", None)
    result = subprocess.run(
        ["git", "-c", f"core.hooksPath={os.devnull}", "-c", "http.followRedirects=false",
         "-c", "fetch.fsckObjects=true", *args],
        cwd=repo, env=env, capture_output=True, timeout=360, check=False,
    )
    if result.returncode:
        diagnostic = result.stderr.decode(errors="replace").strip()
        raise ValueError(f"git {args[0]} failed (exit {result.returncode}): {diagnostic[-1000:]}")
    return result.stdout


def transport_endpoint(source, stores):
    donor = source["donor"]
    if stores is None:
        return "https", donor
    store = stores.get(f"{donor}@{source['commit']}")
    if not isinstance(store, str) or not Path(store).is_absolute() or not Path(store).is_dir():
        raise ValueError(f"no approved local bare store for {donor} at {source['commit']}")
    path = str(Path(store).resolve())
    if git(path, "file", "rev-parse", "--is-bare-repository").strip() != b"true":
        raise ValueError(f"approved local source is not a bare store: {path}")
    return "file", path


def checkout(root, source, stores):
    protocol, endpoint = transport_endpoint(source, stores)
    commit, tree = source["commit"], source["tree"]
    root.mkdir()
    git(root, protocol, "init", "--quiet", "--template=")
    git(root, protocol, "fetch", "--quiet", "--depth=1", "--update-shallow", "--no-tags",
        "--no-recurse-submodules", "--no-write-fetch-head", "--", endpoint, commit)
    if git(root, protocol, "rev-parse", "--verify", f"{commit}^{{commit}}").strip().decode() != commit:
        raise ValueError(f"{source['canonical']}: fetched object differs from the pin")
    if git(root, protocol, "rev-parse", f"{commit}^{{tree}}").strip().decode() != tree:
        raise ValueError(f"{source['canonical']}: fetched tree differs from the expected tree")
    git(root, protocol, "fsck", "--full", "--no-dangling", commit)
    git(root, protocol, "remote", "add", "origin", source["canonical"])
    git(root, protocol, "checkout", "--quiet", "--detach", commit)
    if (git(root, protocol, "rev-parse", "HEAD").strip().decode() != commit or
            git(root, protocol, "status", "--porcelain", "--untracked-files=all", "--ignore-submodules=none")):
        raise ValueError(f"{source['canonical']}: detached pinned checkout is incomplete or dirty")

    gitlinks = {}
    for row in git(root, protocol, "ls-tree", "-rz", commit).split(b"\0"):
        if row.startswith(b"160000 "):
            meta, path = row.split(b"\t", 1)
            gitlinks[os.fsdecode(path)] = meta.rsplit(b" ", 1)[1].decode()
    links = source["gitlinks"]
    if gitlinks != {link["path"]: link["source"]["commit"] for link in links}:
        raise ValueError(f"{source['canonical']}: recursive source inventory differs from actual gitlinks")
    if not links:
        return
    raw = git(root, protocol, "config", "--no-includes", "--blob", "HEAD:.gitmodules", "--null",
              "--get-regexp", r"^submodule\..*\.(path|url)$")
    configs = [record.decode().split("\n", 1) for record in raw.split(b"\0") if record]
    properties = dict(configs)
    declared = {value: properties.get(key[:-5] + ".url") for key, value in configs if key.endswith(".path")}
    if len(properties) != len(configs) or len(declared) != sum(key.endswith(".path") for key in properties):
        raise ValueError(f"{source['canonical']}: ambiguous gitmodule path or URL")
    for link in links:
        url = declared.get(link["path"])
        if url and url.startswith(("./", "../")):
            url = urljoin(source["canonical"] + "/", url)
        if fleet.public_repository(url + ".git" if url and not url.endswith(".git") else url):
            url = url if url.endswith(".git") else url + ".git"
        if url != link["source"]["canonical"]:
            raise ValueError(f"{source['canonical']}: gitmodule URL differs for {link['path']}")


def materialize(canonical, source, destination, *, stores=None):
    """Verify recursive checkout separately and hand off only the normal root tree."""
    fleet.validate_source(source, source["commit"])
    if source["canonical"] != canonical or destination.exists() or destination.is_symlink():
        raise ValueError("unexpected canonical repository URL or preexisting checkout")

    def verify(root, expected):
        checkout(root, expected, stores)
        # Keep the standard scan policy: only the existing Go dependency
        # bootstrap initializes source under a scan root.
        for link in expected["gitlinks"]:
            with tempfile.TemporaryDirectory(dir=root.parent) as scratch:
                verify(Path(scratch) / "submodule", link["source"])

    with tempfile.TemporaryDirectory(dir=destination.parent) as scratch:
        root = Path(scratch) / "root"
        verify(root, source)
        root.rename(destination)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("assignment", type=Path)
    parser.add_argument("sha256")
    parser.add_argument("round")
    parser.add_argument("engine")
    subparsers = parser.add_subparsers(dest="command", required=True)
    listing = subparsers.add_parser("list")
    listing.add_argument("urls", nargs="+")
    fetch = subparsers.add_parser("checkout")
    fetch.add_argument("canonical")
    fetch.add_argument("pin")
    fetch.add_argument("destination", type=Path)
    args = parser.parse_args()

    try:
        if args.command == "list":
            transports = worker_transports(args.assignment, args.sha256, args.round, args.engine)
            for url in args.urls:
                if url in transports:
                    print(url)
        else:
            source = worker_entry(args.assignment, args.sha256, args.round, args.engine, args.canonical, args.pin)
            materialize(args.canonical, source, args.destination)
            print(f"Verified transport for {args.canonical} at {args.pin}, tree {source['tree']}")
    except (ValueError, KeyError, TypeError, OSError, subprocess.TimeoutExpired) as exc:
        parser.exit(2, f"ERROR: source transport: {exc}\n")


if __name__ == "__main__":
    main()
