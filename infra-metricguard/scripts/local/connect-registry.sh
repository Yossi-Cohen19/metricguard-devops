#!/usr/bin/env bash
# ============================================================================
# Connect the local Docker registry to the Kind cluster's network
# so nodes can pull images from localhost:5050
# ============================================================================
set -euo pipefail
export PATH="/opt/homebrew/bin:$PATH"

CLUSTER_NAME="metricguard-local"
REGISTRY_NAME="metricguard-registry"
REGISTRY_PORT=5050

# Connect registry container to kind's Docker network (if not already)
if ! docker network inspect "kind" | jq -r '.[0].Containers | to_entries[].value.Name' | grep -q "${REGISTRY_NAME}"; then
  echo "Connecting ${REGISTRY_NAME} to kind network..."
  docker network connect "kind" "${REGISTRY_NAME}" 2>/dev/null || true
fi

# Document the local registry in the cluster
# https://kind.sigs.k8s.io/docs/user/local-registry/
kubectl apply -f - <<EOF
apiVersion: v1
kind: ConfigMap
metadata:
  name: local-registry-hosting
  namespace: kube-public
data:
  localRegistryHosting.v1: |
    host: "localhost:${REGISTRY_PORT}"
    help: "https://kind.sigs.k8s.io/docs/user/local-registry/"
EOF

echo "Registry connected and documented in cluster."
