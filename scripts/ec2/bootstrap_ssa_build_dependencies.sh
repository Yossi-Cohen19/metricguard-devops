#!/bin/bash
# Install optional build resolvers needed by source projects in an EC2 corpus
# shard. This runs after MetricGuard and the shard repositories are cloned so
# the large recovery logic stays out of EC2's 16 KiB user-data payload.
set -uo pipefail

REPOS_DIR="${1:-/opt/MetricGuard/repos}"

# Maven is installed by the parent launcher. These resolvers are consulted only
# when the corresponding project manifest exists; failures stay fail-open and
# are reported later by the Java SSA health envelope.
dnf install -y -q ant > /dev/null 2>&1 \
  || yum install -y -q ant > /dev/null 2>&1 \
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

# Install every valid, source-requested global.json SDK side-by-side. The C#
# engine asks the dotnet host to resolve global.json authoritatively; the base
# channel-10 SDK alone cannot satisfy older LTS or preview source pins.
SDK_VERSIONS_FILE=/tmp/mg-cs-sdk-versions.txt
: > "$SDK_VERSIONS_FILE"
while IFS= read -r -d '' global_json; do
  sdk_version=$(jq -r '.sdk.version // empty' "$global_json" 2>/dev/null || true)
  if [[ "$sdk_version" =~ ^[0-9]+\.[0-9]+\.[0-9]+([+-][0-9A-Za-z.-]+)?$ ]]; then
    printf '%s\n' "$sdk_version" >> "$SDK_VERSIONS_FILE"
  else
    [ -z "$sdk_version" ] \
      || echo "WARN: ignoring invalid global.json SDK version in $global_json"
  fi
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
