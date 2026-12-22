"""Anmelde-Verfahren: Verschliessen/Oeffnen, Freischalten, Abmelden/Blockieren, Schluesselwechsel, Browser gegen Python.
Alles mit erfundenen Daten in einem temporaeren Ordner. Aufruf: python -m unittest test_login_keys"""

import contextlib
import io
import json
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import add_owner_login
import approve_login_from_issue as ap
import bump_session
import crypto_utils as cu
import login_config as lc
import revoke_login
import rotate_key as rk

NAME, PASSWORD = "testgast", "Erfunden-2026-xyz"
OWNER, OWNER_PASSWORD = "testchef", "Wanderung-4711-blau"
JS = Path(__file__).resolve().parent.parent / "js"

# einmal rechnen reicht (absichtlich langsam)
PUB = cu.login_public_key(NAME, PASSWORD)
OWNER_PUB = cu.login_public_key(OWNER, OWNER_PASSWORD)


def body(name=NAME, key=PUB):
    return f"Benutzername: {name}\nCredential (kein Passwort): {key}\n"


def quiet(fn, *args):
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        code = fn(*args)
    return code, out.getvalue()


class SealTest(unittest.TestCase):
    def test_only_name_and_password_open_the_entry(self):
        dek = cu.generate_dek()
        entry = cu.seal_for_login(dek, PUB)
        self.assertEqual(cu.open_login_entry(entry, NAME, PASSWORD), dek)
        self.assertIsNone(cu.open_login_entry(entry, NAME, PASSWORD + "x"))
        self.assertIsNone(cu.open_login_entry(entry, "anderer", PASSWORD))
        self.assertIsNone(cu.open_login_entry({**entry, "wrappedKey": entry["wrappedKey"][::-1]}, NAME, PASSWORD))
        self.assertIsNone(cu.open_login_entry({"v": 2}, NAME, PASSWORD))

    def test_same_key_is_sealed_differently_every_time(self):
        dek = cu.generate_dek()
        a, b = cu.seal_for_login(dek, PUB), cu.seal_for_login(dek, PUB)
        self.assertNotEqual((a["epk"], a["iv"], a["wrappedKey"]), (b["epk"], b["iv"], b["wrappedKey"]))
        self.assertNotIn(cu.b64(dek), json.dumps(a))

    def test_useless_public_keys_are_refused(self):
        for bad in ("00" * 32, "01" + "00" * 31, "ff" * 32, "ab" * 31, "zz" * 32):
            with self.assertRaises(ValueError, msg=bad):
                cu.seal_for_login(cu.generate_dek(), bad)

    def test_code_belongs_to_name_and_key(self):
        code = cu.login_code(NAME, PUB)
        self.assertRegex(code, r"^[0-9A-HJKMNP-TV-Z]{8}$")
        self.assertNotEqual(code, cu.login_code("anderer", PUB))
        self.assertNotEqual(code, cu.login_code(NAME, OWNER_PUB))
        self.assertEqual(cu.normalize_login_code("o1i l-ab cd"), "0111ABCD")

    def test_password_rules(self):
        self.assertEqual(lc.password_problem(NAME, PASSWORD), "")
        for bad in ("kurz1", "nurbuchstabenhier", "123456789012", "1234567890ab", f"{NAME}-2026-abc", " Erfunden-2026-xyz"):
            self.assertTrue(lc.password_problem(NAME, bad), bad)


