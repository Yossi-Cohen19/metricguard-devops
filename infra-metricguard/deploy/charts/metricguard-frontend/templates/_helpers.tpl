{{- define "metricguard-frontend.labels" -}}
app.kubernetes.io/name: {{ .Chart.Name }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ .Chart.Name }}-{{ .Chart.Version }}
{{- end }}

{{- define "metricguard-frontend.selectorLabels" -}}
app.kubernetes.io/name: {{ .Chart.Name }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{- define "metricguard-frontend.fullname" -}}
{{ .Release.Name }}-{{ .Chart.Name }}
{{- end }}

{{/*
Production fail-closed validation (Sprint F / audit A37-002). Errors out of
`helm template` when the production ingress still carries the ACM cert
placeholder. Only enforced when environment == "production".
*/}}
{{- define "metricguard-frontend.validateProduction" -}}
{{- if eq .Values.environment "production" -}}
{{- $cert := index .Values.ingress.annotations "alb.ingress.kubernetes.io/certificate-arn" -}}
{{- if or (not $cert) (eq $cert "REPLACE_WITH_ACM_CERT_ARN") -}}
{{- fail "metricguard-frontend: production ingress requires a real ACM certificate ARN. Replace REPLACE_WITH_ACM_CERT_ARN in values-production.yaml or pass --set-string ingress.annotations.\"alb\\.ingress\\.kubernetes\\.io/certificate-arn\"=arn:aws:acm:...:certificate/..." -}}
{{- end -}}
{{- end -}}
{{- end -}}
