#!/bin/bash
# Install optional build resolvers needed by source projects in an EC2 corpus
# shard. This runs after MetricGuard and the shard repositories are cloned so
# the large recovery logic stays out of EC2's 16 KiB user-data payload.
set -uo pipefail

REPOS_DIR="${1:-/opt/MetricGuard/repos}"
# Record of submodule-supplied source, consumed by mg_create_source_manifest.
SUBMODULE_RECORD="${2:-/tmp/mg_submodules.json}"
bootstrap_mode="${3:-all}"
case "$bootstrap_mode" in
  all|--required-only|--optional-only) ;;
  *) echo "ERROR: unknown source dependency bootstrap mode: $bootstrap_mode" >&2; exit 2 ;;
esac
optional_started=$SECONDS

# Network bounds. This step runs under the shard's stall guard, which stops it
# after 600 s with no new output and no CPU growth and then aborts the shard. A
# peer that accepts a connection and never answers must therefore end each
# call well inside that window: every download prints a progress line first
# and runs through mg_fetch (a connect timeout, a 30 s floor of 1 KiB/s, a
# per-attempt --max-time sized to its payload and two retries), and every
# installer runs under `timeout`. curl sleeps out a 408/429/5xx answer's
# Retry-After before it retries, silently and outside --max-time, so mg_fetch
# also passes --retry-max-time: curl retries only while that window is open and
# gives up at once on a Retry-After that would end past it. Worst case per
# download: the window, one 5 s retry delay and one last attempt, 2 x max-time
# + 5 s (345 s for the largest). dotnet-install.sh's own curl retries the same
# way without that window; the SDK install's `timeout` bounds it. A call that
# hits its bound takes the path its failure already took: WARN-and-continue for
# optional tools, a clear shard-fatal ERROR for a required one. Success needs a
# 2xx final status as well as curl's exit 0: curl 8.20.0 exits 0 (curl 8.7.1
# exits 22) when it gives up on a Retry-After past the window, and any curl
# exits 0 on a final 3xx it does not follow (a 304 leaves the -o file as it
# was). Each download's file is removed before its fetch, so nothing an earlier
# run left there can pass for this download. The overrides exist only so tests
# can shorten the bounds; EC2 sets none of them.
mg_bound_seconds() {  # mg_bound_seconds <value> <default>: 1-9999 s, else the default
  if [[ "$1" =~ ^[1-9][0-9]{0,3}$ ]]; then echo "$1"; else echo "$2"; fi
}
MG_FETCH_CONNECT_TIMEOUT_S=$(mg_bound_seconds "${MG_FETCH_CONNECT_TIMEOUT_S:-}" 20)
MG_FETCH_MAX_TIME_S=$(mg_bound_seconds "${MG_FETCH_MAX_TIME_S:-}" "")
MG_PACKAGE_INSTALL_TIMEOUT_S=$(mg_bound_seconds "${MG_PACKAGE_INSTALL_TIMEOUT_S:-}" 300)
MG_DOTNET_INSTALL_TIMEOUT_S=$(mg_bound_seconds "${MG_DOTNET_INSTALL_TIMEOUT_S:-}" 480)

# mg_fetch <max-time-s> <label> <curl arguments...> -o <file>
# Every caller writes its body with -o: stdout carries the final HTTP status
# (-w), printed once after the last attempt. -q comes first so no curl config
# file (~/.curlrc, $CURL_HOME, $XDG_CONFIG_HOME) adds options. Returns curl's
# own non-zero exit, or 22 (curl's HTTP-error code) for a zero exit whose final
# status is not 2xx, so each caller takes its existing failure path.
mg_fetch() {
  local max_time="${MG_FETCH_MAX_TIME_S:-$1}" label="$2" http_code
  shift 2
  echo "Downloading $label (at most 3 attempts of ${max_time} s)" >&2
  http_code=$(curl -q -fsSL --connect-timeout "$MG_FETCH_CONNECT_TIMEOUT_S" --max-time "$max_time" \
    --speed-limit 1024 --speed-time 30 --retry 2 --retry-delay 5 --retry-connrefused \
    --retry-max-time "$max_time" -w '%{http_code}' "$@") || return
  [[ "$http_code" =~ ^2[0-9][0-9]$ ]] && return 0
  echo "mg_fetch: $label ended with HTTP status ${http_code:-none} and exit 0; treated as a failed download" >&2
  return 22
}

