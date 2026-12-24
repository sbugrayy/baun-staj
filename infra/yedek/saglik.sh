#!/usr/bin/env bash
# Docker sağlık denetimi: son 26 saatte tamamlanmış yedek yoksa servis "unhealthy" görünür.
[[ -n $(find "${YEDEK_DIR:-/yedekler}" -mindepth 2 -maxdepth 2 -name SHA256SUMS -mmin -1560 -print -quit) ]]
