"""
Wechselt den Datenschluessel. Alle verschlossenen Dateien bekommen einen NEUEN
Schluessel, und in data/auth-config.json stehen danach nur noch der Besitzer und
die ausdruecklich genannten Logins. Alle anderen sind fuer alles Neue ausgesperrt.

    py rotate_key.py                                     nur zeigen (aendert nichts)
    py rotate_key.py --owner-code "ABCD EFGH"            zeigen und den Code pruefen
    py rotate_key.py --owner-code "ABCD EFGH" --apply    wirklich wechseln
             ... --keep name1 --keep name2                   diese Logins behalten
    py rotate_key.py --set-env <Ordner>                  den passenden Schluessel in sync/.env eintragen
    py rotate_key.py --check                             passt sync/.env zu allen Dateien und Logins?
    py rotate_key.py --rollback <Ordner>                 zurueck zum Stand davor

Vorher:
  1. Der Besitzer tippt im Logins-Tab unter "Neuen Schluessel vorbereiten" sein
     Passwort ein. Dabei landet nur sein oeffentlicher Schluessel in den Eingaben
     (__plan.ownerKey), und auf seinem Bildschirm steht ein Vergleichs-Code.
  2. Diesen Code vom Besitzer selbst geben lassen -> --owner-code. Er beweist, dass
     der hinterlegte Schluessel wirklich seiner ist. Deshalb zeigt dieses Werkzeug
     den erwarteten Code nie an.
  3. ALLE automatischen Laeufe auf GitHub anhalten - auch die ohne Schluessel, denn jeder, der zwischendurch
     etwas hochlaedt, laesst den eigenen Push scheitern. Dann den neuesten Stand holen (git pull).
Bricht der Wechsel mittendrin ab (Strom weg, Fenster zu), holt --rollback <Ordner> den alten Stand zurueck.

Schluessel und Sicherung liegen danach in einem Ordner AUSSERHALB des Repos. Dieses
Werkzeug schickt nichts ins Netz und zeigt nie einen Schluessel an.
"""

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
from datetime import datetime
from pathlib import Path

from cryptography.exceptions import InvalidTag
from dotenv import dotenv_values, set_key

import crypto_utils as cu
import login_config as lc

HEX64 = re.compile(r"[0-9a-f]{64}")


class Stop(Exception):
    """Klare Meldung statt Absturz; es wurde nichts veraendert (oder alles zurueckgesetzt)."""


# ---------- lesen ----------

def read_key(root: Path) -> bytes:
    value = dotenv_values(root / "sync" / ".env").get("DATA_ENCRYPTION_KEY") or os.environ.get("DATA_ENCRYPTION_KEY")
    if not value:
        raise Stop("DATA_ENCRYPTION_KEY fehlt (sync/.env).")
    key = cu.unb64(value)
    if len(key) != 32:
        raise Stop("DATA_ENCRYPTION_KEY hat die falsche Laenge.")
    return key


def candidates(root: Path) -> list:
    """Alles, was mit dem Datenschluessel verschlossen sein kann: data/** (auch data/outbox) und die lokale Waagen-Sitzung in sync/."""
    found = set((root / "data").rglob("*.json")) | set((root / "sync").glob("*.enc.json")) | set(root.glob("*.enc.json"))
    return sorted(p for p in found if p != root / "data" / "auth-config.json")


def collect(root: Path, key: bytes) -> tuple:
    """({Pfad: (Objekt, Inhalt)}, [unlesbare Pfade]). Verschlossen ist, was iv + ciphertext enthaelt - egal wie die Datei heisst."""
    sealed, unreadable = {}, []
    for path in candidates(root):
        rel = path.relative_to(root).as_posix()
        try:
            obj = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            obj = None
        if not (isinstance(obj, dict) and isinstance(obj.get("iv"), str) and isinstance(obj.get("ciphertext"), str)):
            if path.name.endswith(".enc.json"):
                unreadable.append(rel)
            continue
        try:
            sealed[rel] = (obj, cu.decrypt_bytes(key, obj))
        except (InvalidTag, ValueError):
            unreadable.append(rel)
    return sealed, unreadable


def plan_inputs(sealed: dict, key: bytes) -> dict:
    entry = sealed.get("data/overrides.enc.json")
    overrides = cu.decrypt_json(key, entry[0]) if entry else {}
    return (overrides or {}).get("__plan") or {}


