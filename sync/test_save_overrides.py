"""Tests fuer save_overrides.py: Reihenfolge, gleichzeitiges Speichern, kaputte Daten."""

import json
import unittest

import crypto_utils
from save_overrides import decide

DEK = crypto_utils.generate_dek()
KEY = crypto_utils.b64(DEK)
CRYPTO = (crypto_utils.decrypt_json, crypto_utils.unb64)


def enc(obj, compress=False):
    return crypto_utils.encrypt_json_bytes(DEK, json.dumps(obj).encode("utf-8"), compress=compress)


class SaveOverridesTest(unittest.TestCase):
    def test_builds_on_current_state(self):
        cur = enc({"a": 1})
        new = enc({"a": 2, "__rev": {"hist": [cur["iv"]]}}, compress=True)
        self.assertTrue(decide(new, cur, KEY, CRYPTO)[0])

    def test_older_state_after_newer_one_is_rejected(self):
        start = enc({"a": 0})
        first = enc({"a": 1, "__rev": {"hist": [start["iv"]]}})
        second = enc({"a": 2, "__rev": {"hist": [first["iv"], start["iv"]]}})
        self.assertTrue(decide(second, start, KEY, CRYPTO)[0])            # zweiter Lauf ueberholt den ersten
        self.assertFalse(decide(first, second, KEY, CRYPTO)[0])           # der erste kommt zu spaet

    def test_restored_older_file_is_not_replaced(self):
        old = enc({"a": 0})                                               # wird spaeter aus git wiederhergestellt
        cur = enc({"a": 1, "__rev": {"hist": [old["iv"]]}})
        sent = enc({"a": 2, "__rev": {"hist": [cur["iv"], old["iv"]], "on": [cur["iv"]]}})
        self.assertTrue(decide(sent, cur, KEY, CRYPTO)[0])
        self.assertFalse(decide(sent, old, KEY, CRYPTO)[0])               # steht nur in hist, nicht in on

    def test_two_devices_at_once(self):
        start = enc({"a": 0})
        one = enc({"a": 1, "__rev": {"id": "geraet1", "hist": [start["iv"]]}})
        two = enc({"b": 1, "__rev": {"id": "geraet2", "hist": [start["iv"]]}})
        self.assertTrue(decide(one, start, KEY, CRYPTO)[0])
        self.assertFalse(decide(two, one, KEY, CRYPTO)[0])

    def test_manual_edit_in_between_wins(self):
        start = enc({"a": 0, "__rev": {"hist": ["x"]}})
        sent = enc({"a": 1, "__rev": {"hist": [start["iv"], "x"]}})
        by_hand = enc({"a": 0, "neu": 1, "__rev": {"hist": ["x"]}})       # Python-Aenderung laesst __rev stehen, iv ist neu
        self.assertFalse(decide(sent, by_hand, KEY, CRYPTO)[0])

    def test_old_pages_still_work(self):
        cur = enc({"a": 1})
        self.assertTrue(decide(enc({"a": 2}), cur, KEY, CRYPTO)[0])       # beide ohne __rev
        rev = {"id": "r1", "hist": ["x", "y"]}
        cur = enc({"a": 1, "__rev": rev})
        self.assertTrue(decide(enc({"a": 2, "__rev": rev}), cur, KEY, CRYPTO)[0])   # alte Seite reicht __rev unveraendert durch
        self.assertFalse(decide(enc({"a": 2}), cur, KEY, CRYPTO)[0])      # Stand von vor der Umstellung

    def test_same_file_twice_is_no_change(self):
        cur = enc({"a": 1, "__rev": {"hist": []}})
        self.assertFalse(decide(cur, cur, KEY, CRYPTO)[0])

    def test_garbage_is_refused(self):
        cur = enc({"a": 1})
        with self.assertRaises(ValueError):
            decide({"iv": cur["iv"][::-1], "ciphertext": "AAAA"}, cur, KEY, CRYPTO)
        other = crypto_utils.generate_dek()
        foreign = crypto_utils.encrypt_json_bytes(other, b"{}")
        with self.assertRaises(ValueError):
            decide(foreign, cur, KEY, CRYPTO)
        with self.assertRaises(ValueError):
            decide(enc([1, 2]), cur, KEY, CRYPTO)

    def test_without_key_it_saves_like_before(self):
        self.assertTrue(decide(enc({}), enc({}), "", CRYPTO)[0])

    def test_with_key_but_without_library_it_refuses(self):
        with self.assertRaises(ValueError):
            decide(enc({}), enc({}), KEY, None)

    def test_unreadable_current_file_is_replaced(self):
        self.assertTrue(decide(enc({"a": 1}), {"iv": "AAAA", "ciphertext": "AAAA"}, KEY, CRYPTO)[0])
        self.assertTrue(decide(enc({"a": 1}), None, KEY, CRYPTO)[0])


if __name__ == "__main__":
    unittest.main()
