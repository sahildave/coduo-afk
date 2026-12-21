#!/usr/bin/env bash
set -euo pipefail

apt-get update
apt-get install -y bubblewrap socat lsof
bwrap --version
socat -V > /dev/null
command -v lsof
echo "cloud-setup: bubblewrap, socat and lsof are installed."