# mg_install_packages <package...>: dnf, else yum; each attempt is bounded.
mg_install_packages() {
  local manager
  for manager in dnf yum; do
    echo "Installing optional resolver packages with $manager (bound ${MG_PACKAGE_INSTALL_TIMEOUT_S} s): $*"
    timeout -s INT -k 30 "$MG_PACKAGE_INSTALL_TIMEOUT_S" \
      "$manager" install -y -q "$@" > /dev/null 2>&1 && return 0
  done
  return 1
}

GRADLE_FALLBACK_VERSION=8.14.3
GRADLE_FALLBACK_SHA256=bd71102213493060956ec229d946beee57158dbd89d0e62b91bca0fa2c5f3531
GRADLE_VERSIONS_FILE=/tmp/mg-gradle-versions.txt

required_gradle_inventory_failed() {
  printf 'ERROR: required_gradle_inventory_failed step=%s\n' "$1" >&2
  exit 1
}

install_gradle_distribution() {
  local gradle_version="$1" gradle_dir gradle_zip gradle_sha_file published_sha expected_sha
  gradle_dir="/opt/gradle-$gradle_version"
  [ -x "$gradle_dir/bin/gradle" ] && return 0
  gradle_zip="/tmp/gradle-$gradle_version-bin.zip"
  # The checksum goes to a file, not to captured stdout, so a retried attempt
  # restarts it instead of appending to a partial first body. What the last
  # attempt left is read as stdout was: empty means no published digest, and
  # anything else must match below (fail-closed).
  gradle_sha_file="$gradle_zip.sha256"
  rm -f "$gradle_sha_file"
  mg_fetch 30 "Gradle $gradle_version checksum" \
    "https://services.gradle.org/distributions/gradle-$gradle_version-bin.zip.sha256" \
    -o "$gradle_sha_file" || true
  published_sha=$(cat "$gradle_sha_file" 2>/dev/null)
  rm -f "$gradle_sha_file"
  expected_sha="$published_sha"
  if [ "$gradle_version" = "$GRADLE_FALLBACK_VERSION" ]; then
    # The fallback digest is pinned in-repo, so a transient checksum-endpoint
    # outage must not disable Java SSA bootstrap.  A conflicting published
    # digest is still fail-closed.
    [ -z "$published_sha" ] || [ "$published_sha" = "$GRADLE_FALLBACK_SHA256" ] || {
      echo "WARN: Gradle $gradle_version checksum metadata mismatch; skipping"
      return 1
    }
    expected_sha="$GRADLE_FALLBACK_SHA256"
  fi
  # A distribution is on the order of 130 MB; 170 s per attempt needs < 1 MB/s.
  rm -f "$gradle_zip"
  local rc=0
  if [[ ! "$expected_sha" =~ ^[0-9a-f]{64}$ ]] \
    || ! mg_fetch 170 "Gradle $gradle_version distribution" \
      "https://services.gradle.org/distributions/gradle-$gradle_version-bin.zip" \
      -o "$gradle_zip" \
    || ! printf '%s  %s\n' "$expected_sha" "$gradle_zip" | sha256sum -c - \
    || ! python3.14 -m zipfile -e "$gradle_zip" /opt; then
    echo "WARN: Gradle $gradle_version install failed; Java SSA retains honest classpath health"
    rc=1
  elif ! chmod 0755 "$gradle_dir/bin/gradle"; then
    # Python's zipfile extractor does not reliably restore Unix executable
    # mode bits.  Without this explicit chmod every verified distribution can
    # be present on disk yet fail the -x dispatcher readiness check.
    echo "WARN: Gradle $gradle_version launcher is not executable; Java SSA retains honest classpath health"
    rc=1
  fi
  rm -f "$gradle_zip"
  return "$rc"
}

