"""
Wird von .github/workflows/save-overrides.yml aufgerufen, wenn im Browser
eine Einheit verschoben/abgehakt oder eine Tagesnotiz geschrieben wird.
Schreibt das vom Client bereits verschluesselte Payload (iv + ciphertext)
nach data/overrides.enc.json.

Schutz vor verlorenen Aenderungen: GitHub fuehrt zwei kurz nacheinander
gestartete Laeufe nicht garantiert in der richtigen Reihenfolge aus, und zwei
Geraete koennen gleichzeitig speichern. Jeder Stand traegt deshalb seine
Vorgeschichte (__rev.hist = iv-Kennungen der Staende, auf denen er aufbaut, siehe
js/store.js). Uebernommen wird nur, was auf dem aktuellen Stand aufbaut. Ein
abgelehnter Stand ist nicht verloren: die Seite liest den Server danach wieder,
fuehrt zusammen und sendet neu.

Im Protokoll stehen nur Zaehler/Zustaende, nie Inhalte (das Repo ist oeffentlich).
"""

import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).parent.parent
OUT_PATH = ROOT / "data" / "overrides.enc.json"


def _load_crypto():
    """(decrypt_json, unb64) oder None, wenn die Bibliothek fehlt."""
    try:
        from crypto_utils import decrypt_json, unb64
        return decrypt_json, unb64
    except Exception:  # noqa: BLE001 - z. B. pip gerade nicht erreichbar
        return None


def decide(payload, current_enc, dek_b64, crypto):
    """Entscheidet, ob das Payload geschrieben wird: (schreiben, Grund)."""
    if not dek_b64:
        return True, "ohne Pruefung (kein Schluessel)"
    if not crypto:                                          # Installation gescheitert: die Seite sendet gleich noch einmal
        raise ValueError("Die Bibliothek zum Entschluesseln fehlt - nicht gespeichert.")
    decrypt_json, unb64 = crypto
    dek = unb64(dek_b64)
    try:
        new = decrypt_json(dek, payload)
    except Exception:  # noqa: BLE001 - falscher Schluessel oder kaputte Daten
        raise ValueError("Payload laesst sich nicht entschluesseln - nicht gespeichert.")
    if not isinstance(new, dict):
        raise ValueError("Payload ist kein Objekt - nicht gespeichert.")
    if not current_enc:
        return True, "erster Stand"
    if current_enc.get("iv") == payload.get("iv"):
        return False, "ist schon der aktuelle Stand"
    try:
        cur = decrypt_json(dek, current_enc)
    except Exception:  # noqa: BLE001 - vorhandene Datei unlesbar: ein gueltiger neuer Stand ist besser
        return True, "vorhandene Datei war unlesbar"
    new_rev = new.get("__rev") or None
    cur_rev = (cur.get("__rev") if isinstance(cur, dict) else None) or None
    hist, on = (new_rev.get("hist"), new_rev.get("on")) if isinstance(new_rev, dict) else (None, None)
    # on = die Staende, auf denen er direkt aufbaut. hist reicht weiter zurueck: eine aus git wiederhergestellte aeltere Datei steht nur dort und bleibt.
    allowed = on if isinstance(on, list) else hist
    if isinstance(allowed, list) and current_enc.get("iv") in allowed:
        return True, "baut auf dem aktuellen Stand auf"
    if new_rev == cur_rev:
        return True, "Seite mit altem Speicher-Verfahren"
    return False, "baut nicht auf dem aktuellen Stand auf (die Seite fuehrt zusammen und sendet neu)"


def main():
    payload_raw = os.environ.get("OVERRIDES_PAYLOAD", "")
    try:
        payload = json.loads(payload_raw)
    except json.JSONDecodeError:
        print("Payload ist kein gueltiges JSON.")
        sys.exit(1)

    if not isinstance(payload, dict) or "iv" not in payload or "ciphertext" not in payload:
        print("Payload braucht 'iv' und 'ciphertext'.")
        sys.exit(1)

    current = None
    if OUT_PATH.exists():
        try:
            current = json.loads(OUT_PATH.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            current = None

    try:
        write, why = decide(payload, current, os.environ.get("DATA_ENCRYPTION_KEY", ""), _load_crypto())
    except ValueError as err:
        print(err)
        sys.exit(1)

    if not write:
        print(f"Nicht uebernommen: {why}.")
        return
    with open(OUT_PATH, "w", encoding="utf-8") as f:
        json.dump({"iv": payload["iv"], "ciphertext": payload["ciphertext"]}, f, indent=2, ensure_ascii=False)
    print(f"Overrides gespeichert ({why}).")


if __name__ == "__main__":
    main()
