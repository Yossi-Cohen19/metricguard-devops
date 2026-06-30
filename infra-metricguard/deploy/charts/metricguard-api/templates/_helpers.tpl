{{/*
Common labels
*/}}
{{- define "metricguard-api.labels" -}}
app.kubernetes.io/name: {{ .Chart.Name }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ .Chart.Name }}-{{ .Chart.Version }}
{{- end }}

{{/*
Selector labels
*/}}
{{- define "metricguard-api.selectorLabels" -}}
app.kubernetes.io/name: {{ .Chart.Name }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{/*
Full name
*/}}
{{- define "metricguard-api.fullname" -}}
{{ .Release.Name }}-{{ .Chart.Name }}
{{- end }}

{{/*
Chart fail-closed validation (Sprint F / audit A37-002, A37-004).
Rendered (via `include` in deployment.yaml) so `helm template` errors out
instead of emitting an undeployable manifest. RLS consistency is enforced for
all environments; production placeholder/secret checks are enforced when
environment == "production".
*/}}
{{- define "metricguard-api.validateProduction" -}}
{{- if and .Values.rlsRequestRole.requireRLS (not .Values.rlsRequestRole.enabled) -}}
{{- fail "metricguard-api: rlsRequestRole.requireRLS=true requires rlsRequestRole.enabled=true so MG_REQUIRE_RLS cannot be rendered without MG_DB_APP_USER/PASSWORD." -}}
{{- end -}}
{{- if eq .Values.environment "production" -}}
{{- $cert := index .Values.ingress.annotations "alb.ingress.kubernetes.io/certificate-arn" -}}
{{- if or (not $cert) (eq $cert "REPLACE_WITH_ACM_CERT_ARN") -}}
{{- fail "metricguard-api: production ingress requires a real ACM certificate ARN. Replace REPLACE_WITH_ACM_CERT_ARN in values-production.yaml or pass --set-string ingress.annotations.\"alb\\.ingress\\.kubernetes\\.io/certificate-arn\"=arn:aws:acm:...:certificate/..." -}}
{{- end -}}
{{- if not .Values.db.passwordSecretKey -}}
{{- fail "metricguard-api: production requires db.passwordSecretKey (the RDS MasterUserSecret SecretArn from `aws rds describe-db-instances`). Leaving it empty silently falls back to the non-rotating app-managed secret." -}}
{{- end -}}
{{- if not .Values.requireSecrets -}}
{{- fail "metricguard-api: production requires requireSecrets=true so mandatory runtime secrets are rendered optional:false and the pod fails to start if absent." -}}
{{- end -}}
{{- if ne (.Values.runtimeEnv | default "dev") "production" -}}
{{- fail "metricguard-api: production requires runtimeEnv=production so MG_ENV enables non-dev startup gates." -}}
{{- end -}}
{{- $roleArn := index (.Values.serviceAccount.annotations | default dict) "eks.amazonaws.com/role-arn" -}}
{{- if or (not $roleArn) (contains "REPLACE_WITH" $roleArn) -}}
{{- fail "metricguard-api: production requires serviceAccount.annotations.\"eks.amazonaws.com/role-arn\" bound to the production API IRSA role (arn:aws:iam::<ACCOUNT>:role/metricguard-production-irsa-api). The ClusterSecretStore authenticates ESO + the API to Secrets Manager through this ServiceAccount; without it secret access fails even after OIDC is populated. Fill the production account id in values-production.yaml." -}}
{{- end -}}
{{- end -}}
{{- end -}}
