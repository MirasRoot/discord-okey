# syntax=docker/dockerfile:1
# Rust sunucu: derleme imajda, calisma distroless nonroot (kabuk yok)
# aws-lc-rs (C) yeni glibc sembolleri (__isoc23_*, GLIBC_2.38) cekiyor: derleme ve calisma ayni Debian 12 tabaninda olmali
FROM rust:1-slim-bookworm AS build
WORKDIR /src
COPY okey-kural ./okey-kural
COPY blackjack-kural ./blackjack-kural
COPY tavla-kural ./tavla-kural
COPY server-rs ./server-rs
WORKDIR /src/server-rs
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,id=server-target-bookworm,target=/src/server-rs/target \
    cargo build --release --locked \
 && cp target/release/kahvehane-server /kahvehane-server

FROM gcr.io/distroless/cc-debian12:nonroot
COPY --from=build /kahvehane-server /kahvehane-server
USER nonroot
EXPOSE 3001
ENTRYPOINT ["/kahvehane-server"]
