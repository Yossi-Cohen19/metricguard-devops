#!/usr/bin/env bash
# Clone the 31 non-corpus repos surfaced by Phase 7 audit-history backfill.
#
# Source list:  Reports/audits/wave900_active_findings/tp_confirmed_per_repo/_NON_CORPUS_INDEX.md
# Destination:  repos_with_active_findings/<UPPER>/<repo>/  (matches existing corpus layout)
#
# Usage:        bash scripts/ec2/clone_non_corpus_phase7.sh
# Skips repos already cloned. Safe to re-run.
#
# After cloning, you can re-scan the corpus and Phase 7 non-corpus ledgers will
# have file:line evidence verifiable against the source tree.
#
# AMBIGUOUS entries are commented out with a TODO — their original audit body
# referenced a repo whose canonical GitHub org/repo is uncertain. Uncomment +
# fix the URL if you decide which one applies.

set -uo pipefail

REPOS=(
  # === Top non-corpus by TP count ===
  "https://github.com/PostHog/posthog.git"                                     # 26 TPs (R56 master TD audits)
  "https://github.com/unkeyed/unkey.git"                                       # 15 TPs (R71/R72 fix plans)
  "https://github.com/percona/pmm.git"                                         # 12 TPs (R71 fix plans)
  "https://github.com/prometheus/alertmanager.git"                             # 11 TPs (R71/R72 fix plans)

  # === Apache Camel (camel-k is already in corpus, but `camel` (the main project) is referenced separately) ===
  "https://github.com/apache/camel.git"                                        # 6 TPs

  # === Misc surfaced from R71/R72/R903/R905/R906 audits ===
  "https://github.com/kubernetes/autoscaler.git"                               # 4 TPs
  "https://github.com/vapor/queues.git"                                        # 4 TPs (Swift framework — per Phase 7 agent note)
  "https://github.com/dotnet/runtime.git"                                      # 3 TPs (dotnet-runtime)
  "https://github.com/temporalio/sdk-go.git"                                   # 3 TPs (per Phase 7 agent: "Temporal tags map iteration")
  "https://github.com/elastic/cloud-on-k8s.git"                                # 2 TPs (already listed in clone_all_5.sh)
  "https://github.com/quarkusio/quarkus.git"                                   # 2 TPs

  # === Singletons ===
  "https://github.com/Azure/azure-sdk-for-net.git"                             # 1 TP
  "https://github.com/backstage/backstage.git"                                 # 1 TP
  "https://github.com/moby/buildkit.git"                                       # 1 TP
  "https://github.com/DataDog/datadogpy.git"                                   # 1 TP
  "https://github.com/devstream-io/devstream.git"                              # 1 TP
  "https://github.com/newrelic/go-agent.git"                                   # 1 TP
  "https://github.com/go-micro/go-micro.git"                                   # 1 TP
  "https://github.com/cilium/hubble.git"                                       # 1 TP (already listed in clone_all_5.sh)
  "https://github.com/openyurtio/openyurt.git"                                 # 1 TP
  "https://github.com/Permify/permify.git"                                     # 1 TP
  "https://github.com/prometheus-operator/prometheus-operator.git"             # 1 TP (already listed in clone_all_5.sh)
  "https://github.com/microsoft/promptflow.git"                                # 1 TP
  "https://github.com/envoyproxy/ratelimit.git"                                # 1 TP
  "https://github.com/getredash/redash.git"                                    # 1 TP
  "https://github.com/sanic-org/sanic.git"                                     # 1 TP
  "https://github.com/pytorch/serve.git"                                       # 1 TP (TorchServe — per Phase 7 agent note)

  # === AMBIGUOUS — leaving commented; uncomment + fix URL if the right one is known ===
  # "https://github.com/PROBABLY-prometheus-community/helm-charts.git"         # 12 TPs — `charts` is ambiguous (bitnami/charts is already in corpus; could also be grafana/helm-charts or prometheus-community/helm-charts)
  # "https://github.com/PROBABLY-confluentinc/kafka-connect.git"               # 6 TPs — `connect` is ambiguous (Kafka Connect? Datadog Connect? Cloudera?)
  # "https://github.com/PROBABLY-vitessio/vitess-operator.git"                 # 2 TPs — `operator` is ambiguous (vitess-operator/VictoriaMetrics-operator/opentelemetry-operator already in corpus)

  # === Skipped (already covered as alias) ===
  # rocketchat — already in corpus as Rocket.Chat (case mismatch in audit body)
)

# Basenames that collide with existing corpus repos — namespace with org prefix
# so the clone destination doesn't collide.
COLLISION_NAMES="charts connect operator agent runtime serve queues"

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
CORPUS_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)/repos_with_active_findings"

if [ ! -d "$CORPUS_ROOT" ]; then
  echo "ERROR: corpus root not found: $CORPUS_ROOT"
  exit 1
fi

total=${#REPOS[@]}
echo "Cloning $total Phase-7 non-corpus repos into: $CORPUS_ROOT/<UPPER>/<repo>/"
echo ""

cloned=0
skipped=0
failed=0

for url in "${REPOS[@]}"; do
  name=$(basename "$url" .git)

  # Apply org-prefix for collision names (so `serve` becomes `pytorch-serve`, etc.)
  for collision in $COLLISION_NAMES; do
    if [ "$name" = "$collision" ]; then
      org=$(echo "$url" | sed -E "s|.*/([^/]+)/${collision}\.git\$|\1|")
      name="${org}-${collision}"
      break
    fi
  done

  # First letter (uppercase) → letter dir
  first_char=$(echo "$name" | cut -c1 | tr '[:lower:]' '[:upper:]')
  letter_dir="$CORPUS_ROOT/$first_char"
  mkdir -p "$letter_dir"
  dest="$letter_dir/$name"

  if [ -d "$dest/.git" ]; then
    echo "[SKIP] $first_char/$name — already cloned"
    skipped=$((skipped + 1))
    continue
  fi

  echo "[CLONE] $first_char/$name ..."
  if git clone --depth 1 "$url" "$dest" 2>&1; then
    cloned=$((cloned + 1))
  else
    echo "[FAIL]  $first_char/$name — clone failed, continuing..."
    failed=$((failed + 1))
  fi
done

echo ""
echo "Done. Cloned: $cloned  Skipped: $skipped  Failed: $failed  Total: $total"
echo ""
echo "Note: 3 ambiguous entries (charts/connect/operator) and 1 alias (rocketchat)"
echo "were intentionally omitted. See comments at top of script for details."
