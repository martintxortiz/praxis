import json
import subprocess
import time
import unittest
from concurrent.futures import ThreadPoolExecutor

import httpx
from server import ADMIN_PASSWORD, PASSWORD, PROGRAM, ApiTestCase, setUpModule  # noqa: F401, unittest calls setUpModule
from websockets.exceptions import ConnectionClosed, InvalidStatus
from websockets.sync.client import ClientConnection, connect
from websockets.typing import Origin

DEVICE = "2000000001"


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

    def add_key(self, device: str = DEVICE) -> str:
        """Creates a key, and waits until the API knows it."""
        key = self.manage("add-key", device)
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            try:
                with self.connect_device(key, device):
                    return key
            except InvalidStatus:
                time.sleep(0.2)
        self.fail("The API did not read the key")

    def wait_until_closed(self, socket: ClientConnection) -> None:
        deadline = time.monotonic() + 10
        with self.assertRaises(ConnectionClosed):
            while time.monotonic() < deadline:
                socket.send("{}")  # a device has to say something
                socket.recv(timeout=2)

    def test_everything_needs_a_login_except_the_health(self) -> None:
        client = self.client()
        self.assertEqual(client.get("/health").status_code, 200)
        for method, path in [
            ("GET", "/nodes"), ("POST", "/nodes"), ("PATCH", "/nodes"), ("GET", "/nodes/x"), ("PATCH", "/nodes/x"), ("GET", "/devices"),
            ("GET", "/devices/1"), ("GET", "/channels"), ("GET", "/channels/a/history"), ("GET", "/commands"), ("POST", "/commands/a"),
            ("GET", "/ws/live"), ("POST", "/logout"),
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
        time.sleep(6)  # until the API knows the new user
        body = {"name": "target", "password": "wrong"}
        forged = {"Cookie": "praxis_browser=wrong"}
        stranger = self.client()
        while (answer := stranger.post("/login", json=body, headers=forged, timeout=20)).status_code == 401:
            pass
        self.assertEqual(answer.status_code, 429)
        self.assertEqual(stranger.post("/login", json=body | {"password": PASSWORD}).status_code, 429)
        self.log_in(browser, "target")
        self.assertEqual(stranger.post("/login", json=body).status_code, 429, "the login does not give strangers new attempts")
        # The proof is for one name only.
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

    def test_sessions_work_while_device_keys_are_unavailable(self) -> None:
        client = self.client()
        self.sql("ALTER TABLE device_key RENAME TO key_away")
        try:
            self.log_in(client)
            self.assertEqual(client.get("/nodes").status_code, 200)
            cookie = {"Cookie": f"praxis_session={client.cookies['praxis_session']}"}
            self.assertEqual(client.post("/logout").status_code, 204)
            self.assertEqual(client.get("/nodes", headers=cookie).status_code, 401)
        finally:
            self.sql("ALTER TABLE key_away RENAME TO device_key")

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
                # The login reads the old password while this change waits for commit.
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

    def test_a_device_needs_its_own_key(self) -> None:
        key = self.add_key()
        other = self.add_key("2000000002")
        for wrong in (None, "", "wrong", other):
            self.assert_refused(wrong)
        self.assert_refused(key, "2000000003")
        with self.connect_device(key) as device:
            new = self.add_key()
            self.wait_until_closed(device)
        self.assert_refused(key)
        with self.connect_device(new) as device:
            self.manage("remove-key", DEVICE)
            self.wait_until_closed(device)
        self.assert_refused(new)

    def test_commands_and_devices_work_while_the_database_fails(self) -> None:
        key = self.add_key("2000000004")
        self.sql("ALTER TABLE user_session RENAME TO session_away")
        self.sql("ALTER TABLE device_key RENAME TO key_away")
        try:
            time.sleep(6)  # the API tries to read them in the meantime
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
            self.sql("ALTER TABLE key_away RENAME TO device_key")

    def test_only_a_database_without_users_gets_an_admin(self) -> None:
        self.log_in(self.client(), "admin", ADMIN_PASSWORD)
        before = self.query("SELECT name, password_hash FROM app_user ORDER BY name")
        # The address is in use, so this only has to be another one.
        settings = self.settings | {"PRAXIS_API_ADDRESS": "127.0.0.1:0", "PRAXIS_ADMIN_PASSWORD": "another password for the admin"}
        second = subprocess.Popen([PROGRAM], env=settings | {"RUST_LOG": "info"}, stdout=subprocess.PIPE, text=True)
        try:
            self.assertTrue(any("Listening" in line for line in second.stdout))
        finally:
            second.kill()
            second.communicate()
        self.assertEqual(self.query("SELECT name, password_hash FROM app_user ORDER BY name"), before)

    def test_bad_names_and_short_passwords_are_refused(self) -> None:
        for action, name, password in [("add-user", "2000000001", PASSWORD), ("add-user", "short", "x" * 14), ("add-key", "12", ""),
                                       ("remove-user", "nobody", ""), ("remove-key", "2999999999", ""), ("other", "a", "")]:
            with self.assertRaises(subprocess.CalledProcessError, msg=(action, name)):
                self.manage(action, name, password)


if __name__ == "__main__":
    unittest.main()
