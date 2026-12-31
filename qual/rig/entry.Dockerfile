# The tools that .github/workflows/test.yml installs for the API tests.
FROM rust:1.92-slim-bookworm
COPY --from=ghcr.io/astral-sh/uv:python3.13-bookworm-slim /usr/local/bin/uv /usr/local/bin/uv
RUN rustup component add clippy rustfmt && uv python install 3.13
