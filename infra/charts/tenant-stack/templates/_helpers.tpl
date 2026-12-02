{{/* Labels shared by every object of the tenant. */}}
{{- define "ts.labels" -}}
oop.io/tenant: {{ .Values.tenant | quote }}
app.kubernetes.io/part-of: oop-tenant
{{- end -}}

{{/* Pod settings required by Pod Security "restricted". */}}
{{- define "ts.podSecurity" -}}
securityContext:
  runAsNonRoot: true
  runAsUser: {{ .uid | default 1000 }}
  runAsGroup: {{ .gid | default 1000 }}
  fsGroup: {{ .gid | default 1000 }}
  seccompProfile: {type: RuntimeDefault}
automountServiceAccountToken: false
{{- end -}}

{{- define "ts.containerSecurity" -}}
securityContext:
  allowPrivilegeEscalation: false
  capabilities: {drop: [ALL]}
{{- end -}}

{{/* Volume size: the retention size limit plus 30% headroom, in Mi. */}}
{{- define "ts.volume" -}}
{{- $mi := div (add (mul . 13) 10485759) (mul 10 1048576) -}}
{{ max $mi 256 }}Mi
{{- end -}}