# Full recursive submodule clones are both expensive and unnecessarily broad.
# Initialize only missing Git submodules that parsed Go replacement directives
# require as local source. A failure is shard-fatal because scanning without a
# required production dependency would knowingly report partial SSA coverage.
# --output records every initialized submodule (repo/path/url/commit) so the
# foreign source it drops into the scan tree is provenance-bound: the parent
# repository's commit does not describe it and a pinned submodule leaves the
# parent's `git status --porcelain` clean.
if [ "$bootstrap_mode" != --optional-only ]; then
  python3.14 /opt/MetricGuard/scripts/ec2/initialize_go_local_replace_submodules.py \
    "$REPOS_DIR" --output "$SUBMODULE_RECORD" \
    || { echo "ERROR: required Go local-replace submodule bootstrap failed"; exit 1; }

  # Some source archives retain gradle/wrapper/gradle-wrapper.properties but omit
  # the POSIX gradlew script; a few projects have no wrapper at all. The Java SSA
  # resolver correctly falls back to `gradle` for those projects, so install only
  # the official versions actually requested by this shard. Projects without a
  # version pin use the final Gradle 8 maintenance release, which runs on the
  # Corretto 21 host and avoids a Gradle 9 compatibility jump for legacy builds.
  # Every distribution is checksum-verified against Gradle's official checksum
  # endpoint before extraction. The dispatcher selects the nearest source pin at
  # scan time and otherwise uses the shard-local fallback.
  : > "$GRADLE_VERSIONS_FILE" || required_gradle_inventory_failed initialize
  gradle_paths="$GRADLE_VERSIONS_FILE.paths"
  find "$REPOS_DIR" -type f \
    \( -name build.gradle -o -name build.gradle.kts \) \
    -not -path '*/vendor/*' -not -path '*/node_modules/*' -print0 > "$gradle_paths" \
    || required_gradle_inventory_failed walk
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
      >> "$GRADLE_VERSIONS_FILE" || required_gradle_inventory_failed append
  done < "$gradle_paths" || required_gradle_inventory_failed read
  rm -f -- "$gradle_paths" || required_gradle_inventory_failed cleanup

  if [ "$needs_system_gradle" -eq 1 ] && ! command -v gradle > /dev/null 2>&1; then
    # The dispatcher must always have a known-good default.  A shard can request
    # an old Gradle release whose distribution is no longer reachable; choosing
    # the first sorted source pin as the default then left /usr/local/bin/gradle
    # absent even when another requested version installed successfully.
    printf '%s\n' "$GRADLE_FALLBACK_VERSION" >> "$GRADLE_VERSIONS_FILE" \
      || required_gradle_inventory_failed append_fallback
    sort -Vu "$GRADLE_VERSIONS_FILE" -o "$GRADLE_VERSIONS_FILE" \
      || required_gradle_inventory_failed sort
    default_gradle_version="$GRADLE_FALLBACK_VERSION"
    if install_gradle_distribution "$default_gradle_version"; then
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
      # Wait for Gradle to finish before parsing its stdout banner. Keep stderr
      # separate so an error message cannot supply the version.
      if ! gradle_ready_stderr=$(mktemp "${GRADLE_VERSIONS_FILE}.ready.XXXXXX"); then
        echo "ERROR: verified Gradle fallback cannot start; refusing a degraded Java SSA shard"
        exit 1
      fi
      gradle_ready_rc=0
      gradle_ready_version=$(gradle --version 2>"$gradle_ready_stderr") || gradle_ready_rc=$?
      gradle_parsed_version=""
      if [ "$gradle_ready_rc" -eq 0 ]; then
        gradle_parsed_version=$(awk '/^Gradle /{print $2; exit}' <<< "$gradle_ready_version")
      fi
      if [ -z "$gradle_parsed_version" ]; then
        gradle_ready_error=$(head -c 256 "$gradle_ready_stderr")
        rm -f -- "$gradle_ready_stderr"
        printf 'ERROR: Gradle version probe exited %s stdout=%q stderr=%q\n' \
          "$gradle_ready_rc" "${gradle_ready_version:0:256}" "$gradle_ready_error" >&2
        echo "ERROR: verified Gradle fallback cannot start; refusing a degraded Java SSA shard"
        exit 1
      fi
      rm -f -- "$gradle_ready_stderr"
      echo "Java SSA system Gradle ready: $gradle_parsed_version"
    else
      echo "ERROR: verified Gradle fallback unavailable; refusing a degraded Java SSA shard"
      exit 1
    fi
  else
    : > "$GRADLE_VERSIONS_FILE" || required_gradle_inventory_failed clear
  fi