# ---------- wer bleibt? ----------

def is_v2(entry) -> bool:
    return bool(entry) and entry.get("v") == 2 and bool(HEX64.fullmatch(str(entry.get("pub") or "")))


def find_owner(config: dict, inputs: dict, owner_code: str) -> tuple:
    """(Name, oeffentlicher Schluessel) des Besitzers."""
    if owner_code:
        stored = inputs.get("ownerKey") or {}
        name, public_key = stored.get("name"), str(stored.get("pub") or "")
        if not lc.valid_name(name) or not HEX64.fullmatch(public_key):
            raise Stop('Es ist noch nichts vorbereitet. Erst im Logins-Tab "Neuen Schluessel vorbereiten".')
        if cu.normalize_login_code(owner_code) != cu.login_code(name, public_key):
            raise Stop("Der Vergleichs-Code passt nicht zum hinterlegten Schluessel. Nicht weitermachen: "
                       "den Besitzer die Karte im Logins-Tab noch einmal ausfuellen lassen und den Code neu vergleichen.")
        if lc.get_user(config, name) and not lc.is_owner(config, name):
            raise Stop("Der vorbereitete Name gehoert zu einem Login, der nur lesen darf.")
        return name, public_key
    owners = [(name, entry["pub"]) for name, entry in (config.get("users") or {}).items() if entry.get("role") == "owner" and is_v2(entry)]
    if len(owners) == 1:                                     # Besitzer nutzt das neue Verfahren schon
        return owners[0]
    raise Stop("--owner-code fehlt: der Vergleichs-Code aus dem Logins-Tab des Besitzers.")


def check_keep(config: dict, keep: list, owner: str) -> list:
    names = []
    for name in dict.fromkeys(keep):
        entry = lc.get_user(config, name)
        if name == owner:
            continue
        if not entry:
            raise Stop(f'Den Login "{name}" gibt es nicht.')
        if entry.get("role") == "owner":
            raise Stop(f'"{name}" ist ein weiterer Besitzer-Login. Bitte danach mit add_owner_login.py neu anlegen.')
        if not is_v2(entry):
            raise Stop(f'"{name}" hat noch das alte Verfahren. Erst neu anfragen lassen und freischalten, dann behalten.')
        names.append(name)
    return names


# ---------- neu verschliessen ----------

def reseal(sealed: dict, new_key: bytes) -> dict:
    """{Pfad: neuer Dateiinhalt}. Der Klartext bleibt Byte fuer Byte gleich.
    Auch die iv bleibt: sie ist die Kennung des Standes (js/store.js, inputsRev). Mit einem frischen Schluessel ist
    das unbedenklich, solange keine iv zweimal vorkommt - dann gibt es eine neue."""
    out, used = {}, set()
    for rel, (obj, plain) in sealed.items():
        iv = cu.unb64(obj["iv"])
        if len(iv) != 12 or iv in used:
            iv = os.urandom(12)
        used.add(iv)
        ciphertext = cu.AESGCM(new_key).encrypt(iv, plain, None)
        out[rel] = {**obj, "iv": cu.b64(iv), "ciphertext": cu.b64(ciphertext)}
    return out


def build_config(config: dict, new_key: bytes, owner: tuple, keep: list) -> dict:
    users = config.get("users") or {}

    def entry(name, public_key, role):
        version = max(lc.new_session_version(), int((users.get(name) or {}).get("sessionVersion") or 0) + 1)
        return {**cu.seal_for_login(new_key, public_key), "role": role, "sessionVersion": version}

    return {
        "kdf": config.get("kdf") or {"iterations": cu.LEGACY_ITERATIONS, "hash": "SHA-256"},
        "keyId": cu.key_id(new_key),
        "users": {owner[0]: entry(*owner, "owner"), **{name: entry(name, users[name]["pub"], "viewer") for name in keep}},
    }


def to_bytes(obj: dict, like: bytes) -> bytes:
    """Gleiche Schreibweise wie vorher (eingerueckt oder einzeilig)."""
    return json.dumps(obj, indent=2 if b"\n" in like.strip() else None, ensure_ascii=False).encode("utf-8")


# ---------- schreiben, pruefen, zurueck ----------

