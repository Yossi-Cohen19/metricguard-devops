# Phase-3 counted-runner boot recipe — linux (stock AL2023, per arch)

Blocker-4 resolution: the runner AMI is a STOCK immutable Amazon Linux 2023
image (exact id + owner pinned in the runner attestation's `image`); this
recipe stages the measured runner materials onto it at boot. The attestation
tree/bundle identities are the byte authority — this recipe is the pinned
procedure (`recipe_sha256` = sha256 of this rendered file).

## Inputs (S3, provisioning run phase3-provision-20260723-r8)

- `amd64/archives/…` — toolchain-tree + wheelhouse archives; the archive
  manifest `archives.sha256` has sha256 `823c2e017d58e3ed4d6224a85a7328060121977180dda79687ec55463497cd71`; every
  archive MUST match its manifest line before extraction.
- `amd64/runtime-base.oci.tar` — sha256 `8d0c6035eaff2c19af86988b41c2c21d1fdf83f3cd9fe3f399019bfb84926740`.
- fixture bundle `bundle.tar` — sha256 `c8e811b9ebe108b766813241191c31dc70583aa3f9448625c0828c7f7775e81f`.
- dependency bundles: the committed `factory/dependency-bundles/**` manifests
  (verified by `materialize_offline_inputs` at build time — not staged here).
- operator-mounted inputs (custody ruling P3-BLD-001; never GitHub secrets):
  `rulepack-obfuscation-key.hex`, `customer.mglicense`, `ca-bundle.pem`,
  `factory-gate-license.jwt` at `/opt/metricguard/phase3/inputs/`, mode 0600.

## Procedure (as root)

1. Launch the pinned stock AMI on the pinned instance family; no other
   software installs beyond steps below.
2. `dnf -y install docker git jq libicu libatomic` and enable docker (the engine the OCI
   targets build with; buildx comes from the staged `docker-buildx` tree).
2b. Install the C toolchain at **exactly** these NVRs — the counted wheels are a
   Cython abi3 native build (146 compiled modules × 3 CPython versions) and the
   staged CPython resolves `CC=gcc`, so a compiler is a hard input, not a
   convenience (fourteenth seam, D-38):

   `dnf -y install gcc-11.5.0-5.amzn2023.0.5 glibc-devel-2.34-231.amzn2023.0.5 make-4.3-5.amzn2023.0.2`

   The NVRs are pinned rather than bare-named because the twice-build compares
   replica **a** against replica **b** on *different hosts*: an unpinned install
   can hand them different compilers and fail EQ-009 byte-identity only after
   the full counted compile, at reconcile. Verify with
   `rpm -q --qf '%{NAME}-%{VERSION}-%{RELEASE}.%{ARCH}\n' gcc glibc-devel make`
   and require the **same version-release on every Linux builder** before
   registering any runner. NVR equality is necessary but not sufficient — the
   binding preflight is the a/b canary compile in step 8b.
3. Verify + extract every toolchain archive to
   `/opt/metricguard/phase3/toolchains/<name>` (layout `<name>/bin/<exe>`),
   the wheelhouse deterministic tar to `/opt/metricguard/phase3/wheelhouse/
   tree`, the fixture bundle to `/opt/metricguard/phase3/fixtures/
   {bundle.tar,tree/}`, dependency-bundle archives to
   `/opt/metricguard/phase3/dependency-bundles/`.
4. `chown -R 0:0` and `chmod -R a-w` every staged path (the verifier runs
   `compute_tree_identity(require_nonwritable=True, expected_owner_uid=0)`).
5. Write `/etc/metricguard/phase3/egress-policy.json` (sha256 pinned in the
   attestation) and enforce it (default-deny dependency egress; the runner
   labels carry `phase3-dependency-egress-denied`).
6. Write `/etc/metricguard/phase3/runner-attestation.json` — byte-identical
   to the committed attestation for this (platform, replica); mode 0644,
   owner root.
7. Register the GitHub Actions runner with `name = builder_id` from the
   attestation and labels
   `[self-hosted, phase3-candidate, phase3-clean,
   phase3-dependency-egress-denied, <os>, <arch>, replica-<r>]`.
8. Re-measure every staged tree with the repo's
   `offline_dependency_bundle.compute_tree_identity` and compare against the
   attestation BEFORE accepting jobs; any mismatch = do not register.
8b. **a/b canary compile preflight (D-38, binding).** Run
   `scripts/factory/canary_compile_preflight.sh` on replica **a** and replica
   **b** of this arch and require the emitted `canary.so` sha256 to be
   **byte-identical between the two replicas**. This is the only real
   compiler-determinism control the ceremony has: `TARGET_BUILD_ENVIRONMENTS`
   is empty for both Linux targets, so nothing else would catch a compiler
   divergence until the reconcile job — after the full ~3.5 h counted compile.
   Any mismatch = do not dispatch.

Rendered for: linux/amd64 · provisioning run phase3-provision-20260723-r8 · AMI ami-REDACTED00000000
(owner 137112412989, al2023-ami-2023.12.20260720.0-kernel-6.1-x86_64)
