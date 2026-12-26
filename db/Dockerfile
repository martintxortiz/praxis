# syntax=docker/dockerfile:1

FROM timescale/timescaledb-ha:pg17

USER root
COPY entrypoint.sh /usr/local/bin/db-entrypoint.sh
COPY backup.sh /usr/local/bin/db-backup.sh
# A new volume takes over the owner of the directory it is mounted on.
RUN sed -i 's/\r$//' /usr/local/bin/db-entrypoint.sh /usr/local/bin/db-backup.sh && \
    chmod 755 /usr/local/bin/db-entrypoint.sh /usr/local/bin/db-backup.sh && \
    install -d -o postgres /backups
USER postgres

ENTRYPOINT ["/usr/local/bin/db-entrypoint.sh"]
CMD ["postgres"]
