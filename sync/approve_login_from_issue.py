"""
Schaltet eine Login-Anfrage frei. Wird von .github/workflows/approve-login.yml
aufgerufen, wenn der Besitzer eine Anfrage (GitHub-Issue "login-request") mit
dem Label "genehmigt" versieht - meist ueber den Logins-Tab der Website.

In der Anfrage stehen nur der Name und ein oeffentlicher Schluessel, den der
Browser aus Name + Passwort gerechnet hat (js/signup.js). Damit wird der
Datenschluessel verschlossen; oeffnen kann ihn nur, wer das Passwort kennt.

Angenommen wird eine Anfrage nur, wenn
  - genau ein Name (2-24 Zeichen: a-z, 0-9, - und _) und genau ein Schluessel
    (64 Hex-Zeichen) im Text stehen - dieselben Regeln wie im Logins-Tab, damit
    genau das freigeschaltet wird, was dort zu sehen war,
  - der Name nicht dem Besitzer gehoert und nicht gesperrt ist,
  - es den Namen noch nicht gibt. Zum Ersetzen vorher den alten Login blockieren
    oder dem Issue zusaetzlich das Label "ersetzen" geben.
Die Rolle ist immer "viewer" (nur lesen).

Umgebung: ISSUE_BODY, DATA_ENCRYPTION_KEY, ALLOW_REPLACE ("true" = Label "ersetzen").
Fuer den Workflow steht das Ergebnis in GITHUB_OUTPUT:
  ergebnis=ok | ungueltig | gesperrt | vergeben | schluessel
"""

import os
import re
import sys

import crypto_utils as cu
import login_config as lc

# Leerraum bewusst ausgeschrieben: \s bedeutet in Python und JavaScript nicht genau dasselbe
_WS = r"[ \t\r\n\f\v]"
_FLAGS = re.IGNORECASE | re.ASCII


class RequestRefused(Exception):
    """Anfrage wird nicht freigeschaltet. code = Kurzwort fuer den Workflow, Text = Erklaerung (ohne Inhalte der Anfrage)."""

    def __init__(self, code: str, text: str):
        super().__init__(text)
        self.code = code


def parse_request(body: str) -> tuple:
    """(Name, oeffentlicher Schluessel) aus dem Text der Anfrage. Alles Mehrdeutige wird abgelehnt."""
    body = body or ""
    names = {n.lower() for n in re.findall(rf"Benutzername:{_WS}*([^ \t\r\n\f\v]+)", body, _FLAGS)}
    keys = {w.lower() for w in re.findall(r"[0-9A-Za-z]+", body) if re.fullmatch(r"[0-9a-fA-F]{64}", w)}
    if len(names) != 1 or len(keys) != 1:
        raise RequestRefused("ungueltig", "In der Anfrage muessen genau ein Name und genau ein Schluessel stehen.")
    name, public_key = names.pop(), keys.pop()
    if not lc.valid_name(name):
        raise RequestRefused("ungueltig", "Name nicht erlaubt (2-24 Zeichen: a-z, 0-9, - und _).")
    if not re.search(rf"Credential[^:]*:{_WS}*{public_key}", body, _FLAGS):
        raise RequestRefused("ungueltig", "Der Schluessel steht nicht an der erwarteten Stelle.")
    return name, public_key


def approve(config: dict, name: str, public_key: str, dek: bytes, allow_replace: bool = False) -> bool:
    """Traegt den Login ein. Rueckgabe False = war genau so schon freigeschaltet."""
    if name in lc.RESERVED_NAMES or lc.is_owner(config, name):
        raise RequestRefused("gesperrt", "Dieser Name ist gesperrt.")
    if config.get("keyId") and config["keyId"] != cu.key_id(dek):
        raise RequestRefused("schluessel", "DATA_ENCRYPTION_KEY passt nicht zu data/auth-config.json (alter Schluessel?).")
    entry = lc.get_user(config, name)
    if entry and entry.get("v") == 2 and entry.get("pub") == public_key:
        return False
    if entry and not allow_replace:
        raise RequestRefused("vergeben", "Diesen Namen gibt es schon.")
    try:
        sealed = cu.seal_for_login(dek, public_key)
    except ValueError:
        raise RequestRefused("ungueltig", "Das ist kein brauchbarer Schluessel.") from None
    config.setdefault("users", {})[name] = {**sealed, "role": "viewer", "sessionVersion": lc.new_session_version()}
    return True


def report(code: str) -> None:
    out = os.environ.get("GITHUB_OUTPUT")
    if out:
        with open(out, "a", encoding="utf-8") as f:
            f.write(f"ergebnis={code}\n")


def main() -> int:
    dek_b64 = os.environ.get("DATA_ENCRYPTION_KEY")
    if not dek_b64:
        print("DATA_ENCRYPTION_KEY fehlt.")
        report("schluessel")
        return 1
    try:
        name, public_key = parse_request(os.environ.get("ISSUE_BODY", ""))
        config = lc.load_config()
        changed = approve(config, name, public_key, cu.unb64(dek_b64), os.environ.get("ALLOW_REPLACE", "").strip().lower() == "true")
    except RequestRefused as refused:
        print(f"Nicht freigeschaltet: {refused}")
        report(refused.code)
        return 1
    if changed:
        lc.save_config(config)
        print(f"Freigeschaltet (nur lesen). Vergleichs-Code: {cu.login_code(name, public_key)}")
    else:
        print("War schon freigeschaltet.")
    report("ok")
    return 0


if __name__ == "__main__":
    sys.exit(main())
