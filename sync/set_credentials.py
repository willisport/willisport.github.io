"""
Traegt Garmin- und Renpho-Zugangsdaten interaktiv in sync/.env ein.
Passwoerter werden beim Tippen nicht angezeigt (wie bei einem normalen Login).

Aufruf:
    python set_credentials.py
"""

import os
from getpass import getpass

from dotenv import dotenv_values, set_key

ENV_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env")

FIELDS = (
    ("Garmin", (("  E-Mail", "GARMIN_EMAIL", False), ("  Passwort", "GARMIN_PASSWORD", True))),
    ("Renpho", (("  E-Mail", "RENPHO_EMAIL", False), ("  Passwort", "RENPHO_PASSWORD", True))),
)


def ask(label, current, secret=False):
    """Neuer Wert oder None = nichts eingegeben."""
    prompt = f"{label}{' (leer lassen = unveraendert)' if current else ''}: "
    value = getpass(prompt) if secret else input(prompt)
    return value.strip() or None


def main():
    if not os.path.exists(ENV_PATH):
        open(ENV_PATH, "w").close()
    current = dotenv_values(ENV_PATH)
    changed = {}
    for title, fields in FIELDS:
        print(f"{title}:")
        for label, key, secret in fields:
            value = ask(label, current.get(key), secret)
            if value is not None:
                changed[key] = value
    for key, value in changed.items():                      # nur Neues schreiben, alles andere bleibt wie es ist
        set_key(ENV_PATH, key, value)
    print(f"\n{'Gespeichert in ' + ENV_PATH if changed else 'Nichts geaendert.'}")
    print("Jetzt testen mit: python sync.py")


if __name__ == "__main__":
    main()
