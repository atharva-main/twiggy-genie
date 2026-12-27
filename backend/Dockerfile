# Multi-stage release build for Twiggy Genie Rust backend (built against Rust 1.100 / edition 2024).
FROM rust:1-slim-bookworm AS builder

WORKDIR /app
COPY Cargo.toml Cargo.lock ./
COPY src ./src

RUN cargo build --release --locked

FROM debian:bookworm-slim AS runtime

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --create-home --uid 10001 appuser

WORKDIR /app
COPY --from=builder /app/target/release/twiggy-backend /usr/local/bin/twiggy-backend

ENV BIND_ADDR=0.0.0.0:8080
ENV LOG_FORMAT=json
EXPOSE 8080

USER appuser
CMD ["twiggy-backend"]