fi
[ "$bootstrap_mode" != --required-only ] || exit 0

# Maven is installed by the parent launcher. These resolvers are consulted only
# when the corresponding project manifest exists. Optional resolver failures
# remain visible in the Java SSA health envelope; a required system Gradle that
# cannot be installed is handled in the required phase above.
mg_install_packages ant openssl-libs krb5-libs zlib \
  || echo "WARN: optional resolver packages (ant openssl-libs krb5-libs zlib) not installed; Java SSA retains honest classpath health"
# Downloaded to a file, not piped into tar: a retried attempt then restarts the
# file instead of appending a second stream to the first.
rm -f /tmp/mg-sbt.tgz
mg_fetch 120 "SBT 1.10.7 launcher" \
  https://github.com/sbt/sbt/releases/download/v1.10.7/sbt-1.10.7.tgz \
  -o /tmp/mg-sbt.tgz \
  && tar -C /opt -xzf /tmp/mg-sbt.tgz \
  && ln -sf /opt/sbt/bin/sbt /usr/local/bin/sbt \
  || echo "WARN: SBT launcher install failed; SBT projects retain honest classpath health"
rm -f /tmp/mg-sbt.tgz
mg_fetch 120 "Bazelisk 1.26.0" \
  https://github.com/bazelbuild/bazelisk/releases/download/v1.26.0/bazelisk-linux-arm64 \
  -o /usr/local/bin/bazelisk \
  && chmod 0755 /usr/local/bin/bazelisk \
  || echo "WARN: Bazelisk install failed; Bazel projects retain honest classpath health"

# The dispatcher can use additional source versions if their installs succeed.
if [ -r "$GRADLE_VERSIONS_FILE" ]; then
  while IFS= read -r gradle_version; do
    [ -n "$gradle_version" ] && [ "$gradle_version" != "$GRADLE_FALLBACK_VERSION" ] || continue
    install_gradle_distribution "$gradle_version" || true
  done < "$GRADLE_VERSIONS_FILE"
fi

# Install every valid, source-requested global.json SDK side-by-side. The C#
# engine asks the dotnet host to resolve global.json authoritatively; the base
# channel-10 SDK alone cannot satisfy older LTS or preview source pins.
SDK_VERSIONS_FILE=/tmp/mg-cs-sdk-versions.txt
optional_remaining() {
  echo "$((MG_SOURCE_OPTIONAL_MAX_SECONDS - (SECONDS - optional_started)))"
}

csharp_step_fits() {
  [ -n "${MG_SOURCE_OPTIONAL_MAX_SECONDS:-}" ] || return 0
  [ "$(optional_remaining)" -gt "$1" ] && return 0
  printf 'WARN: optional C# %s skipped reason=insufficient_time_budget\n' "$2" >&2
  return 1
}

