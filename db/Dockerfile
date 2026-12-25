# syntax=docker/dockerfile:1

FROM timescale/timescaledb-ha:pg17

USER root
COPY entrypoint.sh /usr/local/bin/db-entrypoint.sh
RUN sed -i 's/\r$//' /usr/local/bin/db-entrypoint.sh && \
    chmod 755 /usr/local/bin/db-entrypoint.sh
USER postgres

ENTRYPOINT ["/usr/local/bin/db-entrypoint.sh"]
CMD ["postgres"]
