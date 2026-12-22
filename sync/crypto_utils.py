"""
AES-256-GCM Verschluesselung, kompatibel mit der Web Crypto API im Browser.
Wird genutzt, um die synchronisierten Trainingsdaten oeffentlich (z. B. auf
GitHub Pages) ablegen zu koennen, ohne dass sie im Klartext lesbar sind.

Teil 1: Dateien ver- und entschluesseln (Datenschluessel, "DEK").
Teil 2: Logins - den Datenschluessel so verschliessen, dass ihn nur eine
        bestimmte Person mit ihrem Namen und Passwort oeffnen kann.
"""

import base64
import gzip
import hashlib
import json
import os
import unicodedata

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey, X25519PublicKey
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF


def b64(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")


def unb64(s: str) -> bytes:
    return base64.b64decode(s)


def generate_dek() -> bytes:
    return os.urandom(32)


# ---------------------------------------------------------------------------
# Teil 1: Dateien
# ---------------------------------------------------------------------------

def encrypt_json_bytes(dek: bytes, plaintext_bytes: bytes, compress: bool = False) -> dict:
    """compress=True: Nutzlast vor dem Verschluesseln gzip-packen (der Browser erkennt das am Header 1f 8b).
    Verschluesselte Daten lassen sich nicht komprimieren - deshalb VOR dem Verschluesseln: Plan/Trainingsdaten werden ca. 8-10x kleiner."""
    if compress:
        plaintext_bytes = gzip.compress(plaintext_bytes, compresslevel=9, mtime=0)
    iv = os.urandom(12)
    ciphertext = AESGCM(dek).encrypt(iv, plaintext_bytes, None)
    return {"iv": b64(iv), "ciphertext": b64(ciphertext)}


def decrypt_bytes(dek: bytes, enc: dict) -> bytes:
    """Inhalt genau so, wie er verschlossen wurde (gzip bleibt gzip)."""
    return AESGCM(dek).decrypt(unb64(enc["iv"]), unb64(enc["ciphertext"]), None)


def decrypt_json(dek: bytes, enc: dict):
    """Gegenstueck zu encrypt_json_bytes; entpackt gzip-komprimierte Nutzlast
    (der Browser komprimiert groessere Overrides, um das Workflow-Limit von
    65.535 Zeichen einzuhalten)."""
    plain = decrypt_bytes(dek, enc)
    if plain[:2] == b"\x1f\x8b":
        plain = gzip.decompress(plain)
    return json.loads(plain.decode("utf-8"))


# ---------------------------------------------------------------------------
# Teil 2: Logins, Verfahren 2 (Gegenstueck im Browser: js/signup.js)
#
# Name + Passwort ergeben ein X25519-Schluesselpaar. Der private Teil entsteht
# nur auf dem Geraet der Person; in der Anfrage steht nur der oeffentliche.
# Verschlossen wird der Datenschluessel so:
#   Einmal-Schluesselpaar -> ECDH -> HKDF-SHA256 -> AES-256-GCM
# Wer hier etwas aendert, muss js/signup.js genauso aendern - sonst passt kein
# Login mehr. sync/test_login_keys.py vergleicht beide Seiten.
# ---------------------------------------------------------------------------

LOGIN_ITERATIONS = 600_000
LOGIN_SALT = "willis-dashboard/login/v2/"
LOGIN_WRAP_INFO = b"willis-dashboard/wrap/v2"
LOGIN_CODE_ITERATIONS = 200_000
LOGIN_CODE_SALT = "willis-dashboard/code/v2/"
LOGIN_CODE_CHARS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"      # ohne I, L, O, U: nichts zum Verwechseln

LEGACY_ITERATIONS = 210_000                                 # nur noch zum Oeffnen aelterer Eintraege im Browser
_X25519_PRIME = 2 ** 255 - 19


def _pbkdf2(secret: bytes, salt: str, iterations: int, length: int) -> bytes:
    return hashlib.pbkdf2_hmac("sha256", secret, salt.encode("utf-8"), iterations, length)


def _raw(public_key: X25519PublicKey) -> bytes:
    return public_key.public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)


