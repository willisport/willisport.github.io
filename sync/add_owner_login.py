"""
Legt einen Login fuer den Besitzer an (darf alles aendern). Name und Passwort
werden abgefragt - so stehen sie weder im Befehl noch im Verlauf der Konsole.
Gespeichert wird nur der oeffentliche Schluessel, das Passwort nirgends.

    python add_owner_login.py
    python add_owner_login.py --replace     vorhandenen Login mit diesem Namen ersetzen

Danach data/auth-config.json committen und pushen.
"""

import os
import sys
from getpass import getpass
from pathlib import Path

from dotenv import load_dotenv

import crypto_utils as cu
import login_config as lc

load_dotenv(Path(__file__).parent / ".env")


def ask_name() -> str:
    name = input("Name (2-24 Zeichen: a-z, 0-9, - und _): ").strip().lower()
    if not lc.valid_name(name):
        raise SystemExit("Dieser Name geht nicht.")
    return name


def ask_password(name: str) -> str:
    password = getpass("Passwort (mindestens 12 Zeichen): ")
    problem = lc.password_problem(name, password)
    if problem:
        raise SystemExit(problem)
    if getpass("Passwort wiederholen: ") != password:
        raise SystemExit("Die beiden Passwoerter sind nicht gleich.")
    return password


def owner_entry(dek: bytes, name: str, password: str) -> dict:
    return {**cu.seal_for_login(dek, cu.login_public_key(name, password)), "role": "owner", "sessionVersion": lc.new_session_version()}


def main(argv=None) -> int:
    argv = sys.argv[1:] if argv is None else argv
    if any(a != "--replace" for a in argv):                 # frueher standen hier Name und Passwort im Befehl
        print(__doc__)
        return 1
    dek_b64 = os.environ.get("DATA_ENCRYPTION_KEY")
    if not dek_b64:
        print("DATA_ENCRYPTION_KEY fehlt in sync/.env")
        return 1
    dek = cu.unb64(dek_b64)
    config = lc.load_config()
    if config.get("keyId") and config["keyId"] != cu.key_id(dek):
        print("Der Schluessel in sync/.env passt nicht zu data/auth-config.json (alter Schluessel?).")
        return 1
    name = ask_name()
    if lc.get_user(config, name) and "--replace" not in argv:
        print("Diesen Login gibt es schon. Zum Ersetzen: python add_owner_login.py --replace")
        return 1
    config.setdefault("users", {})[name] = owner_entry(dek, name, ask_password(name))
    lc.save_config(config)
    print("Login fuer den Besitzer gespeichert. Jetzt data/auth-config.json committen und pushen.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
