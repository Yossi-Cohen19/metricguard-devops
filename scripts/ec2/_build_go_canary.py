#!/usr/bin/env python3
"""One-shot builder: derive the R956 Phase C Go canary launcher (4 repos,
1-repo/shard, SHA-pinned to the round956 commits) from the combined launcher.
Run once; the generated launcher is the artifact. Self-deletes nothing."""
from pathlib import Path

SRC = Path("scripts/ec2/open_ec2_r953_r954_r955_combined_scan.sh")
DST = Path("scripts/ec2/open_ec2_go_canary_phase_c.sh")

lines = SRC.read_text().splitlines(keepends=True)

# 1-based -> 0-based. REPOS=( at L102, ) at L649. SHARD_SIZES L658, STARTS L659.
# NUM_SHARDS at L33.
out = []
i = 0
n = len(lines)
while i < n:
    ln = i + 1
    raw = lines[i]
    if raw.startswith("NUM_SHARDS="):
        out.append("NUM_SHARDS=4  # R956 Phase C Go canary — 1 repo/shard\n")
        i += 1
        continue
    if ln == 102 and raw.startswith("REPOS=("):
        # Replace the whole REPOS array (102..649) with the 4 canary repos.
        out.append(
            "REPOS=(\n"
            '  "https://github.com/spiffe/spire.git"\n'
            '  "https://github.com/pomerium/pomerium.git"\n'
            '  "https://github.com/uber/cadence.git"\n'
            '  "https://github.com/authzed/spicedb.git"\n'
            ")\n"
            "# R956 Phase C — pin each repo to its round956 commit so the only\n"
            "# variable vs the round956-merged baseline is the engine\n"
            "# (f15c20106 -> f2631c5c2). Consumed in the UserData clone loop.\n"
            "REPO_PIN_SHAS_SPEC=(\n"
            '  "spire=7f3b7be45e939ec8689d554cf2a2e7da03a32487"\n'
            '  "pomerium=a5edba5a6f65cb7b19ff5998b84f6e4155dcaa22"\n'
            '  "cadence=212375eab3e149b2b41f724a68ba1a4756f51abc"\n'
            '  "spicedb=50b2c8caf8e349cadf0edc3cffcc1a9e7d9e50f3"\n'
            ")\n"
        )
        # skip original through line 649 (the closing ')')
        while i < n and (i + 1) <= 649:
            i += 1
        continue
    if raw.startswith("SHARD_SIZES="):
        out.append("SHARD_SIZES=(1 1 1 1)\n")
        i += 1
        continue
    if raw.startswith("SHARD_STARTS="):
        out.append("SHARD_STARTS=(0 1 2 3)\n")
        i += 1
        continue
    out.append(raw)
    i += 1

text = "".join(out)

# Inject the SHA-pin map into UserData + modify the clone loop:
#  (a) bake the pin map next to SHARD_REPOS
#  (b) full clone (drop --depth 1) + checkout the pinned SHA
needle_repos = "SHARD_REPOS=(\n${SHARD_REPO_LIST})\n"
assert needle_repos in text, "SHARD_REPOS anchor not found"
text = text.replace(
    needle_repos,
    "SHARD_REPOS=(\n${SHARD_REPO_LIST})\n\n"
    "# R956 Phase C — per-repo round956 commit pins (name=sha).\n"
    "declare -A REPO_PIN_SHAS=(\n"
    "  [spire]=7f3b7be45e939ec8689d554cf2a2e7da03a32487\n"
    "  [pomerium]=a5edba5a6f65cb7b19ff5998b84f6e4155dcaa22\n"
    "  [cadence]=212375eab3e149b2b41f724a68ba1a4756f51abc\n"
    "  [spicedb]=50b2c8caf8e349cadf0edc3cffcc1a9e7d9e50f3\n"
    ")\n",
)

needle_clone = (
    '    echo "[CLONE] \\$name ..."\n'
    '    git clone --depth 1 "\\$url" "\\$dest" || echo "[FAIL] \\$name — clone failed"\n'
)
assert needle_clone in text, "clone-loop anchor not found"
text = text.replace(
    needle_clone,
    '    echo "[CLONE] \\$name (pinned) ..."\n'
    '    git clone "\\$url" "\\$dest" || echo "[FAIL] \\$name — clone failed"\n'
    '    pin="\\${REPO_PIN_SHAS[\\$name]:-}"\n'
    '    if [ -n "\\$pin" ] && [ -d "\\$dest/.git" ]; then\n'
    '      git -C "\\$dest" checkout -q "\\$pin" || echo "[FAIL] \\$name — checkout \\$pin failed"\n'
    '      echo "[PIN] \\$name @ \\$pin"\n'
    '    fi\n',
)

DST.write_text(text)
DST.chmod(0o755)
print(f"wrote {DST} ({len(text.splitlines())} lines)")
