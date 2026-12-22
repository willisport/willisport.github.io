"""
Gemeinsame Helfer fuer data/auth-config.json (Logins).

Absichtlich nur Standardbibliothek: die kleinen Workflows (Abmelden, Blockieren)
muessen dafuer nichts installieren.
"""

import json
import os
import re
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
AUTH_CONFIG_PATH = ROOT / "data" / "auth-config.json"

NAME_RE = re.compile(r"[a-z0-9_-]{2,24}")
RESERVED_NAMES = ("admin", "owner", "besitzer", "viewer", "constructor", "__proto__")      # gleiche Liste in js/signup.js


def valid_name(name) -> bool:
    return isinstance(name, str) and bool(NAME_RE.fullmatch(name))


def load_config(path=None) -> dict:
    return json.loads(Path(path or AUTH_CONFIG_PATH).read_text(encoding="utf-8"))


def save_config(config: dict, path=None) -> None:
    """Erst daneben schreiben, dann tauschen: die Datei ist nie halb fertig."""
    path = Path(path or AUTH_CONFIG_PATH)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(config, indent=2, ensure_ascii=False), encoding="utf-8", newline="\n")
    os.replace(tmp, path)


def get_user(config: dict, name: str):
    return (config.get("users") or {}).get(name)


def is_owner(config: dict, name: str) -> bool:
    return (get_user(config, name) or {}).get("role") == "owner"


def password_problem(name: str, password: str) -> str:
    """Leer = gut genug. Gleiche Regeln wie im Browser (loginPasswordProblem in js/signup.js): die verschlossenen
    Schluessel sind oeffentlich, deshalb muss das Passwort lang genug sein, dass Raten sich nicht lohnt."""
    if password != password.strip():
        return "Am Anfang oder Ende vom Passwort steht ein Leerzeichen."
    if len(password) < 12:
        return "Das Passwort braucht mindestens 12 Zeichen."
    if not re.search(r"[A-Za-z]", password) or not re.search(r"[0-9]", password):
        return "Das Passwort braucht Buchstaben und mindestens eine Zahl."
    if re.match(r"0123456789|1234567890|9876543210", password):
        return "Dieses Passwort ist zu leicht zu erraten."
    if name in password.lower():
        return "Der Name darf nicht im Passwort vorkommen."
    return ""


def new_session_version() -> int:
    """Jeder neue Eintrag bekommt eine eigene Nummer. So passt eine alte, irgendwo gespeicherte Sitzung nie zu einem
    spaeter neu angelegten Login mit demselben Namen."""
    return int(time.time())
