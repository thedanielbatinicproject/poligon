#!/usr/bin/env bash
# The only thing the GitHub deploy key may run. In the deploy user's ~/.ssh/authorized_keys:
#
#   command="<POLIGON_HOME>/bin/ssh-entry.sh",restrict ssh-ed25519 AAAA… github-deploy
#
# "restrict" turns off port forwarding, agent forwarding and the terminal; "command" ignores
# whatever the client asked to run and calls this script, which reads it from
# SSH_ORIGINAL_COMMAND and accepts nothing but "deploy <40-character commit>".
set -euo pipefail

read -r action sha extra <<<"${SSH_ORIGINAL_COMMAND:-}" || true
if [[ "${action:-}" == "deploy" && "${sha:-}" =~ ^[0-9a-f]{40}$ && -z "${extra:-}" ]]; then
  exec "$(dirname "$(readlink -f "$0")")/deploy.sh" "$sha"
fi
echo "Dopušteno je samo: deploy <commit sha>" >&2
exit 2
