FROM oven/bun:1.3.14
# The bun image is rebuilt only with each Bun release; Debian's security updates (perl, util-linux, apt, OpenSSL...)
# come from upgrading here instead.
RUN apt-get update && apt-get -y upgrade && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY computer-controller/src computer-controller/src
COPY templates/default/security/chromium-seccomp.json templates/default/security/chromium-seccomp.json
# Docker-socket access is root-equivalent. This narrow service has no .local
# mount, provider credentials, browser entrypoint, or product-agent tools.
USER root
EXPOSE 3101
CMD ["bun", "computer-controller/src/server.ts"]