def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def replace_file(path: Path, data: bytes) -> None:
    tmp = path.with_name(path.name + ".neu")
    tmp.write_bytes(data)
    os.replace(tmp, path)


def write_secret(path: Path, key: bytes) -> None:
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w", encoding="ascii") as f:
        f.write(cu.b64(key))                                # ohne Zeilenende: so passt die Datei direkt in "gh secret set"


def restore(root: Path, folder: Path, names: list) -> None:
    for rel in names:
        replace_file(root / rel, (folder / "vorher" / rel).read_bytes())
        (root / (rel + ".neu")).unlink(missing_ok=True)


def make_folder(root: Path, out: str) -> Path:
    folder = Path(out) if out else Path.home() / ".willis-dashboard" / f"schluesselwechsel-{datetime.now():%Y-%m-%d_%H%M%S}"
    folder = folder.resolve()
    if folder == root or root in folder.parents:
        raise Stop("Der Ordner fuer Schluessel und Sicherung muss ausserhalb des Repos liegen.")
    try:
        folder.mkdir(parents=True, mode=0o700)
    except FileExistsError:
        raise Stop(f"Den Ordner gibt es schon: {folder}") from None
    return folder


def verify(root: Path, sealed: dict, old_key: bytes, new_key: bytes) -> None:
    """Von der Platte lesen: Inhalt gleich, neuer Schluessel passt, alter nicht mehr."""
    for rel, (_, plain) in sealed.items():
        obj = json.loads((root / rel).read_text(encoding="utf-8"))
        if cu.decrypt_bytes(new_key, obj) != plain:
            raise Stop(f"Pruefung fehlgeschlagen: {rel}")
        try:
            cu.decrypt_bytes(old_key, obj)
        except InvalidTag:
            continue
        raise Stop(f"Pruefung fehlgeschlagen: {rel} oeffnet noch mit dem alten Schluessel.")
    config = lc.load_config(root / "data" / "auth-config.json")
    if config.get("keyId") != cu.key_id(new_key) or not all(is_v2(e) for e in config["users"].values()):
        raise Stop("Pruefung fehlgeschlagen: data/auth-config.json")


def rotate(root: Path, sealed: dict, config: dict, old_key: bytes, owner: tuple, keep: list, out: str = "") -> Path:
    """Fuehrt den Wechsel aus und gibt den Ordner mit Schluesseln und Sicherung zurueck. Geht etwas schief, ist alles wie vorher."""
    new_key = cu.generate_dek()
    names = [*sealed, "data/auth-config.json"]
    before = {rel: (root / rel).read_bytes() for rel in names}
    after = {rel: to_bytes(obj, before[rel]) for rel, obj in reseal(sealed, new_key).items()}
    after["data/auth-config.json"] = to_bytes(build_config(config, new_key, owner, keep), b"{\n}")

    folder = make_folder(root, out)
    for rel, data in before.items():
        target = folder / "vorher" / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        if target.read_bytes() != data:
            raise Stop("Sicherung unvollstaendig - nichts geaendert.")
    write_secret(folder / "schluessel-alt.txt", old_key)
    write_secret(folder / "schluessel-neu.txt", new_key)
    manifest = {"root": str(root), "at": datetime.now().isoformat(timespec="seconds"),
                "files": {rel: {"vorher": sha(before[rel]), "nachher": sha(after[rel])} for rel in names}}
    (folder / "liste.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")

    try:
        for rel, data in after.items():
            replace_file(root / rel, data)
        verify(root, sealed, old_key, new_key)
    except BaseException as err:
        restore(root, folder, names)
        if isinstance(err, Exception):
            raise Stop(f"{err} (alles ist wieder wie vorher)") from err
        raise
    return folder


