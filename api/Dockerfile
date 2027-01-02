# syntax=docker/dockerfile:1

FROM rust:1.92-slim-bookworm AS builder

WORKDIR /app
RUN mkdir /journal && chown 65532:65532 /journal

COPY Cargo.toml Cargo.lock ./
COPY migrations ./migrations
COPY src ./src
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/app/target \
    cargo build --release --locked && cp target/release/praxis-api /praxis-api


FROM gcr.io/distroless/cc-debian12:nonroot AS runner

COPY --from=builder /praxis-api /praxis-api
COPY --from=builder --chown=65532:65532 /journal /var/lib/praxis
ENV PRAXIS_JOURNAL_DIR=/var/lib/praxis
# Each password check needs 19 MB. Return blocks above 1 MB to the system, because glibc would keep them.
ENV MALLOC_MMAP_THRESHOLD_=1048576

ENV PRAXIS_API_ADDRESS=0.0.0.0:8000

EXPOSE 8000

HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
    CMD ["/praxis-api", "live"]

CMD ["/praxis-api"]
