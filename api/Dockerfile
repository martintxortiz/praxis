# syntax=docker/dockerfile:1

FROM rust:1.92-slim-bookworm AS builder

WORKDIR /app

COPY Cargo.toml Cargo.lock ./
COPY migrations ./migrations
COPY src ./src
# The caches keep the compiled dependencies, so a change of the API only compiles the API again.
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/app/target \
    cargo build --release --locked && cp target/release/praxis-api /praxis-api


# Has no shell and no other programs, and runs as a user without rights.
FROM gcr.io/distroless/cc-debian12:nonroot AS runner

COPY --from=builder /praxis-api /praxis-api

ENV PRAXIS_API_ADDRESS=0.0.0.0:8000

EXPOSE 8000

HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
    CMD ["/praxis-api", "health"]

CMD ["/praxis-api"]
