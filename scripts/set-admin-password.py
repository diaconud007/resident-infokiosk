#!/usr/bin/env python3
"""Create or replace PM55 InfoKiosk administrator credentials."""
from pathlib import Path
import getpass, json, os, secrets
from argon2.low_level import hash_secret_raw, Type as Argon2Type

DATA_DIR = Path(os.environ.get("PM55_DATA_DIR", str(Path.home() / ".local/share/pm55-infokiosk/data")))
AUTH_FILE = DATA_DIR / "admin-auth.json"

username = input("Username Admin [admin]: ").strip() or "admin"
if len(username) > 64:
    raise SystemExit("Username-ul nu poate depăși 64 de caractere.")
while True:
    password = getpass.getpass("Parolă Admin (minimum 12 caractere): ")
    confirm = getpass.getpass("Confirmă parola: ")
    if len(password) < 12:
        print("Parola trebuie să aibă cel puțin 12 caractere.")
    elif password != confirm:
        print("Parolele nu coincid.")
    else:
        break
salt = secrets.token_bytes(16)
derived = hash_secret_raw(password.encode(), salt, time_cost=3, memory_cost=65536, parallelism=2, hash_len=32, type=Argon2Type.ID)
DATA_DIR.mkdir(parents=True, exist_ok=True)
tmp = AUTH_FILE.with_suffix(".json.tmp")
tmp.write_text(json.dumps({"username": username, "salt": salt.hex(), "hash": derived.hex()}), encoding="utf-8")
os.chmod(tmp, 0o600)
tmp.replace(AUTH_FILE)
print(f"Credentialele Admin au fost salvate în {AUTH_FILE}")
print("Repornește serviciul pm55-magicfm.service pentru a aplica modificarea.")
