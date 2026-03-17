#!/usr/bin/env bash
# ============================================================================
# ArgoCD — Install to local Kind cluster
# ============================================================================
# Installs ArgoCD via official manifests, patches for Kind (no TLS on
# argocd-server for local dev), and prints the admin password.
# ============================================================================
set -euo pipefail
export PATH="/opt/homebrew/bin:$PATH"

ARGOCD_VERSION="v2.14.2"
ARGOCD_NS="argocd"

echo "=== Installing ArgoCD ${ARGOCD_VERSION} ==="

# Create namespace
kubectl create namespace "${ARGOCD_NS}" --dry-run=client -o yaml | kubectl apply -f -

# Install ArgoCD
kubectl apply -n "${ARGOCD_NS}" \
  -f "https://raw.githubusercontent.com/argoproj/argo-cd/${ARGOCD_VERSION}/manifests/install.yaml"

echo "Waiting for ArgoCD server to be ready..."
kubectl wait --namespace "${ARGOCD_NS}" \
  --for=condition=available deployment/argocd-server \
  --timeout=180s

# Patch argocd-server to disable TLS (Kind Ingress handles TLS termination)
kubectl patch deployment argocd-server -n "${ARGOCD_NS}" \
  --type='json' \
  -p='[{"op": "add", "path": "/spec/template/spec/containers/0/args/-", "value": "--insecure"}]'

# Wait for rollout after patch
kubectl rollout status deployment/argocd-server -n "${ARGOCD_NS}" --timeout=120s

# Create Ingress for local access
kubectl apply -f - <<EOF
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: argocd-server
  namespace: ${ARGOCD_NS}
  annotations:
    nginx.ingress.kubernetes.io/backend-protocol: "HTTP"
spec:
  ingressClassName: nginx
  rules:
    - host: argocd.local
      http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: argocd-server
                port:
                  number: 80
EOF

# Print admin password
ADMIN_PASS=$(kubectl -n "${ARGOCD_NS}" get secret argocd-initial-admin-secret \
  -o jsonpath="{.data.password}" | base64 -d)

echo ""
echo "=== ArgoCD Installed ==="
echo "  URL:      http://argocd.local  (add '127.0.0.1 argocd.local' to /etc/hosts)"
echo "  User:     admin"
echo "  Password: ${ADMIN_PASS}"
echo ""
echo "  CLI login: argocd login argocd.local --insecure --username admin --password '${ADMIN_PASS}'"
echo "========================"
