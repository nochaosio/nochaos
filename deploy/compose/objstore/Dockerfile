# make dev: the cluster's Garage (S3 for session recordings) as one
# container that lays itself out, creates the bucket and imports a fixed
# key, so nothing has to be bootstrapped by hand. The binary is the pinned
# image's; alpine only adds the shell the init needs.
FROM dxflrs/garage:v2.4.1 AS garage
FROM alpine:3.24
COPY --from=garage /garage /usr/local/bin/garage
COPY garage.toml /etc/garage.toml
COPY init.sh /init.sh
EXPOSE 3900 3903
# Root on purpose: make dev only, and existing objstore volumes are owned by
# root; a USER here would lock the data of every developer's volume.
# nosemgrep: dockerfile.security.missing-user-entrypoint.missing-user-entrypoint
ENTRYPOINT ["/bin/sh", "/init.sh"]
