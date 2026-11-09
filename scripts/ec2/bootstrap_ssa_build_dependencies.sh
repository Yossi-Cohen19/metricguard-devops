#!/bin/bash
# Install optional build resolvers needed by source projects in an EC2 corpus
# shard. This runs after MetricGuard and the shard repositories are cloned so
# the large recovery logic stays out of EC2's 16 KiB user-data payload.
set -uo pipefail

REPOS_DIR="${1:-/opt/MetricGuard/repos}"
# Record of submodule-supplied source, consumed by mg_create_source_manifest.
SUBMODULE_RECORD="${2:-/tmp/mg_submodules.json}"

# Full recursive submodule clones are both expensive and unnecessarily broad.
# Initialize only missing Git submodules that parsed Go replacement directives
# require as local source. A failure is shard-fatal because scanning without a
# required production dependency would knowingly report partial SSA coverage.
# --output records every initialized submodule (repo/path/url/commit) so the
# foreign source it drops into the scan tree is provenance-bound: the parent
# repository's commit does not describe it and a pinned submodule leaves the
# parent's `git status --porcelain` clean.
python3.11 /opt/MetricGuard/scripts/ec2/initialize_go_local_replace_submodules.py \
  "$REPOS_DIR" --output "$SUBMODULE_RECORD" \
  || { echo "ERROR: required Go local-replace submodule bootstrap failed"; exit 1; }

# Maven is installed by the parent launcher. These resolvers are consulted only
# when the corresponding project manifest exists. Optional resolver failures
# remain visible in the Java SSA health envelope; a required system Gradle that
# cannot be installed is shard-fatal so the fleet never records known-degraded
# coverage as a completed validation round.
dnf install -y -q ant openssl-libs krb5-libs zlib > /dev/null 2>&1 \
  || yum install -y -q ant openssl-libs krb5-libs zlib > /dev/null 2>&1 \
  || true
curl -fsSL https://github.com/sbt/sbt/releases/download/v1.10.7/sbt-1.10.7.tgz \
  | tar -C /opt -xz \
  && ln -sf /opt/sbt/bin/sbt /usr/local/bin/sbt \
  || echo "WARN: SBT launcher install failed; SBT projects retain honest classpath health"
curl -fsSL \
  https://github.com/bazelbuild/bazelisk/releases/download/v1.26.0/bazelisk-linux-arm64 \
  -o /usr/local/bin/bazelisk \
  && chmod 0755 /usr/local/bin/bazelisk \
  || echo "WARN: Bazelisk install failed; Bazel projects retain honest classpath health"

