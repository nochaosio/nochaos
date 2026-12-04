# Tenant Grafana: datasource plugins baked in, and a database that already
# went through every migration, so a new tenant's Grafana starts in seconds
# instead of about a minute (tenant pods have no internet egress).
FROM grafana/grafana:13.3.2
USER root
RUN mkdir -p /var/lib/grafana-plugins \
 && grafana cli --pluginsDir /var/lib/grafana-plugins plugins install victoriametrics-logs-datasource \
 && grafana cli --pluginsDir /var/lib/grafana-plugins plugins install grafana-clickhouse-datasource \
 && mkdir -p /usr/share/grafana-seed \
 && chown -R 472:0 /var/lib/grafana-plugins /usr/share/grafana-seed && chmod -R g=u /var/lib/grafana-plugins
ENV GF_PATHS_PLUGINS=/var/lib/grafana-plugins \
    GF_PLUGINS_PREINSTALL_DISABLED=true \
    GF_ANALYTICS_REPORTING_ENABLED=false \
    GF_ANALYTICS_CHECK_FOR_UPDATES=false \
    GF_ANALYTICS_CHECK_FOR_PLUGIN_UPDATES=false
USER 472
# No built-in "admin" in the seed: the auth proxy maps users by login, so a
# server-admin account named admin must not exist.
RUN (GF_PATHS_DATA=/tmp/seed GF_SECURITY_DISABLE_INITIAL_ADMIN_CREATION=true grafana server --homepath /usr/share/grafana >/tmp/seed.log 2>&1 &) \
 && for i in $(seq 1 120); do wget -qO- http://127.0.0.1:3000/api/health >/dev/null 2>&1 && break; sleep 1; done \
 && pkill grafana; sleep 2 \
 && cp /tmp/seed/grafana.db /usr/share/grafana-seed/grafana.db \
 && rm -rf /tmp/seed /tmp/seed.log