def login_private_key(name: str, password: str) -> X25519PrivateKey:
    secret = f"{name}:{unicodedata.normalize('NFC', password)}".encode("utf-8")
    return X25519PrivateKey.from_private_bytes(_pbkdf2(secret, LOGIN_SALT + name, LOGIN_ITERATIONS, 32))


def login_public_key(name: str, password: str) -> str:
    """Der oeffentliche Schluessel, der in der Anfrage steht (64 Hex-Zeichen)."""
    return _raw(login_private_key(name, password).public_key()).hex()


def login_code(name: str, public_key_hex: str) -> str:
    """Vergleichs-Code (8 Zeichen) zu Name + oeffentlichem Schluessel. Absichtlich langsam gerechnet,
    damit niemand schnell einen zweiten Schluessel mit demselben kurzen Code findet."""
    raw = _pbkdf2(bytes.fromhex(public_key_hex), LOGIN_CODE_SALT + name, LOGIN_CODE_ITERATIONS, 5)
    n = int.from_bytes(raw, "big")
    return "".join(LOGIN_CODE_CHARS[(n >> shift) & 31] for shift in range(35, -1, -5))


def normalize_login_code(text: str) -> str:
    """Abgetippten Code vergleichbar machen: Leerzeichen/Striche weg, O->0, I/L->1."""
    text = "".join(c for c in (text or "").upper() if c.isalnum())
    return text.translate(str.maketrans("OIL", "011"))


def _wrap_cipher(shared: bytes, ephemeral_pub: bytes, public_key: bytes) -> AESGCM:
    kdf = HKDF(algorithm=hashes.SHA256(), length=32, salt=ephemeral_pub + public_key, info=LOGIN_WRAP_INFO)
    return AESGCM(kdf.derive(shared))


def seal_for_login(dek: bytes, public_key_hex: str) -> dict:
    """Verschliesst den Datenschluessel fuer den Besitzer des oeffentlichen Schluessels.
    ValueError, wenn das kein brauchbarer Schluessel ist."""
    public_key = bytes.fromhex(public_key_hex)
    if len(public_key) != 32 or int.from_bytes(public_key, "little") >= _X25519_PRIME:
        raise ValueError("Kein gueltiger oeffentlicher Schluessel.")
    one_time = X25519PrivateKey.generate()
    ephemeral_pub = _raw(one_time.public_key())
    shared = one_time.exchange(X25519PublicKey.from_public_bytes(public_key))    # ValueError bei entarteten Punkten
    iv = os.urandom(12)
    sealed = _wrap_cipher(shared, ephemeral_pub, public_key).encrypt(iv, dek, None)
    return {"v": 2, "pub": public_key_hex.lower(), "epk": ephemeral_pub.hex(), "iv": b64(iv), "wrappedKey": b64(sealed)}


def open_login_entry(entry: dict, name: str, password: str):
    """Wie der Browser beim Anmelden: Datenschluessel oder None (falsches Passwort / kaputter Eintrag)."""
    private_key = login_private_key(name, password)
    public_key = _raw(private_key.public_key())
    try:
        ephemeral_pub = bytes.fromhex(entry["epk"])
        shared = private_key.exchange(X25519PublicKey.from_public_bytes(ephemeral_pub))
        return _wrap_cipher(shared, ephemeral_pub, public_key).decrypt(unb64(entry["iv"]), unb64(entry["wrappedKey"]), None)
    except (InvalidTag, KeyError, TypeError, ValueError):
        return None


def key_id(dek: bytes) -> str:
    """Kennung des Datenschluessels (verraet nichts ueber ihn): so merken Seite und Workflow, ob sie den aktuellen haben."""
    return hashlib.sha256(b"willis-dashboard/key-id/" + dek).hexdigest()[:16]
