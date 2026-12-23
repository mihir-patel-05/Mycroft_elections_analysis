# Nightly logical backup of the main database (issue #190). The major version must be at least the
# source server's (Railway's postgres-ssl:18), or pg_dump refuses to run.
# Pinned by digest; Dependabot proposes newer ones. The tools below come from the Debian release, at its current
# security level.
FROM postgres:18-bookworm@sha256:d010eedf02d9fddccef1645e12d6ea4154b2b412606e130bc2149740613fcbc0
RUN apt-get update \
 && apt-get install -y --no-install-recommends age awscli ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*
COPY backup.sh /usr/local/bin/db-backup
COPY expired-backups.sh /usr/local/bin/expired-backups
# Nothing here needs root, and Postgres refuses to run as root for the restore check.
USER postgres
# Not a server: run the backup once and exit (Railway runs it as a cron service).
ENTRYPOINT []
CMD ["/usr/local/bin/db-backup"]
