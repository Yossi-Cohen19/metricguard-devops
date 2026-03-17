#!/usr/bin/env bash
# ============================================================================
# External Secrets Operator — Install to local Kind cluster
# ============================================================================
# Installs ESO via Helm, then creates a SecretStore pointing to LocalStack
# Secrets Manager so pods can consume AWS-managed secrets locally.
# ============================================================================
set -euo pipefail
export PATH="/opt/homebrew/bin:$PATH"

ESO_VERSION="0.14.2"
ESO_NS="external-secrets"
LOCALSTACK_ENDPOINT="http://metricguard-localstack:4566"

echo "=== Installing External Secrets Operator ${ESO_VERSION} ==="

# Add Helm repo
helm repo add external-secrets https://charts.external-secrets.io 2>/dev/null || true
helm repo update external-secrets

# Install ESO
helm upgrade --install external-secrets external-secrets/external-secrets \
  --namespace "${ESO_NS}" \
  --create-namespace \
  --version "${ESO_VERSION}" \
  --set installCRDs=true \
  --wait --timeout 120s

echo "Waiting for ESO webhook to be ready..."
kubectl wait --namespace "${ESO_NS}" \
  --for=condition=available deployment/external-secrets-webhook \
  --timeout=120s

# Create the metricguard namespace if it doesn't exist
kubectl create namespace metricguard --dry-run=client -o yaml | kubectl apply -f -

# Create LocalStack SecretStore in the app namespace
kubectl apply -f - <<EOF
apiVersion: external-secrets.io/v1beta1
kind: SecretStore
metadata:
  name: localstack-secrets
  namespace: metricguard
spec:
  provider:
    aws:
      service: SecretsManager
      region: us-east-1
      auth:
        secretRef:
          accessKeyIDSecretRef:
            name: localstack-credentials
            key: access-key
          secretAccessKeySecretRef:
            name: localstack-credentials
            key: secret-key
      additionalRoles: []
EOF

# Create the static credentials secret for LocalStack
kubectl create secret generic localstack-credentials \
  --namespace metricguard \
  --from-literal=access-key=test \
  --from-literal=secret-key=test \
  --dry-run=client -o yaml | kubectl apply -f -

echo ""
echo "=== ESO Installed ==="
echo "  SecretStore 'localstack-secrets' created in namespace 'metricguard'"
echo "  ExternalSecrets can now pull from LocalStack Secrets Manager"
echo "====================="
