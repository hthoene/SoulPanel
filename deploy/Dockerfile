# Nothing but the program: it is linked statically and has the website in it. scripts/image.sh builds
# it for each architecture and hands over the folder. Runs with a read-only file system, without any
# volume.
FROM scratch
ARG TARGETARCH
ARG VERSION
ARG REVISION
LABEL org.opencontainers.image.title="SoulPanel" \
      org.opencontainers.image.source="https://github.com/hthoene/SoulPanel" \
      org.opencontainers.image.licenses="Apache-2.0" \
      org.opencontainers.image.version="$VERSION" \
      org.opencontainers.image.revision="$REVISION"
COPY soulpanel-service-$TARGETARCH /soulpanel-service
USER 65532:65532
EXPOSE 8080
ENTRYPOINT ["/soulpanel-service"]
