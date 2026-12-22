"""
Einmalig fuer eine ganz NEUE Seite: erzeugt den Datenschluessel und den Login des
Besitzers. Gibt es schon verschlossene Daten, passiert nichts - sie waeren danach
nicht mehr lesbar. Fuer einen neuen Schluessel im laufenden Betrieb: rotate_key.py

    python setup_encryption.py

Ergebnis:
  data/auth-config.json            darf oeffentlich sein (nur verschlossene Schluessel)
  DATA_ENCRYPTION_KEY in sync/.env GEHEIM; derselbe Wert gehoert als Secret ins Repo
Mitleser bekommen eigene Logins ueber "Hier anfragen" auf der Seite.
"""

import sys
from pathlib import Path

from dotenv import dotenv_values, set_key

import crypto_utils as cu
import login_config as lc
from add_owner_login import ask_name, ask_password, owner_entry

ENV_PATH = Path(__file__).parent / ".env"


def already_set_up() -> bool:
    return (lc.AUTH_CONFIG_PATH.exists()
            or any(lc.AUTH_CONFIG_PATH.parent.rglob("*.enc.json"))
            or bool(dotenv_values(ENV_PATH).get("DATA_ENCRYPTION_KEY")))


def main() -> int:
    if already_set_up():
        print("Hier ist schon alles eingerichtet - nichts geaendert.\n"
              "Neuer Login fuer dich: add_owner_login.py. Neuer Schluessel: rotate_key.py.")
        return 1
    name = ask_name()
    password = ask_password(name)
    dek = cu.generate_dek()
    ENV_PATH.touch(exist_ok=True)
    set_key(str(ENV_PATH), "DATA_ENCRYPTION_KEY", cu.b64(dek))        # erst sichern, dann benutzen
    lc.AUTH_CONFIG_PATH.parent.mkdir(parents=True, exist_ok=True)
    lc.save_config({
        "kdf": {"iterations": cu.LEGACY_ITERATIONS, "hash": "SHA-256"},
        "keyId": cu.key_id(dek),
        "users": {name: owner_entry(dek, name, password)},
    })
    print(f"\nFertig. Der Schluessel steht in {ENV_PATH} (nie weitergeben, nie committen).")
    print("Fuer den automatischen Sync alle Werte daraus als Secrets hinterlegen:")
    print("  gh secret set -f sync/.env")
    return 0


if __name__ == "__main__":
    sys.exit(main())