collect_sdk_pins() {
  local global_json pins sdk_version
  while IFS= read -r -d '' global_json; do
    # sdk.version is the public schema. tools.dotnet is also used by Arcade.
    if ! pins=$(jq -er '
      def pin($section; $key):
        if type != "object" then "invalid"
        elif (has($section) | not) then ""
        else .[$section] |
          if type != "object" then "invalid"
          elif (has($key) | not) then ""
          else .[$key] |
            if type == "string" and test("\\A[0-9]+\\.[0-9]+\\.[0-9]+([+-][0-9A-Za-z.-]+)?\\z")
            then . else "invalid" end
          end
        end;
      pin("sdk"; "version"), pin("tools"; "dotnet")
    ' "$global_json"); then
      sdk_inventory_status=incomplete
      printf 'WARN: C# source SDK inventory could not read %s\n' "$global_json" >&2
      continue
    fi
    while IFS= read -r sdk_version; do
      if [[ "$sdk_version" =~ ^[0-9]+\.[0-9]+\.[0-9]+([+-][0-9A-Za-z.-]+)?$ ]]; then
        printf '%s\n' "$sdk_version" || return 1
      elif [ -n "$sdk_version" ]; then
        invalid_sdk_pins=1
        echo "WARN: ignoring invalid global.json SDK version in $global_json" >&2
      fi
    done <<< "$pins"
  done
}

record_sdk_inventory() {
  local sdk_inventory_status=complete invalid_sdk_pins=0
  local sdk_paths="$SDK_VERSIONS_FILE.paths" status="$SDK_VERSIONS_FILE.status"
  # Retire the previous status before changing the list, including on the
  # verification box that calls this bootstrap for more than one batch.
  rm -f -- "$status" && printf 'inventory_io_error\n' > "$status" || return 1
  if ! find "$REPOS_DIR" -type f -name global.json \
      -not -path '*/vendor/*' -not -path '*/node_modules/*' -print0 > "$sdk_paths"; then
    sdk_inventory_status=incomplete
    echo "WARN: C# source SDK inventory walk incomplete" >&2
  fi
  [ -f "$sdk_paths" ] && [ -r "$sdk_paths" ] || return 1
  collect_sdk_pins < "$sdk_paths" > "$SDK_VERSIONS_FILE" || return 1
  rm -f "$sdk_paths"
  sort -u "$SDK_VERSIONS_FILE" -o "$SDK_VERSIONS_FILE" || return 1
  if [ "$invalid_sdk_pins" -eq 1 ]; then
    case "$sdk_inventory_status" in
      complete) sdk_inventory_status=invalid_pins ;;
      incomplete) sdk_inventory_status=incomplete_with_invalid_pins ;;
    esac
  fi
  printf '%s\n' "$sdk_inventory_status" > "$status"
}

sdk_inventory_readable=1
if ! record_sdk_inventory; then
  sdk_inventory_readable=0
  echo "WARN: C# source SDK inventory I/O failed; SDK installs skipped" >&2
fi

