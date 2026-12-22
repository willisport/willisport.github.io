"""
Blockiert einen Login: nimmt den Namen aus data/auth-config.json. Wird von
.github/workflows/revoke-login.yml aufgerufen ("Blockieren" im Logins-Tab).

Danach kann sich die Person nicht mehr anmelden, und offene Geraete werden beim
naechsten Laden abgemeldet. Einen neuen Schluessel macht rotate_key.py.

Der Login des Besitzers laesst sich so nicht entfernen (sonst sperrt er sich selbst aus).
"""

import os
import sys

import login_config as lc


def main() -> int:
    name = os.environ.get("REVOKE_USERNAME", "").strip().lower()
    if not lc.valid_name(name):
        print("REVOKE_USERNAME fehlt oder ist kein gueltiger Name.")
        return 1
    config = lc.load_config()
    if lc.is_owner(config, name):
        print("Der Login des Besitzers wird nicht entfernt.")
        return 1
    if not lc.get_user(config, name):
        print("Diesen Login gibt es nicht (nichts zu tun).")
        return 0
    del config["users"][name]
    lc.save_config(config)
    print("Login entfernt.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