# Some source archives retain gradle/wrapper/gradle-wrapper.properties but omit
# the POSIX gradlew script; a few projects have no wrapper at all. The Java SSA
# resolver correctly falls back to `gradle` for those projects, so install only
# the official versions actually requested by this shard. Projects without a
# version pin use the final Gradle 8 maintenance release, which runs on the
# Corretto 21 host and avoids a Gradle 9 compatibility jump for legacy builds.
# Every distribution is checksum-verified against Gradle's official checksum
# endpoint before extraction. The dispatcher selects the nearest source pin at
# scan time and otherwise uses the shard-local fallback.
GRADLE_FALLBACK_VERSION=8.14.3
GRADLE_FALLBACK_SHA256=bd71102213493060956ec229d946beee57158dbd89d0e62b91bca0fa2c5f3531
GRADLE_VERSIONS_FILE=/tmp/mg-gradle-versions.txt
: > "$GRADLE_VERSIONS_FILE"
needs_system_gradle=0
while IFS= read -r -d '' build_file; do
  current_dir=$(dirname "$build_file")
  wrapper_found=0
  wrapper_properties=""
  while [[ "$current_dir" == "$REPOS_DIR"/* ]]; do
    if [ -f "$current_dir/gradlew" ]; then
      wrapper_found=1
      break
    fi
    if [ -z "$wrapper_properties" ] \
      && [ -f "$current_dir/gradle/wrapper/gradle-wrapper.properties" ]; then
      wrapper_properties="$current_dir/gradle/wrapper/gradle-wrapper.properties"
    fi
    if [ -e "$current_dir/.git" ]; then
      break
    fi
    current_dir=$(dirname "$current_dir")
  done
  [ "$wrapper_found" -eq 0 ] || continue
  needs_system_gradle=1
  requested_version=""
  if [ -n "$wrapper_properties" ]; then
    requested_version=$(sed -nE \
      's#.*gradle-([0-9]+[.][0-9]+([.][0-9]+)?)-(bin|all)[.]zip.*#\1#p' \
      "$wrapper_properties" | head -1)
  fi
  printf '%s\n' "${requested_version:-$GRADLE_FALLBACK_VERSION}" \
    >> "$GRADLE_VERSIONS_FILE"
done < <(
  find "$REPOS_DIR" -type f \
    \( -name build.gradle -o -name build.gradle.kts \) \
    -not -path '*/vendor/*' -not -path '*/node_modules/*' -print0
)

if [ "$needs_system_gradle" -eq 1 ] && ! command -v gradle > /dev/null 2>&1; then
  # The dispatcher must always have a known-good default.  A shard can request
  # an old Gradle release whose distribution is no longer reachable; choosing
  # the first sorted source pin as the default then left /usr/local/bin/gradle
  # absent even when another requested version installed successfully.
  printf '%s\n' "$GRADLE_FALLBACK_VERSION" >> "$GRADLE_VERSIONS_FILE"
  sort -Vu "$GRADLE_VERSIONS_FILE" -o "$GRADLE_VERSIONS_FILE"
  default_gradle_version="$GRADLE_FALLBACK_VERSION"
  while IFS= read -r gradle_version; do
    [ -n "$gradle_version" ] || continue
    gradle_dir="/opt/gradle-$gradle_version"
    [ -x "$gradle_dir/bin/gradle" ] && continue
    gradle_zip="/tmp/gradle-$gradle_version-bin.zip"
    published_sha=$(curl -fsSL \
      "https://services.gradle.org/distributions/gradle-$gradle_version-bin.zip.sha256" \
      || true)
    expected_sha="$published_sha"
    if [ "$gradle_version" = "$GRADLE_FALLBACK_VERSION" ]; then
      # The fallback digest is pinned in-repo, so a transient checksum-endpoint
      # outage must not disable Java SSA bootstrap.  A conflicting published
      # digest is still fail-closed.
      [ -z "$published_sha" ] || [ "$published_sha" = "$GRADLE_FALLBACK_SHA256" ] || {
        echo "WARN: Gradle $gradle_version checksum metadata mismatch; skipping"
        continue
      }
      expected_sha="$GRADLE_FALLBACK_SHA256"
    fi
    if [[ ! "$expected_sha" =~ ^[0-9a-f]{64}$ ]] \
      || ! curl -fsSL \
        "https://services.gradle.org/distributions/gradle-$gradle_version-bin.zip" \
        -o "$gradle_zip" \
      || ! printf '%s  %s\n' "$expected_sha" "$gradle_zip" | sha256sum -c - \
      || ! python3.11 -m zipfile -e "$gradle_zip" /opt; then
      echo "WARN: Gradle $gradle_version install failed; Java SSA retains honest classpath health"
    elif ! chmod 0755 "$gradle_dir/bin/gradle"; then
      # Python's zipfile extractor does not reliably restore Unix executable
      # mode bits.  Without this explicit chmod every verified distribution can
      # be present on disk yet fail the -x dispatcher readiness check.
      echo "WARN: Gradle $gradle_version launcher is not executable; Java SSA retains honest classpath health"
    fi
    rm -f "$gradle_zip"
  done < "$GRADLE_VERSIONS_FILE"

  if [ -x "/opt/gradle-$default_gradle_version/bin/gradle" ]; then
    cat > /usr/local/bin/gradle <<'GRADLE_DISPATCH_EOF'
#!/bin/bash
set -u
default_version="__MG_DEFAULT_GRADLE_VERSION__"
current_dir="$PWD"
while [ "$current_dir" != "/" ]; do
  properties="$current_dir/gradle/wrapper/gradle-wrapper.properties"
  if [ -f "$properties" ]; then
    requested_version=$(sed -nE \
      's#.*gradle-([0-9]+[.][0-9]+([.][0-9]+)?)-(bin|all)[.]zip.*#\1#p' \
      "$properties" | head -1)
    if [ -n "$requested_version" ] \
      && [ -x "/opt/gradle-$requested_version/bin/gradle" ]; then
      exec "/opt/gradle-$requested_version/bin/gradle" "$@"
    fi
  fi
  [ -e "$current_dir/.git" ] && break
  current_dir=$(dirname "$current_dir")
done
exec "/opt/gradle-$default_version/bin/gradle" "$@"
GRADLE_DISPATCH_EOF
    sed -i "s/__MG_DEFAULT_GRADLE_VERSION__/$default_gradle_version/" \
      /usr/local/bin/gradle
    chmod 0755 /usr/local/bin/gradle
    gradle_ready_version=$(gradle --version 2>/dev/null | awk '/^Gradle /{print $2; exit}')
    if [ -z "$gradle_ready_version" ]; then
      echo "ERROR: verified Gradle fallback cannot start; refusing a degraded Java SSA shard"
      exit 1
    fi
    echo "Java SSA system Gradle ready: $gradle_ready_version"
  else
    echo "ERROR: verified Gradle fallback unavailable; refusing a degraded Java SSA shard"
    exit 1
  fi
fi

# Install every valid, source-requested global.json SDK side-by-side. The C#
# engine asks the dotnet host to resolve global.json authoritatively; the base
# channel-10 SDK alone cannot satisfy older LTS or preview source pins.
SDK_VERSIONS_FILE=/tmp/mg-cs-sdk-versions.txt
: > "$SDK_VERSIONS_FILE"
while IFS= read -r -d '' global_json; do
  while IFS= read -r sdk_version; do
    if [[ "$sdk_version" =~ ^[0-9]+\.[0-9]+\.[0-9]+([+-][0-9A-Za-z.-]+)?$ ]]; then
      printf '%s\n' "$sdk_version" >> "$SDK_VERSIONS_FILE"
    else
      [ -z "$sdk_version" ] \
        || echo "WARN: ignoring invalid global.json SDK version in $global_json"
    fi
  done < <(
    # sdk.version is the public schema. tools.dotnet is the source-requested
    # SDK pin used by Microsoft Arcade repositories such as dotnet-monitor.
    jq -r '(.sdk.version? // empty), (.tools.dotnet? // empty)' \
      "$global_json" 2>/dev/null || true
  )
done < <(
  find "$REPOS_DIR" -type f -name global.json \
    -not -path '*/vendor/*' -not -path '*/node_modules/*' -print0
)
sort -u "$SDK_VERSIONS_FILE" -o "$SDK_VERSIONS_FILE"

if [ -s "$SDK_VERSIONS_FILE" ]; then
  if curl -fsSL https://dot.net/v1/dotnet-install.sh -o /tmp/mg-dotnet-install.sh; then
    while IFS= read -r sdk_version; do
      if dotnet --list-sdks | awk '{print $1}' | grep -Fxq "$sdk_version"; then
        echo "C# SSA SDK already installed: $sdk_version"
        continue
      fi
      echo "Installing source-requested C# SSA SDK: $sdk_version"
      bash /tmp/mg-dotnet-install.sh --version "$sdk_version" \
        --install-dir /usr/share/dotnet --skip-non-versioned-files --no-path \
        || echo "WARN: SDK $sdk_version unavailable; C# SSA will use honest fallback"
    done < "$SDK_VERSIONS_FILE"
  else
    echo "WARN: dotnet-install unavailable; C# SSA will retain honest SDK-gap health"
  fi
fi

# A self-contained helper built before these SDK installs still embeds the old
# runtime. Rebuild on the final SDK frontier so in-process MSBuild can load its
# System.Runtime. A failed rebuild is fatal; never scan with the stale bundle.
bash "$(dirname "${BASH_SOURCE[0]}")/build_ec2_ssa_engines.sh" --csharp-only || {
  echo "ERROR: C# SSA rebuild after source SDK bootstrap failed"
  exit 1
}