class RequestTest(unittest.TestCase):
    def setUp(self):
        self.dek = cu.generate_dek()
        self.config = {"kdf": {"iterations": cu.LEGACY_ITERATIONS}, "users": {OWNER: {"role": "owner", "salt": "x"}}}

    def refused(self, code, fn, *args, **kw):
        with self.assertRaises(ap.RequestRefused) as ctx:
            fn(*args, **kw)
        self.assertEqual(ctx.exception.code, code)

    def test_good_request(self):
        self.assertEqual(ap.parse_request(body("TestGast", PUB.upper())), (NAME, PUB))

    def test_broken_requests(self):
        for bad in ("", None, "Hallo", "Benutzername: testgast", f"Credential: {PUB}", body(key=PUB[:-1]), body(key=PUB + "a"),
                    body(key="z" * 64), body("a"), body("x" * 25), body("m\u00e4x"), body("a;rm"), body("$(id)"), body("../x"),
                    body() + f"Benutzername: {OWNER}", body() + OWNER_PUB, f"Benutzername: {NAME}\n{PUB}"):
            self.refused("ungueltig", ap.parse_request, bad)

    def test_role_is_always_viewer(self):
        self.assertTrue(ap.approve(self.config, *ap.parse_request(body() + "role: owner"), self.dek))
        entry = self.config["users"][NAME]
        self.assertEqual((entry["role"], entry["v"], entry["pub"]), ("viewer", 2, PUB))
        self.assertEqual(cu.open_login_entry(entry, NAME, PASSWORD), self.dek)
        self.assertFalse(ap.approve(self.config, NAME, PUB, self.dek))              # zweimal freischalten aendert nichts
        self.assertIs(self.config["users"][NAME], entry)

    def test_existing_and_reserved_names(self):
        self.refused("gesperrt", ap.approve, self.config, OWNER, PUB, self.dek, allow_replace=True)
        for name in lc.RESERVED_NAMES:
            self.refused("gesperrt", ap.approve, self.config, name, PUB, self.dek)
        self.config["users"][NAME] = {"role": "viewer", "salt": "alt"}
        self.refused("vergeben", ap.approve, self.config, NAME, PUB, self.dek)
        self.assertEqual(self.config["users"][NAME]["salt"], "alt")
        self.assertTrue(ap.approve(self.config, NAME, PUB, self.dek, allow_replace=True))
        self.assertNotIn("salt", self.config["users"][NAME])

    def test_wrong_data_key(self):
        self.config["keyId"] = cu.key_id(cu.generate_dek())
        self.refused("schluessel", ap.approve, self.config, NAME, PUB, self.dek)


