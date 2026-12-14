# The IDX assistant's gateway image: OpenClaw's official image plus what our skills need.
# OpenClaw's image already has Node 24 and Python 3; this adds:
#   python3-venv     so setup can create each Python skill's venv
#   rsync, netcat    used by scripts/deploy.sh and scripts/check.sh inside the container
ARG OPENCLAW_IMAGE=ghcr.io/openclaw/openclaw:latest
FROM ${OPENCLAW_IMAGE}

USER root
RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends python3-venv rsync netcat-openbsd \
 && rm -rf /var/lib/apt/lists/*

# Back to OpenClaw's non-root user
USER node