def rollback(folder: Path, force: bool = False) -> int:
    try:
        manifest = json.loads((folder / "liste.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        raise Stop("In diesem Ordner liegt keine vollstaendige Sicherung (liste.json fehlt). Dann wurde auch noch keine Datei geaendert: "
                   "mit --check nachsehen und den Wechsel mit einem neuen Ordner neu machen.") from None
    root, files = Path(manifest["root"]), manifest["files"]
    damaged = [rel for rel, h in files.items() if not (folder / "vorher" / rel).exists() or sha((folder / "vorher" / rel).read_bytes()) != h["vorher"]]
    if damaged:
        raise Stop("Die Sicherung ist beschaedigt: " + ", ".join(damaged))
    newer = [rel for rel, h in files.items() if (root / rel).exists() and sha((root / rel).read_bytes()) not in h.values()]
    if newer and not force:
        raise Stop("Seit dem Wechsel wurde schon neu gespeichert, das ginge verloren: " + ", ".join(newer)
                   + "\nTrotzdem zurueck? Dann mit --force.")
    restore(root, folder, list(files))
    return len(files)


def set_env(root: Path, folder: Path) -> str:
    """Traegt den Schluessel, der zu den Dateien auf der Platte passt, in sync/.env ein (nach dem Wechsel der neue, nach dem
    Zuruecksetzen der alte). Er wird dabei nie angezeigt."""
    for name in ("schluessel-neu.txt", "schluessel-alt.txt"):
        try:
            key = cu.unb64((folder / name).read_text(encoding="ascii").strip())
        except (OSError, ValueError):
            continue
        sealed, unreadable = collect(root, key)
        if "data/overrides.enc.json" in sealed and "data/overrides.enc.json" not in unreadable:
            env = root / "sync" / ".env"
            env.touch(exist_ok=True)
            set_key(str(env), "DATA_ENCRYPTION_KEY", cu.b64(key))
            if read_key(root) != key:
                raise Stop("sync/.env liess sich nicht richtig schreiben.")
            return name
    raise Stop("Kein Schluessel aus diesem Ordner passt zu data/overrides.enc.json.")


def check(root: Path, skip: list) -> int:
    """Passt der Schluessel in sync/.env zu allen Dateien und zu data/auth-config.json?"""
    key = read_key(root)
    sealed, unreadable = collect(root, key)
    unreadable = [rel for rel in unreadable if rel not in skip]
    if unreadable or not sealed:
        raise Stop("Nicht lesbar mit dem Schluessel in sync/.env: " + (", ".join(unreadable) or "alles"))
    config = lc.load_config(root / "data" / "auth-config.json")
    if config.get("keyId") and config["keyId"] != cu.key_id(key):
        raise Stop("data/auth-config.json gehoert zu einem anderen Schluessel.")
    return len(sealed)


# ---------- Bedienung ----------

def uncommitted(root: Path) -> bool:
    if not (root / ".git").exists() or not shutil.which("git"):
        return False
    res = subprocess.run(["git", "status", "--porcelain", "--", "data"], cwd=root, capture_output=True, text=True, check=False)
    return bool(res.stdout.strip())


NEXT_STEPS = """
Fertig. Die Daten sind neu verschlossen, geprueft und noch nicht hochgeladen. Ordner:
  {folder}

Jetzt der Reihe nach:
  1. sync/.env:      py rotate_key.py --set-env "{folder}"
                     py rotate_key.py --check
  2. GitHub-Secret:  gh secret set DATA_ENCRYPTION_KEY < "{folder}/schluessel-neu.txt"     (in Git Bash)
  3. Hochladen:      im Hauptordner: git add data && git commit -m "Neuer Schluessel" && git push
                     Lehnt GitHub den Push ab, war doch noch ein Lauf dazwischen: nichts zusammenfuehren, sondern
                     zurueck wie unten, git reset --hard "@{{u}}", git pull und den Wechsel neu machen.
  4. Automatische Laeufe wieder einschalten und einmal den Sync starten
  5. Auf jedem Geraet neu anmelden (die alten Sitzungen passen nicht mehr).
     Die Waage (Renpho) braucht dabei einmal eine neue Anmeldung.

Zurueck, solange noch nichts Neues gespeichert wurde:
  py rotate_key.py --rollback "{folder}"
  py rotate_key.py --set-env "{folder}"
  gh secret set DATA_ENCRYPTION_KEY < "{folder}/schluessel-alt.txt"
  War schon hochgeladen: Laeufe vorher wieder anhalten und am Ende im Hauptordner
  git add data && git commit -m "Alter Schluessel zurueck" && git push
Kommt nur der Besitzer nicht rein, ist kein Rueckweg noetig: py add_owner_login.py --replace"""


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Datenschluessel wechseln. Ohne --apply wird nur gezeigt, was passieren wuerde.")
    ap.add_argument("--dry-run", action="store_true", help="nur zeigen (das ist auch ohne diese Angabe so)")
    ap.add_argument("--apply", action="store_true", help="wirklich wechseln")
    ap.add_argument("--owner-code", default="", help="Vergleichs-Code aus dem Logins-Tab des Besitzers")
    ap.add_argument("--keep", action="append", default=[], metavar="NAME", help="diesen Login behalten (mehrfach moeglich)")
    ap.add_argument("--skip", action="append", default=[], metavar="DATEI", help="unlesbare Datei uebergehen, z. B. data/x.enc.json")
    ap.add_argument("--rollback", metavar="ORDNER", help="Stand vor dem Wechsel zurueckholen")
    ap.add_argument("--set-env", metavar="ORDNER", help="passenden Schluessel aus dem Ordner in sync/.env eintragen")
    ap.add_argument("--check", action="store_true", help="passt sync/.env zu allen Dateien und Logins?")
    ap.add_argument("--force", action="store_true", help="Warnungen uebergehen")
    ap.add_argument("--root", default=str(lc.ROOT), help="Ordner der Website (fuer Tests)")
    ap.add_argument("--out", default="", metavar="ORDNER", help="Ordner fuer Schluessel und Sicherung (ausserhalb des Repos)")
    args = ap.parse_args(argv)
    root = Path(args.root).resolve()
    try:
        if args.rollback:
            count = rollback(Path(args.rollback).resolve(), args.force)
            print(f"{count} Dateien zurueckgeholt. Jetzt --set-env und das GitHub-Secret wieder auf schluessel-alt.txt stellen.")
            return 0
        if args.set_env:
            print(f"sync/.env nutzt jetzt den Schluessel aus {set_env(root, Path(args.set_env).resolve())}.")
            return 0
        if args.check:
            print(f"Passt: {check(root, args.skip)} Dateien und die Logins gehoeren zum Schluessel in sync/.env.")
            return 0
        key = read_key(root)
        config = lc.load_config(root / "data" / "auth-config.json")
        sealed, unreadable = collect(root, key)
        unreadable = [rel for rel in unreadable if rel not in args.skip]
        if not sealed:
            raise Stop("Keine Datei laesst sich mit dem Schluessel in sync/.env oeffnen. Schon gewechselt? Dann fehlt nur --set-env <Ordner>.")
        print(f"{len(sealed)} verschlossene Dateien:")
        for rel, (_, plain) in sealed.items():
            print(f"  {rel} ({len(plain):,} Bytes)".replace(",", "."))
        if unreadable:
            print("Nicht lesbar mit dem jetzigen Schluessel:\n  " + "\n  ".join(unreadable))
        inputs = plan_inputs(sealed, key)
        try:
            owner = find_owner(config, inputs, args.owner_code)
        except Stop:
            if args.apply or args.owner_code:
                raise
            owner = None
        keep = check_keep(config, args.keep, owner[0] if owner else "")
        users = config.get("users") or {}
        gone = [name for name in users if name not in keep and name != (owner or [""])[0]]
        prepared = (inputs.get("ownerKey") or {}).get("at") or "nein"
        print(f"Besitzer:    {owner[0] if owner else 'noch offen, --owner-code fehlt (vorbereitet: ' + str(prepared) + ')'}")
        print(f"Bleiben:     {', '.join(keep) or 'niemand sonst'}")
        print(f"Fallen weg:  {', '.join(gone) or 'niemand'}{' und die Passwoerter ohne Namen' if config.get('owner') or config.get('viewer') else ''}")
        if not args.apply or args.dry_run:
            print("\nNur gezeigt, nichts geaendert. Wirklich wechseln: --apply")
            return 0
        if unreadable:
            raise Stop("Erst die unlesbaren Dateien klaeren (loeschen oder mit --skip uebergehen).")
        if uncommitted(root) and not args.force:
            raise Stop("In data/ liegen Aenderungen, die noch nicht in Git sind. Erst sichern oder verwerfen.")
        folder = rotate(root, sealed, config, key, owner, keep, args.out)
        print(NEXT_STEPS.format(folder=folder))
        return 0
    except Stop as stop:
        print(f"\nAbgebrochen: {stop}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
