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
  `2942f375fc0b131715e4dcf90daa83df7eafe72a3234ff71a883da42dfb7bd7f`.
- CPython source tarballs (build inputs, pinned):
  - Python 3.11.15: `https://www.python.org/ftp/python/3.11.15/Python-3.11.15.tgz` sha256 `f4de1b10bd6c70cbb9fa1cd71fc5038b832747a74ee59d599c69ce4846defb50`
  - Python 3.12.13: `https://www.python.org/ftp/python/3.12.13/Python-3.12.13.tgz` sha256 `0816c4761c97ecdb3f50a3924de0a93fd78cb63ee8e6c04201ddfaedca500b0b`
  - Python 3.13.12: `https://www.python.org/ftp/python/3.13.12/Python-3.13.12.tgz` sha256 `12e7cb170ad2d1a69aee96a1cc7fc8de5b1e97a2bdac51683a3db016ec9a2996`
- fixture bundle `bundle.tar` — sha256 `c8e811b9ebe108b766813241191c31dc70583aa3f9448625c0828c7f7775e81f`.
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
   install` for 3.11.15 / 3.12.13 / 3.13.12.
4. Create the abi3audit venv: `/opt/metricguard/phase3/interpreters/3.12.13/
   bin/python3 -m venv --copies /opt/metricguard/phase3/interpreters/
   abi3audit && …/bin/pip install abi3audit==0.0.26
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
   attestation-era pins (go 1.26.1, dotnet 10.0.302,
   Temurin jdk-25.0.2+10, maven 3.9.14, node 25.8.1,
   python 3.11.15 / 3.12.13 / 3.13.12). **darwin/arm64 note: these trees were
   natively smoked on this host class at staging time
   (`provisioned-darwin/smoke-arm64.json`); these boot smokes RE-verify the
   same pins on the counted host — any mismatch = do not register.**
10. Register the GitHub Actions runner with `name = builder_id` and labels
    `[self-hosted, phase3-candidate, phase3-clean,
    phase3-dependency-egress-denied, macos, <arch>, replica-<r>]`.
11. Re-measure every staged tree with `compute_tree_identity` against the
    attestation BEFORE accepting jobs; mismatch = do not register.

Rendered for: darwin/arm64 · AMI ami-REDACTED00000000 (owner 628277914472)
