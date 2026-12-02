# syntax=docker/dockerfile:1
# Rust sunucu: derleme imajda, calisma distroless nonroot (kabuk yok)
FROM rust:1-slim AS build
WORKDIR /src
COPY okey-kural ./okey-kural
COPY blackjack-kural ./blackjack-kural
COPY tavla-kural ./tavla-kural
COPY server-rs ./server-rs
WORKDIR /src/server-rs
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/src/server-rs/target \
    cargo build --release --locked \
 && cp target/release/kahvehane-server /kahvehane-server

FROM gcr.io/distroless/cc-debian12:nonroot
COPY --from=build /kahvehane-server /kahvehane-server
USER nonroot
EXPOSE 3001
ENTRYPOINT ["/kahvehane-server"]
