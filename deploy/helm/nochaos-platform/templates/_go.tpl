{{/*
A Deployment (and its Service when port is set) of one Go binary of the
services image: (dict "ctx" $ "name" "api" "binary" "api" "port" 8080
"probe" "/readyz" "values" .Values.api "env" (include ...)).
*/}}
{{/* What the generated Secret depends on (templates/secrets.yaml). */}}
{{- define "platform.secretsChecksum" -}}
{{- dict "secrets" .Values.secrets "externalS3" .Values.externalS3 "externalRedis" .Values.externalRedis "garage" .Values.garage.enabled "redis" .Values.redis.enabled | toJson | sha256sum | trunc 16 -}}
{{- end -}}

{{- define "platform.goWorkload" -}}
{{- $ := .ctx -}}
{{- if .port }}
{{ include "platform.service" . }}
---
{{- end }}
apiVersion: apps/v1
kind: Deployment
metadata:
  name: {{ include "platform.name" . }}
  labels: {{- include "platform.labels" . | nindent 4 }}
spec:
  replicas: {{ .values.replicas }}
  selector:
    matchLabels: {{- include "platform.selector" . | nindent 6 }}
  {{- if .port }}
  strategy: {type: RollingUpdate, rollingUpdate: {maxUnavailable: 0, maxSurge: 1}}
  {{- end }}
  template:
    metadata:
      labels: {{- include "platform.podLabels" . | nindent 8 }}
      annotations:
        {{- /* The inputs of the Secret, not its rendering: generated values are
        random on every render and kept from the live Secret after the
        install, so hashing the rendering differed between the install and the
        first upgrade and restarted every Go workload for nothing. Only what
        the user sets can change the Secret. */}}
        checksum/secrets: {{ include "platform.secretsChecksum" $ }}
    spec:
      {{- include "platform.goPod" $ | nindent 6 }}
      {{- with .sysctls }}
      securityContext:
        runAsNonRoot: true
        runAsUser: 65532
        runAsGroup: 65532
        seccompProfile: {type: RuntimeDefault}
        sysctls: {{- toYaml . | nindent 10 }}
      {{- end }}
      {{- if $.Values.postgresql.enabled }}
      # Wait for the built-in PostgreSQL instead of crash-looping into
      # Kubernetes' back-off on a fresh install.
      initContainers:
        - name: wait-postgres
          image: {{ include "platform.image" (dict "ctx" $ "img" $.Values.postgresql.image) }}
          imagePullPolicy: IfNotPresent
          command: [sh, -c, 'until pg_isready -q -h {{ include "platform.prefix" $ }}-postgres -p 5432; do sleep 2; done']
          resources: {requests: {cpu: 10m, memory: 16Mi}, limits: {memory: 64Mi}}
          securityContext: {runAsNonRoot: true, runAsUser: 70, allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: {drop: [ALL]}}
      {{- end }}
      containers:
        - name: {{ .name }}
          image: {{ include "platform.servicesImage" $ }}
          imagePullPolicy: {{ $.Values.image.pullPolicy }}
          command: [/usr/local/bin/{{ .binary }}]
          env:
            {{- .env | nindent 12 }}
            {{- with .values.extraEnv }}
            {{- toYaml . | nindent 12 }}
            {{- end }}
          {{- if .probePort }}
          ports: [{name: http, containerPort: {{ .probePort }}}]
          readinessProbe: {httpGet: {path: {{ .probe }}, port: {{ .probePort }}}, periodSeconds: 5}
          livenessProbe: {httpGet: {path: /healthz, port: {{ .probePort }}}, periodSeconds: 20, failureThreshold: 6}
          {{- end }}
          {{- if .port }}
          lifecycle: {preStop: {sleep: {seconds: 5}}}
          {{- end }}
          resources: {{- toYaml .values.resources | nindent 12 }}
          {{- include "platform.goContainerSecurity" . | nindent 10 }}
{{- end -}}
