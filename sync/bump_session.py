"""
Meldet einen Login auf allen Geraeten ab. Wird von .github/workflows/logout-login.yml
aufgerufen ("Ueberall abmelden" im Logins-Tab). Erhoeht sessionVersion in
data/auth-config.json - dadurch verwirft die App beim naechsten Laden die
gespeicherte Sitzung und verlangt eine neue Anmeldung. Das Passwort gilt weiter.
"""

import os
import sys

import login_config as lc


def main() -> int:
    name = os.environ.get("LOGOUT_USERNAME", "").strip().lower()
    if not lc.valid_name(name):
        print("LOGOUT_USERNAME fehlt oder ist kein gueltiger Name.")
        return 1
    config = lc.load_config()
    entry = lc.get_user(config, name)
    if not entry:
        print("Diesen Login gibt es nicht (nichts zu tun).")
        return 0
    entry["sessionVersion"] = int(entry.get("sessionVersion") or 0) + 1
    lc.save_config(config)
    print("Abgemeldet: alle Geraete muessen sich neu anmelden.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
