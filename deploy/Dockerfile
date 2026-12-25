# Nothing but the program: it is linked statically and has the website in it. scripts/image.sh builds
# it and hands over the folder. Runs with a read-only file system, without any volume.
FROM scratch
COPY soulpanel-service /soulpanel-service
USER 65532:65532
EXPOSE 8080
ENTRYPOINT ["/soulpanel-service"]
