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
Production fail-closed validation (Sprint F / audit A37-002, A37-004).
Rendered (via `include` in deployment.yaml) so `helm template` errors out
instead of emitting an undeployable manifest when production placeholders or
required secrets are missing. Only enforced when environment == "production".
*/}}
{{- define "metricguard-api.validateProduction" -}}
{{- if eq .Values.environment "production" -}}
{{- $cert := index .Values.ingress.annotations "alb.ingress.kubernetes.io/certificate-arn" -}}
{{- if or (not $cert) (eq $cert "REPLACE_WITH_ACM_CERT_ARN") -}}
{{- fail "metricguard-api: production ingress requires a real ACM certificate ARN. Replace REPLACE_WITH_ACM_CERT_ARN in values-production.yaml or pass --set-string ingress.annotations.\"alb\\.ingress\\.kubernetes\\.io/certificate-arn\"=arn:aws:acm:...:certificate/..." -}}
{{- end -}}
{{- if not .Values.db.passwordSecretKey -}}
{{- fail "metricguard-api: production requires db.passwordSecretKey (the RDS MasterUserSecret SecretArn from `aws rds describe-db-instances`). Leaving it empty silently falls back to the non-rotating app-managed secret." -}}
{{- end -}}
{{- if not .Values.requireSecrets -}}
{{- fail "metricguard-api: production requires requireSecrets=true so MG_JWT_PRIVATE_KEY_PEM, MG_CRYPTO_DEK and MG_DB_APP_* are mandatory (optional:false) and the pod fails to start if absent." -}}
{{- end -}}
{{- end -}}
{{- end -}}
