# Word and Excel files as text for read_file (docs/agent-files.md#word-and-excel-files). One static program built from
# Go's standard library alone, on an empty image: no shell, no packages, nothing else to patch. For a security update,
# raise the Go version and its digest, and rebuild.
FROM golang:1.27.5-alpine@sha256:8a75a689dd0c842764e6df05ff6d8a06fd2c2824f3668352f747bef28e6b39fa AS build
WORKDIR /src
COPY go.mod *.go ./
ENV CGO_ENABLED=0 GOTOOLCHAIN=local GOFLAGS=-trimpath
RUN test -z "$(gofmt -l .)" && go vet ./... && go test ./... && go build -ldflags='-s -w' -o /office-converter .

FROM scratch
COPY --from=build /office-converter /office-converter
# An account nothing else on the machine uses.
USER 10340:10340
CMD ["/office-converter"]
