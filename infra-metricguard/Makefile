# ============================================================================
# MetricGuard v3 SaaS — Developer Makefile
# ============================================================================
# Prerequisites: docker, kind, kubectl, helm, opentofu, terragrunt, jq
# Local K8s via Kind (OrbStack-compatible), AWS mocking via LocalStack
# ============================================================================

SHELL := /bin/bash
.DEFAULT_GOAL := help

# ---------------------------------------------------------------------------
# Config
# ---------------------------------------------------------------------------
KIND_CLUSTER    := metricguard-local
KIND_CONFIG     := scripts/local/kind-config.yaml
COMPOSE_FILE    := scripts/local/docker-compose.yml
LOCAL_REGISTRY  := localhost:5050
KUBECONFIG      := $(HOME)/.kube/config

export KUBECONFIG

# ---------------------------------------------------------------------------
# Help
# ---------------------------------------------------------------------------
.PHONY: help
help: ## Show this help
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | \
		awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-20s\033[0m %s\n", $$1, $$2}'

# ---------------------------------------------------------------------------
# Local Infrastructure (1-click up / down)
# ---------------------------------------------------------------------------
.PHONY: local-up
local-up: registry-up cluster-up local-infra ingress-up ## Full local env: registry + kind + localstack + ingress

.PHONY: local-down
local-down: cluster-down local-infra-down registry-down ## Tear down everything

# ---------------------------------------------------------------------------
# Docker Registry (local, avoids ECR during dev)
# ---------------------------------------------------------------------------
.PHONY: registry-up
registry-up: ## Start local Docker registry on port 5050
	@if ! docker inspect metricguard-registry >/dev/null 2>&1; then \
		echo "Starting local registry on $(LOCAL_REGISTRY)..."; \
		docker run -d --restart=always -p 5050:5000 --name metricguard-registry registry:2; \
	else \
		echo "Registry already running."; \
	fi

.PHONY: registry-down
registry-down: ## Stop local Docker registry
	@docker rm -f metricguard-registry 2>/dev/null || true

# ---------------------------------------------------------------------------
# Kind Cluster
# ---------------------------------------------------------------------------
.PHONY: cluster-up
cluster-up: ## Create Kind cluster with ingress port mappings
	@if ! kind get clusters 2>/dev/null | grep -q "^$(KIND_CLUSTER)$$"; then \
		echo "Creating Kind cluster '$(KIND_CLUSTER)'..."; \
		kind create cluster --name $(KIND_CLUSTER) --config $(KIND_CONFIG) && \
		scripts/local/connect-registry.sh; \
	else \
		echo "Cluster '$(KIND_CLUSTER)' already exists."; \
	fi

.PHONY: cluster-down
cluster-down: ## Delete Kind cluster
	@kind delete cluster --name $(KIND_CLUSTER) 2>/dev/null || true

# ---------------------------------------------------------------------------
# LocalStack (S3 + Secrets Manager)
# ---------------------------------------------------------------------------
.PHONY: local-infra
local-infra: ## Start LocalStack (S3, SecretsManager)
	@echo "Starting LocalStack..."
	@docker compose -f $(COMPOSE_FILE) up -d

.PHONY: local-infra-down
local-infra-down: ## Stop LocalStack
	@docker compose -f $(COMPOSE_FILE) down -v

# ---------------------------------------------------------------------------
# Ingress Controller (NGINX)
# ---------------------------------------------------------------------------
.PHONY: ingress-up
ingress-up: ## Deploy NGINX Ingress Controller to Kind
	@echo "Installing NGINX Ingress Controller..."
	@kubectl apply -f https://raw.githubusercontent.com/kubernetes/ingress-nginx/controller-v1.12.0/deploy/static/provider/kind/deploy.yaml
	@echo "Waiting for ingress controller to be ready (up to 3min for initial image pull)..."
	@kubectl wait --namespace ingress-nginx \
		--for=condition=ready pod \
		--selector=app.kubernetes.io/component=controller \
		--timeout=180s

# ---------------------------------------------------------------------------
# Network Policies
# ---------------------------------------------------------------------------
.PHONY: netpol-up
netpol-up: ## Apply Kubernetes NetworkPolicies
	@kubectl apply -f deploy/manifests/network-policies/

# ---------------------------------------------------------------------------
# ArgoCD
# ---------------------------------------------------------------------------
.PHONY: argocd-up
argocd-up: ## Install ArgoCD and bootstrap App-of-Apps
	@scripts/local/argocd-install.sh
	@echo "Bootstrapping App-of-Apps..."
	@kubectl apply -f deploy/argocd/app-of-apps.yaml

# ---------------------------------------------------------------------------
# External Secrets Operator
# ---------------------------------------------------------------------------
.PHONY: eso-up
eso-up: ## Install ESO and configure LocalStack SecretStore
	@scripts/local/eso-install.sh

# ---------------------------------------------------------------------------
# Full Platform Stack (after local-up)
# ---------------------------------------------------------------------------
.PHONY: platform-up
platform-up: eso-up argocd-up ## Install ESO + ArgoCD + bootstrap apps

# ---------------------------------------------------------------------------
# API Development
# ---------------------------------------------------------------------------
.PHONY: api-build
api-build: ## Build API Docker image for local registry
	@docker build -t $(LOCAL_REGISTRY)/metricguard-api:dev apps/api/
	@docker push $(LOCAL_REGISTRY)/metricguard-api:dev
	@echo "Image pushed to $(LOCAL_REGISTRY)/metricguard-api:dev"

.PHONY: frontend-build
frontend-build: ## Build Frontend Docker image for local registry
	@docker build --build-arg METRICGUARD_BUILD_ENV=local -t $(LOCAL_REGISTRY)/metricguard-frontend:dev apps/frontend/
	@docker push $(LOCAL_REGISTRY)/metricguard-frontend:dev
	@echo "Image pushed to $(LOCAL_REGISTRY)/metricguard-frontend:dev"

.PHONY: build-all
build-all: api-build frontend-build ## Build all images

# ---------------------------------------------------------------------------
# Terragrunt (IaC)
# ---------------------------------------------------------------------------
.PHONY: tofu-init
tofu-init: ## Init Terragrunt for local environment
	@cd infrastructure/environments/local && terragrunt run-all init

.PHONY: tofu-plan
tofu-plan: ## Plan Terragrunt for local environment
	@cd infrastructure/environments/local && terragrunt run-all plan

.PHONY: tofu-apply
tofu-apply: ## Apply Terragrunt for local environment
	@cd infrastructure/environments/local && terragrunt run-all apply

# ---------------------------------------------------------------------------
# Utilities
# ---------------------------------------------------------------------------
.PHONY: status
status: ## Show status of all local components
	@echo "=== Docker Registry ==="
	@docker inspect metricguard-registry --format='{{.State.Status}}' 2>/dev/null || echo "not running"
	@echo ""
	@echo "=== Kind Cluster ==="
	@kind get clusters 2>/dev/null | grep "$(KIND_CLUSTER)" || echo "not running"
	@echo ""
	@echo "=== LocalStack ==="
	@docker compose -f $(COMPOSE_FILE) ps --format "table {{.Name}}\t{{.Status}}" 2>/dev/null || echo "not running"
	@echo ""
	@echo "=== Ingress ==="
	@kubectl get pods -n ingress-nginx --no-headers 2>/dev/null || echo "not deployed"
	@echo ""
	@echo "=== ArgoCD ==="
	@kubectl get pods -n argocd --no-headers 2>/dev/null || echo "not deployed"
	@echo ""
	@echo "=== ESO ==="
	@kubectl get pods -n external-secrets --no-headers 2>/dev/null || echo "not deployed"
	@echo ""
	@echo "=== MetricGuard Apps ==="
	@kubectl get pods -n metricguard --no-headers 2>/dev/null || echo "no pods"

.PHONY: clean-cluster
clean-cluster: ## Nuclear reset: delete cluster, registry, and LocalStack volumes
	@echo "Cleaning up all local infrastructure..."
	@kind delete cluster --name $(KIND_CLUSTER) 2>/dev/null || true
	@docker rm -f metricguard-registry 2>/dev/null || true
	@docker compose -f $(COMPOSE_FILE) down -v 2>/dev/null || true
	@docker network rm kind 2>/dev/null || true
	@echo "Clean. Run 'make local-up' to start fresh."

.PHONY: teardown
teardown: local-down ## Alias for local-down