finish_csharp_setup() {
  local builder reason="${1:-}"
  local provenance="${MG_SSA_BUILD_PROVENANCE_WORK_FILE:-/tmp/ssa_build_provenance.json}"
  local outcome=/tmp/mg_cs_helper_rebuild.json
  if [ -n "${MG_SSA_BUILD_PROVENANCE_WORK_FILE:-}" ]; then
    outcome="$provenance.attempt.json"
  fi
  builder="$(dirname "${BASH_SOURCE[0]}")/build_ec2_ssa_engines.sh"
  if [ -z "$reason" ]; then
    if csharp_step_fits 30 'helper rebuild'; then
      if [ -n "${MG_SOURCE_OPTIONAL_MAX_SECONDS:-}" ]; then
        export MG_CS_REBUILD_MAX_SECONDS
        MG_CS_REBUILD_MAX_SECONDS="$(optional_remaining)"
      fi
      bash "$builder" --csharp-only \
        "$provenance" "$SDK_VERSIONS_FILE" "$outcome" \
        || {
          printf 'WARN: optional C# helper builder exited %s\n' "$?" >&2
          reason=rebuild_failed
        }
    else
      reason=rebuild_insufficient_time_budget
    fi
  fi
  if [ "${bootstrap_mode:-all}" = all ]; then
    # Standalone callers (including the current verification kit).
    local check_rc=0
    bash "$builder" --csharp-check \
      "$provenance" "$SDK_VERSIONS_FILE" "$outcome" "$reason" || check_rc=$?
    case "$check_rc" in
      0|3) ;;
      *) echo "ERROR: C# pre-scan helper verification failed rc=$check_rc" >&2 ;;
    esac
  elif [ -n "$reason" ]; then
    printf 'WARN: optional C# helper setup ended reason=%s\n' "$reason" >&2
    [ "$reason" != rebuild_insufficient_time_budget ] || return 75
    return 1
  fi
}

# With no base SDK, keep the initial helper state and record the requested
# majors. Skip provisioning, whose SDK discovery requires a runnable dotnet.
if ! csharp_step_fits 30 'SDK discovery'; then
  finish_csharp_setup rebuild_insufficient_time_budget
  exit $?
fi
if ! timeout -s INT -k 10 20 dotnet --version > /dev/null 2>&1; then
  echo "WARN: no runnable .NET SDK; C# SDK pins and targeting packs skipped"
  finish_csharp_setup
  exit $?
fi

# dotnet-install.sh retries its own downloads but never bounds a transfer, so
# each install runs under `timeout` (SIGINT, then SIGKILL 30 s later). An
# install stopped by that bound means the SDK feed is not answering: the
# remaining installs are skipped with one WARN each instead of each waiting out
# the bound in turn, which several pins would stretch past the phase maximum.
# Only the installer this run downloaded is ever run: the file is removed before
# the fetch, and an empty answer counts as no installer.
if [ "$sdk_inventory_readable" -eq 1 ] && [ -s "$SDK_VERSIONS_FILE" ] \
  && csharp_step_fits 125 'SDK installer download'; then
  rm -f /tmp/mg-dotnet-install.sh
  if mg_fetch 60 "dotnet-install.sh" \
    https://dot.net/v1/dotnet-install.sh -o /tmp/mg-dotnet-install.sh \
    && [ -s /tmp/mg-dotnet-install.sh ]; then
    sdk_install_stopped=""
    while IFS= read -r sdk_version; do
      csharp_step_fits 30 "SDK $sdk_version discovery" || break
      if timeout -s INT -k 10 20 dotnet --list-sdks | awk '{print $1}' | grep -Fxq "$sdk_version"; then
        echo "C# SSA SDK already installed: $sdk_version"
        continue
      fi
      if [ -n "$sdk_install_stopped" ]; then
        echo "WARN: SDK $sdk_version not installed: the SDK $sdk_install_stopped install hit its ${MG_DOTNET_INSTALL_TIMEOUT_S} s bound; C# SSA will use honest fallback"
        continue
      fi
      csharp_step_fits "$((MG_DOTNET_INSTALL_TIMEOUT_S + 30))" "SDK $sdk_version install" || break
      echo "Installing source-requested C# SSA SDK: $sdk_version (bound ${MG_DOTNET_INSTALL_TIMEOUT_S} s)"
      sdk_install_rc=0
      timeout -s INT -k 30 "$MG_DOTNET_INSTALL_TIMEOUT_S" \
        bash /tmp/mg-dotnet-install.sh --version "$sdk_version" \
        --install-dir /usr/share/dotnet --skip-non-versioned-files --no-path \
        || sdk_install_rc=$?
      if [ "$sdk_install_rc" -ne 0 ]; then
        echo "WARN: SDK $sdk_version unavailable (dotnet-install exit $sdk_install_rc; 124 or 137 = stopped by the ${MG_DOTNET_INSTALL_TIMEOUT_S} s bound); C# SSA will use honest fallback"
        case "$sdk_install_rc" in
          124|137) sdk_install_stopped="$sdk_version" ;;
        esac
      fi
    done < "$SDK_VERSIONS_FILE"
  else
    sdk_not_installed=""
    while IFS= read -r sdk_version; do
      csharp_step_fits 30 "SDK $sdk_version discovery" || break
      timeout -s INT -k 10 20 dotnet --list-sdks | awk '{print $1}' | grep -Fxq "$sdk_version" \
        || sdk_not_installed="${sdk_not_installed:+$sdk_not_installed, }$sdk_version"
    done < "$SDK_VERSIONS_FILE"
    echo "WARN: dotnet-install unavailable; C# SSA will retain honest SDK-gap health (SDKs not installed: ${sdk_not_installed:-none})"
  fi
  rm -f /tmp/mg-dotnet-install.sh || echo "WARN: could not clean the SDK installer" >&2
