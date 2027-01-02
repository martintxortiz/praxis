import json
import subprocess
import time
import unittest
from concurrent.futures import ThreadPoolExecutor

import httpx
from server import ADMIN_PASSWORD, PASSWORD, PROGRAM, ApiTestCase, setUpModule  # noqa: F401
from websockets.exceptions import ConnectionClosed, InvalidStatus
from websockets.sync.client import ClientConnection, connect
from websockets.typing import Origin

DEVICE = "2000000001"
ADMIN_ONLY = [
    ("GET", "/users"), ("POST", "/users/x"), ("PUT", "/users/admin"), ("DELETE", "/users/tester"),
    ("GET", "/api-keys"), ("POST", "/api-keys/x"), ("DELETE", "/api-keys/x"),
    ("GET", "/data"), ("DELETE", "/data"), ("DELETE", "/data/x"), ("POST", "/archive/recorded"), ("POST", "/archive/delete"),
]


class AuthTests(ApiTestCase):
    def client(self) -> httpx.Client:
        client = httpx.Client(base_url=self.http.base_url)
        self.addCleanup(client.close)
        return client

    def connect_device(self, key: str | None, device: str = DEVICE) -> ClientConnection:
        headers = {"Authorization": f"Bearer {key}"} if key is not None else {}
        return connect(f"ws://{self.address}/api/v1/ws/ingest/{device}", additional_headers=headers)

    def assert_refused(self, key: str | None, device: str = DEVICE) -> None:
        with self.assertRaises(InvalidStatus) as refusal, self.connect_device(key, device):
            pass
        self.assertEqual(refusal.exception.response.status_code, 401)

    def add_key(self, name: str = "Stand PC") -> str:
        key = self.manage("add-key", name)
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            try:
                with self.connect_device(key):
                    return key
            except InvalidStatus:
                time.sleep(0.2)
        self.fail("The API did not read the key")

    def wait_until_closed(self, socket: ClientConnection) -> None:
        deadline = time.monotonic() + 10
        with self.assertRaises(ConnectionClosed):
            while time.monotonic() < deadline:
                socket.send("{}")
                socket.recv(timeout=2)

    def test_everything_needs_a_login_except_the_health(self) -> None:
        client = self.client()
        self.assertEqual(client.get("/health").status_code, 200)
        for method, path in [
            ("GET", "/nodes"), ("POST", "/nodes"), ("PATCH", "/nodes"), ("GET", "/nodes/x"), ("PATCH", "/nodes/x"),
            ("GET", "/channels"), ("GET", "/channels/a/history"), ("GET", "/commands"), ("POST", "/commands/a"),
            ("GET", "/archive"), ("GET", "/ws/live"), ("POST", "/logout"), ("GET", "/session"), *ADMIN_ONLY,
        ]:
            for cookie in ({}, {"Cookie": "praxis_session="}, {"Cookie": "praxis_session=wrong"}):
                self.assertEqual(client.request(method, path, headers=cookie).status_code, 401, (method, path, cookie))

    def test_a_wrong_name_and_a_wrong_password_get_the_same_answer(self) -> None:
        answers = [
            self.client().post("/login", json={"name": name, "password": password})
            for name, password in [
                ("tester", "wrong"), ("nobody", PASSWORD), ("nobody", ""), ("tester", "x" * 2000),
                ("x" * 65, PASSWORD), ("invalid\0name", PASSWORD),
            ]
        ]
        self.assertEqual({(answer.status_code, answer.text) for answer in answers}, {(401, '{"detail":"Wrong name or password"}')})
        self.assertFalse(any("set-cookie" in answer.headers for answer in answers))

    def test_the_cookie_is_protected(self) -> None:
        response = self.client().post("/login", json={"name": "tester", "password": PASSWORD})
        self.assertEqual(response.headers["cache-control"], "no-store")
        self.assertEqual(self.http.get("/nodes").headers["cache-control"], "no-store")
        session, browser = (cookie.split("; ") for cookie in response.headers.get_list("set-cookie"))
        self.assertEqual(session[1:], ["Path=/", "Max-Age=2592000", "HttpOnly", "SameSite=Lax", "Secure"])
        self.assertEqual(browser[1:], ["Path=/", "Max-Age=34560000", "HttpOnly", "SameSite=Lax", "Secure"])
        self.assertNotIn(session[0].partition("=")[2], str(self.query("SELECT encode(token_hash, 'escape') FROM user_session")))
        self.assertEqual(self.client().get("/nodes", headers={"Cookie": browser[0]}).status_code, 401, "it gives no access")

    def test_strangers_cannot_keep_out_a_browser_that_logged_in_before(self) -> None:
        self.manage("add-user", "target", PASSWORD)
        browser = self.client()
        self.log_in(browser, "target")
        browser.post("/logout").raise_for_status()
        time.sleep(6)
        body = {"name": "target", "password": "wrong"}
        forged = {"Cookie": "praxis_browser=wrong"}
        stranger = self.client()
        while (answer := stranger.post("/login", json=body, headers=forged, timeout=20)).status_code == 401:
            pass
        self.assertEqual(answer.status_code, 429)
        self.assertEqual(stranger.post("/login", json=body | {"password": PASSWORD}).status_code, 429)
        self.log_in(browser, "target")
        self.assertEqual(stranger.post("/login", json=body).status_code, 429, "the login does not give strangers new attempts")
        self.assertEqual(browser.get("/nodes").status_code, 200)
        while (answer := browser.post("/login", json=body | {"name": "someone"}, timeout=20)).status_code == 401:
            pass
        self.assertEqual(stranger.post("/login", json=body | {"name": "someone"}).status_code, 429)

    def test_only_login_has_a_small_body_limit(self) -> None:
        body = {"name": "tester", "password": "x" * 8192}
        self.assertEqual(self.client().post("/login", json=body).status_code, 413)
        self.assertEqual(self.http.post("/nodes", json={"name": "x" * 8192}).status_code, 422)

    def test_browser_changes_require_the_praxis_origin(self) -> None:
        client = self.client()
        body = {"name": "tester", "password": PASSWORD}
        for headers in [
            {"Origin": "null"},
            {"Origin": "https://other.example"},
            {"Origin": f"http://{self.address}", "X-Forwarded-Proto": "https"},
            {"Sec-Fetch-Site": "cross-site"},
        ]:
            response = client.post("/login", json=body, headers=headers)
            self.assertEqual(response.status_code, 403)
            self.assertNotIn("set-cookie", response.headers)
            self.assertEqual(self.http.post("/logout", headers=headers).status_code, 403)
        self.assertEqual(self.http.get("/nodes").status_code, 200)

        proxy = {"Origin": "https://praxis.example", "X-Forwarded-Host": "praxis.example", "Sec-Fetch-Site": "same-origin"}
        response = client.post("/login", json=body, headers=proxy)
        self.assertEqual(response.status_code, 204)
        self.assertIn("Secure", response.headers["set-cookie"])

    def test_logging_out_ends_the_session_and_its_live_connection(self) -> None:
        client = self.client()
        self.log_in(client)
        cookie = {"Cookie": f"praxis_session={client.cookies['praxis_session']}"}
        with connect(f"ws://{self.address}/api/v1/ws/live", origin=Origin(f"http://{self.address}"), additional_headers=cookie) as viewer:
            viewer.recv(timeout=5)
            self.assertIn("Max-Age=0", client.post("/logout").raise_for_status().headers["set-cookie"])
            deadline = time.monotonic() + 5
            with self.assertRaises(ConnectionClosed):
                while time.monotonic() < deadline:
                    viewer.recv(timeout=2)
        self.assertEqual(client.get("/nodes", headers=cookie).status_code, 401)
        self.assertEqual(self.http.get("/nodes").status_code, 200, "other sessions go on")

    def test_sessions_work_while_api_keys_are_unavailable(self) -> None:
        client = self.client()
        self.sql("ALTER TABLE api_key RENAME TO key_away")
        try:
            self.log_in(client)
            self.assertEqual(client.get("/nodes").status_code, 200)
            cookie = {"Cookie": f"praxis_session={client.cookies['praxis_session']}"}
            self.assertEqual(client.post("/logout").status_code, 204)
            self.assertEqual(client.get("/nodes", headers=cookie).status_code, 401)
        finally:
            self.sql("ALTER TABLE key_away RENAME TO api_key")

    def test_an_uncached_login_must_match_an_unexpired_database_session(self) -> None:
        client = self.client()
        token = "7" * 64
        cookie = {"Cookie": f"praxis_session={token}"}
        self.sql(f"INSERT INTO user_session VALUES (sha256('{token}'::bytea), 'tester', now() + interval '1 minute')")
        self.sql("ALTER TABLE user_session RENAME TO session_away")
        try:  # The refusal ends with the outage.
            self.assertEqual(client.get("/session", headers=cookie).status_code, 401)
        finally:
            self.sql("ALTER TABLE session_away RENAME TO user_session")
        self.assertEqual(client.get("/session", headers=cookie).status_code, 204)
        self.assertEqual(client.post("/logout", headers=cookie).status_code, 204)
        self.sql(f"INSERT INTO user_session VALUES (sha256('{token}'::bytea), 'tester', now() - interval '1 minute')")
        self.assertEqual(client.get("/session", headers=cookie).status_code, 401)

    def test_replacing_a_password_ends_existing_sessions(self) -> None:
        self.manage("add-user", "operator", PASSWORD)
        client = self.client()
        self.log_in(client, "operator")
        self.manage("add-user", "operator", "the replacement password")
        self.assertEqual(self.query("SELECT count(*) FROM user_session WHERE user_name = 'operator'"), [(0,)])
        deadline = time.monotonic() + 10
        while client.get("/nodes").status_code == 200:
            self.assertLess(time.monotonic(), deadline)
            time.sleep(0.2)
        self.assertEqual(client.get("/nodes").status_code, 401)
        self.log_in(client, "operator", "the replacement password")
        self.assertEqual(client.get("/nodes").status_code, 200)

    def test_a_login_must_still_match_when_the_session_starts(self) -> None:
        body = {"name": "changing", "password": "a temporary password"}
        self.manage("add-user", body["name"], body["password"])
        with ThreadPoolExecutor(max_workers=1) as pool, self.connect_database() as db:
            with db.transaction():
                db.execute(
                    "UPDATE app_user SET password_hash = (SELECT password_hash FROM app_user WHERE name = 'tester') "
                    "WHERE name = 'changing'"
                )
                login = pool.submit(self.client().post, "/login", json=body, timeout=10)
                deadline = time.monotonic() + 8
                while not db.execute("SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))").fetchone():
                    self.assertFalse(login.done(), "The login finished before the password change committed")
                    self.assertLess(time.monotonic(), deadline)
                    time.sleep(0.05)
            response = login.result()
        self.assertEqual(response.status_code, 401)
        self.assertNotIn("set-cookie", response.headers)
        self.assertEqual(self.query("SELECT user_name FROM user_session WHERE user_name = 'changing'"), [])

    def test_a_removed_user_has_no_access(self) -> None:
        self.manage("add-user", "guest", PASSWORD)
        client = self.client()
        self.log_in(client, "guest")
        self.assertEqual(client.get("/nodes").status_code, 200)
        self.manage("remove-user", "guest")
        deadline = time.monotonic() + 10
        while client.get("/nodes").status_code == 200:
            self.assertLess(time.monotonic(), deadline)
            time.sleep(0.2)
        with self.assertRaises(httpx.HTTPStatusError):
            self.log_in(client, "guest")

    def test_the_admin_ends_a_session_also_when_the_api_cannot_read_the_others(self) -> None:
        admin = self.client()
        self.log_in(admin, "admin", ADMIN_PASSWORD)
        self.manage("add-user", "leaving", PASSWORD)
        client = self.client()
        self.log_in(client, "leaving")
        self.sql("ALTER TABLE user_session RENAME TO session_away")
        try:
            self.assertEqual(client.get("/session").status_code, 204, "it works without the database")
            self.assertEqual(admin.delete("/users/leaving").status_code, 204)
            self.assertEqual(client.get("/session").status_code, 401)
            self.assertEqual(admin.get("/session").status_code, 204)
        finally:
            self.sql("ALTER TABLE session_away RENAME TO user_session")

    def test_one_key_connects_every_device_until_it_is_replaced_or_removed(self) -> None:
        key = self.add_key()
        other = self.add_key("Other PC")
        for wrong in (None, "", "wrong"):
            self.assert_refused(wrong)
        with self.connect_device(key) as device, self.connect_device(key, "2000000002") as second:
            new = self.add_key()
            self.wait_until_closed(device)
            self.wait_until_closed(second)
        self.assert_refused(key)
        with self.connect_device(new) as device:
            self.manage("remove-key", "Stand PC")
            self.wait_until_closed(device)
        self.assert_refused(new)
        with self.connect_device(other):
            pass

    def test_commands_and_devices_work_while_the_database_fails(self) -> None:
        key = self.add_key("Pump PC")
        self.sql("ALTER TABLE user_session RENAME TO session_away")
        self.sql("ALTER TABLE api_key RENAME TO key_away")
        try:
            time.sleep(6)
            with self.connect_device(key, "2000000004") as device:
                device.send(json.dumps({"commands": {"a_lamp": {"type": "bool"}}}))
                deadline = time.monotonic() + 5
                while (answer := self.http.post("/commands/a_lamp", json={"value": "wrong type"})).status_code == 404:
                    self.assertLess(time.monotonic(), deadline)
                    device.send("{}")
                    time.sleep(0.1)
                self.assertEqual(answer.status_code, 422)
        finally:
            self.sql("ALTER TABLE session_away RENAME TO user_session")
            self.sql("ALTER TABLE key_away RENAME TO api_key")

    def test_only_the_admin_manages_users_and_keys(self) -> None:
        for method, path in ADMIN_ONLY:
            self.assertEqual(self.http.request(method, path, json={"password": PASSWORD}).status_code, 403, (method, path))

    def test_the_admin_manages_users(self) -> None:
        admin = self.client()
        self.log_in(admin, "admin", ADMIN_PASSWORD)
        body = {"password": PASSWORD}
        self.assertEqual(admin.post("/users/web.user@example.com", json=body).status_code, 204)
        self.assertIn({"name": "web.user@example.com"}, admin.get("/users").json())
        self.assertEqual(admin.post("/users/web.user@example.com", json=body).status_code, 409)
        self.assertEqual(admin.post("/users/2000000001", json=body).status_code, 422)
        self.assertEqual(admin.post("/users/short", json={"password": "x" * 14}).status_code, 422)

        client = self.client()
        self.log_in(client, "web.user@example.com")
        self.assertEqual(admin.put("/users/web.user@example.com", json={"password": "x" * 14}).status_code, 422)
        self.assertEqual(client.get("/nodes").status_code, 200)
        self.assertEqual(admin.put("/users/web.user@example.com", json={"password": "the replacement password"}).status_code, 204)
        self.assertEqual(client.get("/nodes").status_code, 401)
        self.log_in(client, "web.user@example.com", "the replacement password")
        self.assertEqual(admin.delete("/users/web.user@example.com").status_code, 204)
        self.assertEqual(client.get("/nodes").status_code, 401)
        self.assertNotIn({"name": "web.user@example.com"}, admin.get("/users").json())
        for answer in (admin.delete("/users/nobody"), admin.put("/users/nobody", json=body)):
            self.assertEqual(answer.status_code, 404)

        self.assertEqual(admin.delete("/users/admin").status_code, 409)
        other = self.client()
        self.log_in(other, "admin", ADMIN_PASSWORD)
        self.assertEqual(admin.put("/users/admin", json={"password": ADMIN_PASSWORD}).status_code, 204)
        self.assertEqual(admin.get("/users").status_code, 200, "the session that changes the password goes on")
        self.assertEqual(other.get("/nodes").status_code, 401)

    def test_the_admin_manages_api_keys(self) -> None:
        admin = self.client()
        self.log_in(admin, "admin", ADMIN_PASSWORD)
        path = "/api-keys/Tank%20PC"
        for name in ("%20", ".hidden", "a%2Fb", "x" * 65):
            self.assertEqual(admin.post(f"/api-keys/{name}").status_code, 422, name)
        key = admin.post(path).raise_for_status().json()["key"]
        self.assertIn({"name": "Tank PC"}, admin.get("/api-keys").json())
        with self.connect_device(key, "2000000005") as device:
            self.assertEqual(admin.post(path).status_code, 409, "a new key would disconnect its devices")
            self.assertEqual(admin.delete(path).status_code, 204)
            self.wait_until_closed(device)
        self.assert_refused(key, "2000000005")
        self.assertEqual(admin.delete(path).status_code, 404)

    def test_only_a_database_without_users_gets_an_admin(self) -> None:
        self.log_in(self.client(), "admin", ADMIN_PASSWORD)
        before = self.query("SELECT name, password_hash FROM app_user ORDER BY name")
        settings = self.settings | {"PRAXIS_API_ADDRESS": "127.0.0.1:0", "PRAXIS_ADMIN_PASSWORD": "another password for the admin"}
        second = subprocess.Popen([PROGRAM], env=settings | {"RUST_LOG": "info", "PRAXIS_JOURNAL_DIR": settings["PRAXIS_JOURNAL_DIR"] + "/other"}, stdout=subprocess.PIPE, text=True)
        try:
            self.assertTrue(any("Listening" in line for line in second.stdout))
        finally:
            second.kill()
            second.communicate()
        self.assertEqual(self.query("SELECT name, password_hash FROM app_user ORDER BY name"), before)

    def test_bad_names_and_short_passwords_are_refused(self) -> None:
        for action, name, password in [("add-user", "2000000001", PASSWORD), ("add-user", "short", "x" * 14), ("add-key", "a/b", ""),
                                       ("remove-user", "nobody", ""), ("remove-key", "nothing", ""), ("other", "a", "")]:
            with self.assertRaises(subprocess.CalledProcessError, msg=(action, name)):
                self.manage(action, name, password)

    def test_only_a_local_setup_can_allow_short_passwords(self) -> None:
        command = (PROGRAM, "add-user", "local")
        for value, is_allowed in [("", False), ("false", False), ("true", True)]:
            settings = self.settings | {"PRAXIS_ALLOW_SHORT_PASSWORDS": value}
            result = subprocess.run(command, env=settings, input="admin", text=True, capture_output=True)
            self.assertEqual(result.returncode == 0, is_allowed, value)
        self.log_in(self.client(), "local", "admin")


if __name__ == "__main__":
    unittest.main()
