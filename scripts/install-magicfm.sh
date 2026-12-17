#!/usr/bin/env bash
set -euo pipefail

if [[ "${EUID}" -eq 0 ]]; then
  echo "Rulează scriptul fără sudo, din sesiunea utilizatorului Ubuntu (audio desktop)."
  exit 1
fi

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
INSTALL_DIR="${HOME}/.local/share/pm55-infokiosk"
UNIT_DIR="${HOME}/.config/systemd/user"

echo "[1/4] Instalez mpv..."
sudo apt-get update
sudo apt-get install -y mpv python3 python3-argon2

echo "[2/4] Instalez serviciul Magic FM..."
mkdir -p "${INSTALL_DIR}" "${UNIT_DIR}"
install -m 755 "${PROJECT_DIR}/host-service/magicfm-control.py" "${INSTALL_DIR}/magicfm-control.py"
install -m 644 "${PROJECT_DIR}/scripts/systemd/pm55-magicfm.service" "${UNIT_DIR}/pm55-magicfm.service"

echo "[3/4] Activez serviciul în sesiunea utilizatorului..."
systemctl --user daemon-reload
systemctl --user enable --now pm55-magicfm.service
systemctl --user restart pm55-magicfm.service

echo "[4/4] Verific statusul..."
sleep 2
systemctl --user --no-pager --full status pm55-magicfm.service || true
curl -fsS http://127.0.0.1:8765/status || true
echo
echo "Instalare terminată. Deschide http://localhost:8080/admin și folosește butonul MagicFM."
