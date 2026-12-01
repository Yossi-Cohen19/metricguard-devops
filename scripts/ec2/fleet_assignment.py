"""Validate a reviewed fleet scope and the assignments derived from it."""

from __future__ import annotations

import hashlib
import json
import re
import sys
from collections import Counter
from pathlib import Path

AUDIT_SCHEMA = "metricguard.fleet_audit.v1"
ASSIGNMENT_SCHEMA = "metricguard.fleet_assignment.v1"
COMMIT = re.compile(r"[0-9a-f]{40}")


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def object_from_bytes(data):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError(f"duplicate JSON key: {key}")
            result[key] = value
        return result

    item = json.loads(data, object_pairs_hook=unique)
    if not isinstance(item, dict):
        raise ValueError("expected a JSON object")
    return item


def report_names(urls, pinned):
    basenames = [url.rsplit("/", 1)[1].removesuffix(".git") for url in urls]
    collisions = pinned | {name for name, count in Counter(basenames).items() if count > 1}
    return [f"{url.split('/')[-2]}-{name}" if name in collisions else name
            for url, name in zip(urls, basenames, strict=True)]


def audited_repos(audit, corpus, pinned, slots):
    if (set(audit) != {"schema_version", "evidence_engine", "repos", "excluded", "singletons"}
            or audit["schema_version"] != AUDIT_SCHEMA
            or not isinstance(audit["evidence_engine"], str) or not COMMIT.fullmatch(audit["evidence_engine"])):
        raise ValueError(f"expected a {AUDIT_SCHEMA} with a full evidence engine SHA")
    repos, excluded, held = (audit[key] for key in ("repos", "excluded", "singletons"))
    if not isinstance(repos, dict) or not isinstance(excluded, dict):
        raise ValueError("repos and excluded must be URL-keyed objects")
    if set(repos) & set(excluded) or set(repos) | set(excluded) != set(corpus):
        missing = sorted(set(corpus) - (set(repos) | set(excluded)))
        unknown = sorted((set(repos) | set(excluded)) - set(corpus))
        raise ValueError(f"scope must partition the launcher corpus: missing={missing}, unknown={unknown}, "
                         f"both={sorted(set(repos) & set(excluded))}")
    if len(repos) < slots or slots < 1:
        raise ValueError(f"{len(repos)} repositories cannot fill {slots} shard slots")
    if any(not isinstance(reason, str) or not reason.strip() for reason in excluded.values()):
        raise ValueError("each excluded URL needs an audit reason")
    urls = [url for url in corpus if url in repos]
    names = report_names(urls, pinned)
    full_names = dict(zip(corpus, report_names(corpus, pinned), strict=True))
    if len(set(names)) != len(names) or any(name != full_names[url] for url, name in zip(urls, names, strict=True)):
        raise ValueError("scope changes or duplicates canonical report names")
    if (not isinstance(held, list) or not held or any(not isinstance(name, str) for name in held)
            or len(set(held)) != len(held)):
        raise ValueError("singletons must be a nonempty list of distinct repository names")
    if unknown := sorted(set(held) - set(names)):
        raise ValueError(f"singleton names outside the audited scope: {unknown}")
    if len(held) > slots or (len(held) == slots and len(urls) > slots):
        raise ValueError(f"{len(held)} singleton repositories leave too few of {slots} shard slots")
    for url, row in repos.items():
        if (not isinstance(row, dict) or set(row) != {"pin", "seconds"}
                or not isinstance(row["pin"], str) or not COMMIT.fullmatch(row["pin"])
                or type(row["seconds"]) is not int or row["seconds"] < 0):
            raise ValueError(f"{url}: expected a full source pin and nonnegative integer historical seconds")
    return urls, names


def pins_for(audit, urls, names):
    return {name: audit["repos"][url]["pin"] for url, name in zip(urls, names, strict=True)}


def pins_sha256(pins):
    return sha256("".join(f"{name} {pin}\n" for name, pin in sorted(pins.items())).encode())


def singleton_indices(names, held):
    index = {name: position for position, name in enumerate(names)}
    return [index[name] for name in held]


def stage1_members(names, held, weights, slots):
    singles = singleton_indices(names, held)
    ranked = sorted(set(range(len(names))) - set(singles), key=lambda i: (-weights[i], i))
    return [[index] for index in singles + ranked[:slots - len(singles)]]


def stage2_members_valid(members, slots, names, held):
    if (not isinstance(members, list) or len(members) != slots
            or any(not isinstance(group, list) or not group for group in members)):
        return False
    flat = [i for group in members for i in group]
    return (all(type(i) is int for i in flat) and sorted(flat) == list(range(len(names)))
            and members[:len(held)] == [[index] for index in singleton_indices(names, held)])


def assignment(audit, weights, members, step, engine, round_id):
    return {"schema_version": ASSIGNMENT_SCHEMA, "step": step, "engine": engine, "round": round_id,
            "audit": audit, "weights": weights, "shards": members}


def launcher_rows(data, wanted, round_id, engine, corpus, pinned, slots, pins, timeout):
    if sha256(data) != wanted:
        raise ValueError("assignment SHA-256 differs from the reviewed value")
    value = object_from_bytes(data)
    if (set(value) != {"schema_version", "step", "engine", "round", "audit", "weights", "shards"}
            or value["schema_version"] != ASSIGNMENT_SCHEMA or value["round"] != round_id
            or value["engine"] != engine):
        raise ValueError("assignment schema, round or engine mismatch")
    audit, weights, step = (value[key] for key in ("audit", "weights", "step"))
    urls, names = audited_repos(audit, corpus, pinned, slots)
    if (not isinstance(weights, list) or len(weights) != len(urls)
            or any(type(weight) is not int or weight < 0 or weight > timeout for weight in weights)):
        raise ValueError("assignment weights must cover the scope with nonnegative seconds within the scan timeout")
    if pins != pins_for(audit, urls, names):
        raise ValueError("repository pins must exactly match the audited names and source commits")
    members, held = value["shards"], audit["singletons"]
    if step == "1":
        if weights != [min(audit["repos"][url]["seconds"], timeout) for url in urls]:
            raise ValueError("Stage 1 weights differ from the audited historical forecasts")
        valid = json.dumps(members) == json.dumps(stage1_members(names, held, weights, slots))
    else:
        valid = step == "2" and stage2_members_valid(members, slots, names, held)
    if not valid:
        raise ValueError("shard assignment has a coverage, slot or membership mismatch")
    active = [index for group in members for index in group] if step == "1" else list(range(len(urls)))
    active_urls = [urls[index] for index in active]
    if report_names(active_urls, pinned) != [names[index] for index in active]:
        raise ValueError("assignment changes canonical report names")
    active_index = {index: position for position, index in enumerate(active)}
    yield f"{step}|{pins_sha256(pins)}"
    for index in active:
        yield f"repo|{urls[index]}|{weights[index]}"
    for slot, group in enumerate(members):
        indices = " ".join(str(active_index[index]) for index in group)
        yield f"shard|{slot}|{indices}|{sum(weights[index] for index in group) // 60}"


def main():
    path, wanted, round_id, engine, pinned, slots, pins, timeout = sys.argv[1:]
    try:
        rows = launcher_rows(Path(path).read_bytes(), wanted, round_id, engine, sys.stdin.read().splitlines(),
                             set(pinned.split()), int(slots), object_from_bytes(Path(pins).read_bytes()), int(timeout))
        print("\n".join(rows))
    except (OSError, ValueError, TypeError) as exc:
        sys.exit(f"ERROR: fleet assignment: {exc}")


if __name__ == "__main__":
    main()