fi

# Directory units are analysed without a project restore, so the SDK resolves
# framework references only from /usr/share/dotnet/packs (its default
# NetCoreTargetingPackRoot). Provision exactly the targeting packs that each
# installed SDK's BundledVersions.props requests for the frameworks this
# shard's sources declare, verified against nuget.org's published hash.
# netstandard2.0 has no targeting pack: the same step provisions the
# NETStandard.Library version each SDK makes implicit into
# /usr/share/dotnet/packs/NETStandard.Library/<version>, which only the C#
# helper's pinned reference fallback reads (the SDK never does).
# Present packs are kept, so a rerun is idempotent. A pack that cannot be
# provisioned is logged and its units keep honest degraded health.
# nuget.org must never abort the bootstrap (the stall guard stops a step that
# prints nothing for 600 s). The provisioner prints a line before each pack,
# waits at most 30 s per connect or read, and stops fetching after its first
# network failure. This hard bound stops it in any case: SIGINT lets it record
# what it did not fetch and remove its staging directory; SIGKILL follows 30 s
# later. Any non-zero exit, the bound's 124 included, takes the same
# WARN-and-continue path, so the helper rebuild below always runs.
MG_CS_PACKS_PROVISION_TIMEOUT_S="${MG_CS_PACKS_PROVISION_TIMEOUT_S:-300}"
[[ "$MG_CS_PACKS_PROVISION_TIMEOUT_S" =~ ^[1-9][0-9]{0,3}$ ]] \
  || MG_CS_PACKS_PROVISION_TIMEOUT_S=300
provision_rc=0
if csharp_step_fits "$((MG_CS_PACKS_PROVISION_TIMEOUT_S + 30))" 'targeting packs'; then
  timeout -s INT -k 30 "$MG_CS_PACKS_PROVISION_TIMEOUT_S" \
    python3.14 "$(dirname "${BASH_SOURCE[0]}")/provision_dotnet_targeting_packs.py" \
    --dotnet-root /usr/share/dotnet --repos-dir "$REPOS_DIR" \
    --record /tmp/mg_cs_targeting_packs.json \
    || provision_rc=$?
fi
case "$provision_rc" in
  0) ;;
  124|137) echo "WARN: C# targeting packs incomplete (provisioner exit $provision_rc; stopped by the ${MG_CS_PACKS_PROVISION_TIMEOUT_S} s bound); affected C# units keep honest degraded health" ;;
  *) echo "WARN: C# targeting packs incomplete (provisioner exit $provision_rc); affected C# units keep honest degraded health" ;;
esac

# A self-contained helper built before these SDK installs still embeds the old
# runtime. Rebuild on the final SDK frontier so in-process MSBuild can load its
# System.Runtime. The builder retains the first helper if a fresh build fails.
finish_csharp_setup