class WithSite(unittest.TestCase):
    """Kleine erfundene Seite in einem temporaeren Ordner."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.root, self.out = self.tmp / "seite", self.tmp / "schluessel"
        (self.root / "data" / "outbox").mkdir(parents=True)
        (self.root / "sync").mkdir()
        self.key = cu.generate_dek()
        (self.root / "sync" / ".env").write_text(f"ANDERES='bleibt'\nDATA_ENCRYPTION_KEY={cu.b64(self.key)}\n", encoding="utf-8")
        self.contents = {
            "data/overrides.enc.json": {"2030-01-01": {"note": "\u00dcbung"}, "__plan": {"ownerKey": {"name": OWNER, "pub": OWNER_PUB, "at": "2030-01-01T10:00:00Z"}}},
            "data/training-data.enc.json": {"werte": list(range(500))},
            "data/plan.enc.json": {"weeks": {}},
            "data/outbox/heft.enc.json": {"name": "heft.pdf", "b64": "AAAA"},
            "sync/.renpho_session.enc.json": {"token": "erfunden"},
        }
        for i, (rel, obj) in enumerate(self.contents.items()):
            enc = cu.encrypt_json_bytes(self.key, json.dumps(obj, ensure_ascii=False).encode("utf-8"), compress=i % 2 == 1)
            (self.root / rel).write_text(json.dumps(enc, indent=2 if i % 2 else None), encoding="utf-8")
        (self.root / "data" / "telegram-state.json").write_text('{"offen": 1}', encoding="utf-8")
        self.auth = self.root / "data" / "auth-config.json"
        lc.save_config({
            "kdf": {"iterations": cu.LEGACY_ITERATIONS, "hash": "SHA-256"},
            "owner": {"salt": "a", "iv": "b", "wrappedKey": "c"},
            "users": {
                OWNER: {"salt": "a", "iv": "b", "wrappedKey": "c", "role": "owner", "sessionVersion": 3},
                "altgast": {"salt": "a", "iv": "b", "wrappedKey": "c", "role": "viewer"},
                NAME: {**cu.seal_for_login(self.key, PUB), "role": "viewer", "sessionVersion": 7},
                "weg": {**cu.seal_for_login(self.key, PUB), "role": "viewer"},
            },
        }, self.auth)
        env = {k: v for k, v in os.environ.items() if k != "DATA_ENCRYPTION_KEY"}
        for patch in (mock.patch.object(lc, "AUTH_CONFIG_PATH", self.auth), mock.patch.dict(os.environ, env, clear=True)):
            patch.start()
            self.addCleanup(patch.stop)

    def snapshot(self):
        return {p.relative_to(self.root).as_posix(): p.read_bytes() for p in sorted(self.root.rglob("*")) if p.is_file()}

    def read(self, rel, key):
        return cu.decrypt_json(key, json.loads((self.root / rel).read_text(encoding="utf-8")))

    def run_tool(self, *args):
        return quiet(rk.main, ["--root", str(self.root), *args])


class ScriptTest(WithSite):
    def env(self, **values):
        return mock.patch.dict(os.environ, {**values, "GITHUB_OUTPUT": str(self.tmp / "out.txt")})

    def test_approve_script(self):
        dek = cu.b64(self.key)
        with self.env(ISSUE_BODY=body("neuling"), DATA_ENCRYPTION_KEY=dek):
            self.assertEqual(quiet(ap.main)[0], 0)
        self.assertEqual(lc.load_config()["users"]["neuling"]["role"], "viewer")
        before = self.auth.read_bytes()
        for text, result in ((body("altgast"), "vergeben"), (body(OWNER), "gesperrt"), ("Unsinn", "ungueltig")):
            with self.env(ISSUE_BODY=text, DATA_ENCRYPTION_KEY=dek):
                code, out = quiet(ap.main)
            self.assertEqual(code, 1)
            self.assertNotIn(PUB, out)
            self.assertEqual((self.tmp / "out.txt").read_text(encoding="utf-8").splitlines()[-1], f"ergebnis={result}")
        self.assertEqual(self.auth.read_bytes(), before)
        with self.env(ISSUE_BODY=body("altgast"), DATA_ENCRYPTION_KEY=dek, ALLOW_REPLACE="true"):
            self.assertEqual(quiet(ap.main)[0], 0)
        self.assertEqual(lc.load_config()["users"]["altgast"]["v"], 2)

    def test_logout_and_block(self):
        with self.env(LOGOUT_USERNAME=NAME.upper()):
            self.assertEqual(quiet(bump_session.main)[0], 0)
        self.assertEqual(lc.load_config()["users"][NAME]["sessionVersion"], 8)
        with self.env(REVOKE_USERNAME=NAME):
            self.assertEqual(quiet(revoke_login.main)[0], 0)
        self.assertNotIn(NAME, lc.load_config()["users"])
        before = self.auth.read_bytes()
        for name in (OWNER, "$(id)", ""):                    # Besitzer nie, Unsinn nie
            with self.env(REVOKE_USERNAME=name):
                self.assertEqual(quiet(revoke_login.main)[0], 1)
        self.assertEqual(self.auth.read_bytes(), before)

    def test_new_owner_login(self):
        with self.env(DATA_ENCRYPTION_KEY=cu.b64(self.key)), mock.patch("builtins.input", return_value=OWNER), \
                mock.patch.object(add_owner_login, "getpass", return_value=OWNER_PASSWORD):
            self.assertEqual(quiet(add_owner_login.main, [])[0], 1)                 # gibt es schon
            self.assertEqual(quiet(add_owner_login.main, ["--replace"])[0], 0)
            self.assertEqual(quiet(add_owner_login.main, [OWNER, "passwort"])[0], 1)
        entry = lc.load_config()["users"][OWNER]
        self.assertEqual((entry["role"], cu.open_login_entry(entry, OWNER, OWNER_PASSWORD)), ("owner", self.key))


class RotateTest(WithSite):
    def setUp(self):
        super().setUp()
        self.code = cu.login_code(OWNER, OWNER_PUB)

    def apply(self, *extra):
        return self.run_tool("--owner-code", f"{self.code[:4].lower()} {self.code[4:]}", "--keep", NAME, "--out", str(self.out), "--apply", *extra)

    def new_key(self):
        return cu.unb64((self.out / "schluessel-neu.txt").read_text(encoding="ascii"))

    def test_showing_changes_nothing(self):
        before = self.snapshot()
        for args in ([], ["--dry-run"], ["--owner-code", self.code], ["--owner-code", self.code, "--apply", "--dry-run"]):
            code, out = self.run_tool(*args)
            self.assertEqual(code, 0, out)
            self.assertNotIn(cu.b64(self.key), out)
            self.assertNotIn(self.code, out)                 # der erwartete Code wird nie verraten
        self.assertEqual(self.snapshot(), before)

    def test_rotation(self):
        before = self.snapshot()
        code, out = self.apply()
        self.assertEqual(code, 0, out)
        new = self.new_key()
        self.assertNotEqual(new, self.key)
        self.assertNotIn(cu.b64(new), out)
        for rel, obj in self.contents.items():
            self.assertEqual(self.read(rel, new), obj)
            with self.assertRaises(cu.InvalidTag):
                self.read(rel, self.key)
            self.assertEqual(json.loads((self.root / rel).read_text())["iv"], json.loads(before[rel])["iv"])     # Kennung des Standes bleibt
        self.assertEqual((self.root / "data/telegram-state.json").read_bytes(), before["data/telegram-state.json"])
        config = lc.load_config()
        self.assertEqual(set(config["users"]), {OWNER, NAME})
        self.assertNotIn("owner", config)
        self.assertEqual(config["keyId"], cu.key_id(new))
        self.assertEqual(cu.open_login_entry(config["users"][OWNER], OWNER, OWNER_PASSWORD), new)
        self.assertEqual(cu.open_login_entry(config["users"][NAME], NAME, PASSWORD), new)
        self.assertEqual([config["users"][n]["role"] for n in (OWNER, NAME)], ["owner", "viewer"])
        self.assertGreater(config["users"][NAME]["sessionVersion"], 7)
        self.assertFalse(list(self.root.rglob("*.neu")))
        # sync/.env
        self.assertEqual(self.run_tool("--check")[0], 1)
        code, out = self.run_tool("--set-env", str(self.out))
        self.assertEqual(code, 0, out)
        self.assertNotIn(cu.b64(new), out)
        self.assertEqual(self.run_tool("--check")[0], 0)
        self.assertIn("ANDERES='bleibt'", (self.root / "sync/.env").read_text(encoding="utf-8"))
        # zurueck
        self.assertEqual(self.run_tool("--rollback", str(self.out))[0], 0)
        self.assertEqual(self.run_tool("--set-env", str(self.out))[0], 0)
        after = self.snapshot()
        self.assertEqual({k: v for k, v in after.items() if k != "sync/.env"}, {k: v for k, v in before.items() if k != "sync/.env"})
        self.assertEqual(self.run_tool("--check")[0], 0)

    def test_rollback_never_throws_away_newer_saves(self):
        self.assertEqual(self.apply()[0], 0)
        path = self.root / "data/overrides.enc.json"
        path.write_text(json.dumps(cu.encrypt_json_bytes(self.new_key(), b'{"neu": 1}')), encoding="utf-8")
        saved = path.read_bytes()
        code, out = self.run_tool("--rollback", str(self.out))
        self.assertEqual((code, path.read_bytes()), (1, saved))
        self.assertIn("overrides", out)
        self.assertEqual(self.run_tool("--rollback", str(self.out), "--force")[0], 0)
        self.assertEqual(self.read("data/overrides.enc.json", self.key), self.contents["data/overrides.enc.json"])

    def test_refusals_change_nothing(self):
        other = cu.encrypt_json_bytes(cu.generate_dek(), b"{}")
        before = self.snapshot()
        wrong = ("A" if self.code[0] != "A" else "B") + self.code[1:]
        out = ["--out", str(self.out), "--apply"]
        for args in (["--owner-code", wrong, *out], out, ["--owner-code", self.code, "--keep", "altgast", *out],
                     ["--owner-code", self.code, "--keep", "gibtsnicht", *out],
                     ["--owner-code", self.code, "--apply", "--out", str(self.root / "geheim")]):
            self.assertEqual(self.run_tool(*args)[0], 1, args)
            self.assertEqual(self.snapshot(), before)
            self.assertFalse(self.out.exists())
        (self.root / "data/fremd.enc.json").write_text(json.dumps(other), encoding="utf-8")
        before = self.snapshot()
        self.assertEqual(self.apply()[0], 1)                 # eine Datei nicht lesbar: erst klaeren
        self.assertEqual(self.snapshot(), before)
        self.assertEqual(self.apply("--skip", "data/fremd.enc.json")[0], 0)

    def test_owner_key_of_a_reader_is_refused(self):
        config = lc.load_config()
        config["users"][OWNER]["role"] = "viewer"
        lc.save_config(config)
        self.assertEqual(self.apply()[0], 1)

    def test_everything_back_if_it_fails_halfway(self):
        before, real, count = self.snapshot(), rk.replace_file, [0]

        def broken(path, data):
            count[0] += 1
            if count[0] == 3:
                raise OSError("Platte voll")
            real(path, data)

        with mock.patch.object(rk, "replace_file", broken):
            code, out = self.apply()
        self.assertEqual(code, 1)
        self.assertIn("wie vorher", out)
        self.assertEqual(self.snapshot(), before)

    def test_power_loss_halfway(self):
        """Hart abgebrochen: ein Teil der Dateien ist schon neu. Kein zweiter Wechsel darueber, --rollback holt alles zurueck."""
        before, real, count = self.snapshot(), rk.replace_file, [0]

        def cut(path, data):
            count[0] += 1
            if count[0] == 4:
                path.with_name(path.name + ".neu").write_bytes(data[:10])
                raise KeyboardInterrupt
            real(path, data)

        with mock.patch.object(rk, "replace_file", cut), mock.patch.object(rk, "restore"), self.assertRaises(KeyboardInterrupt):
            self.apply()
        self.assertNotEqual(self.snapshot(), before)
        self.assertEqual(self.run_tool("--check")[0], 1)
        self.assertEqual(self.run_tool("--owner-code", self.code, "--apply", "--out", str(self.tmp / "nochmal"))[0], 1)
        self.assertFalse((self.tmp / "nochmal").exists())
        self.assertEqual(self.run_tool("--rollback", str(self.out))[0], 0)
        self.assertEqual(self.snapshot(), before)

    def test_second_rotation_needs_no_code(self):
        self.assertEqual(self.apply()[0], 0)
        self.assertEqual(self.run_tool("--set-env", str(self.out))[0], 0)
        code, out = self.run_tool("--apply", "--out", str(self.tmp / "zweiter"))
        self.assertEqual(code, 0, out)
        self.assertEqual(set(lc.load_config()["users"]), {OWNER})


NODE_CODE = r"""
const fs = require("node:fs"), vm = require("node:vm"), job = JSON.parse(fs.readFileSync(0, "utf8"));
const ctx = vm.createContext({ crypto: globalThis.crypto, TextEncoder, TextDecoder, atob, btoa, Response, Blob, console, setTimeout, setInterval() {}, document: { addEventListener() {} }, job });
for (const f of ["auth.js", "signup.js", "logins.js"]) vm.runInContext(fs.readFileSync(job.js + "/" + f, "utf8"), ctx, { filename: f });
vm.runInContext(`(async () => {
  const h = hexToBytes, x = bytesToHex, r = {};
  r.rfcPlain = job.rfc.map(([k, u]) => x(x25519Plain(h(k), h(u))));
  r.rfcAny = []; for (const [k, u] of job.rfc) r.rfcAny.push(x(await x25519(h(k), h(u))));
  let k = X25519_BASE, u = X25519_BASE;
  for (let i = 0; i < 1000; i++) [k, u] = [x25519Plain(k, u), k];
  r.rfc1000 = x(k);
  const pair = await loginKeyPair(job.name, job.password);
  r.pub = pair.pub;
  r.pubUmlaut = (await loginKeyPair(job.name, job.umlaut)).pub;
  r.code = await loginCode(job.name, pair.pub);
  const hex = (d) => d && x(d);
  r.open = hex(await unlockLogin(job.entry, job.name, job.password, {}));
  r.wrong = hex(await unlockLogin(job.entry, job.name, job.password + "x", {}));
  x25519Native = () => { throw new Error("kennt dieses Geraet nicht"); };
  r.openOldBrowser = hex(await unlockLogin(job.entry, job.name, job.password, {}));
  r.pubOldBrowser = (await loginKeyPair(job.name, job.password)).pub;
  r.keyId = await dataKeyId(h(job.dek));
  r.parsed = job.bodies.map(b => { const p = parseLoginRequest(b); return p && [p.name, p.pub]; });
  r.reserved = LOGIN_V2.reserved;
  return JSON.stringify(r);
})()`, ctx).then(t => process.stdout.write(t), e => { console.error(e); process.exit(1); });
"""


@unittest.skipUnless(shutil.which("node"), "node fehlt")
class BrowserTest(unittest.TestCase):
    """js/signup.js und crypto_utils.py muessen genau dasselbe rechnen."""

    RFC = (("a546e36bf0527c9d3b16154b82465edd62144c0ac1fc5a18506a2244ba449ac4", "e6db6867583030db3594c1a424b15f7c726624ec26b3353b10a903a6d0ab1c4c",
            "c3da55379de9c6908e94ea4df28d084f32eccf03491c71f754b4075577a28552"),
           ("4b66e9d4d1b4673c5ad22691957d6af5c11b6421e0ea01d42ca4169e7918ba0d", "e5210f12786811d3f4b7959d0538ae2c31dbe7106fc03c3efc4cd549c715a493",
            "95cbde9476e8907d7aade45cb4b873f88b595a68799fa152e6f8f7647aac7957"))      # RFC 7748, 5.2

    def test_same_results(self):
        dek, umlaut = cu.generate_dek(), "Gr\u00fcner-Tee-2026"
        bodies = [body(), body("TestGast", PUB.upper()), "", body("a"), body("x" * 25), body(key=PUB + "a"), body() + "Benutzername: noch-einer",
                  body() + OWNER_PUB, f"Benutzername: {NAME}\n{PUB}", body("m\u00e4x"), body("$(id)"), body().replace("\n", "\r\n"),
                  body().replace(" ", "\u00a0"), body().replace("i", "\u0131"), body("__proto__")]
        job = {"js": JS.as_posix(), "rfc": [v[:2] for v in self.RFC], "name": NAME, "password": PASSWORD, "umlaut": "Gru\u0308ner-Tee-2026",
               "dek": dek.hex(), "entry": cu.seal_for_login(dek, PUB), "bodies": bodies}
        res = subprocess.run(["node", "-e", NODE_CODE], input=json.dumps(job), capture_output=True, text=True, encoding="utf-8", timeout=120, check=False)
        self.assertEqual(res.returncode, 0, res.stderr)
        r = json.loads(res.stdout)
        expected = [v[2] for v in self.RFC]
        self.assertEqual(r["rfcPlain"], expected)
        self.assertEqual(r["rfcAny"], expected)
        self.assertEqual(r["rfc1000"], "684cf59ba83309552800ef566f2f4d3c1c3887c49360e3875f2eb94d99532c51")
        self.assertEqual(r["pub"], PUB)
        self.assertEqual(r["pubOldBrowser"], PUB)
        self.assertEqual(r["pubUmlaut"], cu.login_public_key(NAME, umlaut))
        self.assertEqual(r["code"], cu.login_code(NAME, PUB))
        self.assertEqual((r["open"], r["openOldBrowser"], r["wrong"]), (dek.hex(), dek.hex(), None))
        self.assertEqual(r["keyId"], cu.key_id(dek))
        self.assertEqual(tuple(r["reserved"]), lc.RESERVED_NAMES)
        for text, seen in zip(bodies, r["parsed"]):           # der Tab zeigt genau das, was freigeschaltet wuerde
            try:
                want = list(ap.parse_request(text))
            except ap.RequestRefused:
                want = None
            self.assertEqual(seen, want, repr(text))


if __name__ == "__main__":
    unittest.main()
