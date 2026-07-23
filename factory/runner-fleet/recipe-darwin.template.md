# Phase-3 counted-runner boot recipe — darwin (stock macOS AMI, dedicated host)

Blocker-4 resolution: the runner AMI is a STOCK AWS macOS image (exact id +
owner pinned in the runner attestation's `image`) on a dedicated mac host.
The darwin toolchain trees are staged from the measured archives; the
INTERPRETERS are deliberately NOT byte-pinned trees — a prefix-built CPython
bakes its build prefix, and any host-path prefix would re-import the
build-host path-leak vector `sanitize_native_build_paths` eliminates. The
staged `python-3.11/3.12/3.13`, `python-runtime` and `abi3audit` trees are
deterministic SHIMS (byte-pinned in the attestation) dispatching to
interpreters this recipe builds from sha256-pinned source tarballs. This
recipe is the pinned procedure (`recipe_sha256` = sha256 of this rendered
file).

## Inputs (S3/provisioning artifacts)

- darwin toolchain-tree archives + wheelhouse deterministic tar
  (per attestation identities); archive manifest sha256
  `{{DARWIN_ARCHIVES_MANIFEST_SHA256}}`.
- CPython source tarballs (build inputs, pinned):
{{CPYTHON_SOURCE_PINS}}
- fixture bundle `bundle.tar` — sha256 `{{FIXTURE_ARCHIVE_SHA256}}`.
- operator-mounted inputs (custody ruling P3-BLD-001): obfuscation key,
  smoke license, ca bundle, factory-gate license JWT at
  `/opt/metricguard/phase3/inputs/`, mode 0600.

## Procedure (ec2-user; sudo where noted)

1. Allocate the dedicated mac host (24h-minimum billing — coordinator abort
   window applies BEFORE allocation); launch the pinned stock macOS AMI.
2. Xcode Command Line Tools must match the F0-proven band (clang 17); no
   other host software installs.
3. Build each pinned CPython source tarball (verify sha256 first):
   `./configure --prefix=/opt/metricguard/phase3/interpreters/<version>
   --with-ensurepip=install && make -j$(sysctl -n hw.ncpu) && sudo make
   install` for {{CPYTHON_VERSIONS}}.
4. Create the abi3audit venv: `/opt/metricguard/phase3/interpreters/{{PY312}}/
   bin/python3 -m venv --copies /opt/metricguard/phase3/interpreters/
   abi3audit && …/bin/pip install abi3audit=={{ABI3AUDIT_VERSION}}
   --no-index --find-links /opt/metricguard/phase3/wheelhouse/tree` (wheel
   present in the wheelhouse) — remove any `lib64`/symlinks.
5. Preinstall the engine dependency closure into each interpreter:
   `…/interpreters/<v>/bin/pip install --no-index --find-links
   /opt/metricguard/phase3/wheelhouse/tree -r <engine-deps.txt from the
   wheelhouse render>` (wheel smoke runs `--system-site-packages --no-deps`).
6. Verify + extract the darwin toolchain archives to
   `/opt/metricguard/phase3/toolchains/<name>`, the wheelhouse tar to
   `/opt/metricguard/phase3/wheelhouse/tree`, the fixture bundle to
   `/opt/metricguard/phase3/fixtures/{bundle.tar,tree/}`.
7. `sudo chown -R 0:0` + `chmod -R a-w` all staged paths (verifier:
   `require_nonwritable=True, expected_owner_uid=0`).
8. Stage `/etc/metricguard/phase3/{egress-policy.json,
   runner-attestation.json}` byte-identical to the committed copies.
9. Functional smokes: every `<tree>/bin/<exe>` version check must match the
   attestation-era pins (go {{GO_VERSION}}, dotnet {{DOTNET_SDK_VERSION}},
   Temurin {{TEMURIN_TAG}}, maven {{MAVEN_VERSION}}, node {{NODE_VERSION}},
   python {{CPYTHON_VERSIONS}}). **darwin/amd64 note: these smokes are the
   FIRST execution proof for the amd64 trees — until they pass on the Intel
   host the amd64 leg remains STAGED-NOT-VERIFIED.**
10. Register the GitHub Actions runner with `name = builder_id` and labels
    `[self-hosted, phase3-candidate, phase3-clean,
    phase3-dependency-egress-denied, macos, <arch>, replica-<r>]`.
11. Re-measure every staged tree with `compute_tree_identity` against the
    attestation BEFORE accepting jobs; mismatch = do not register.

Rendered for: {{PLATFORM}} · AMI {{AMI_ID}} (owner {{AMI_OWNER}})
