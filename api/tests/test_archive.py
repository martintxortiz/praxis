import json
import time
import unittest
from contextlib import contextmanager

import httpx
from server import START, DeviceTestCase, setUpModule  # noqa: F401, unittest calls setUpModule


class ArchiveTests(DeviceTestCase):
    admin: httpx.Client

    @classmethod
    def setUpClass(cls) -> None:
        super().setUpClass()
        cls.admin = cls.log_in_as_admin()

    def root(self, tree: str) -> str:
        return next(node["id"] for node in self.http.get("/nodes", params={"tree": tree}).json() if node["type"] == "ROOT")

    def create(self, name: str, node_type: str, parent_id: str, content: dict | None = None) -> str:
        body = {"name": name, "type": node_type, "parent_id": parent_id, "content": content or {}}
        return self.http.post("/nodes", json=body).raise_for_status().json()["id"]

    def archive(self, *ids: str, archived: bool = True) -> None:
        self.http.patch("/nodes", json=[{"id": id, "archived": archived} for id in ids]).raise_for_status()

    def archived(self) -> dict[str, dict]:
        return {node["id"]: node for node in self.http.get("/archive").raise_for_status().json()}

    def delete(self, *ids: str, with_data: bool = False) -> httpx.Response:
        return self.admin.post("/archive/delete", json={"ids": ids, "with_data": with_data})

    def nodes_of(self, device: str) -> dict[str, str]:
        """What a device added: the names and IDs of its folder, its channels, its commands and itself."""
        return dict(self.query(f"SELECT name, id::text FROM node WHERE created_by = '{device}'"))

    def count(self, condition: str) -> int:
        return self.query(f"SELECT count(*) FROM sample WHERE {condition}")[0][0]

    @contextmanager
    def recorded(self, device: str, *channels: str, session: str = "", seq: int = 0):
        """A connected device that sent one frame."""
        with self.device(device, live_from=seq, session=session) as socket:
            self.send(socket, seq, {channel: 1 for channel in channels})
            self.wait_for_ack(socket, seq)
            yield socket

    def test_a_folder_is_deleted_with_everything_that_was_shown(self) -> None:
        folder = self.create("Pad 1", "GROUP", self.root("Workspaces"))
        inner = self.create("Tests", "GROUP", folder)
        schematic = self.create("Fill", "SCHEMATIC", inner, {"elements": ["big"]})
        other = self.create("Pad 2", "GROUP", self.root("Workspaces"))
        self.assertEqual(self.delete(schematic).status_code, 409)  # not archived
        self.archive(folder)

        found = self.archived()
        self.assertEqual({found[id]["name"]: found[id]["archived"] for id in (folder, inner, schematic)}, {"Pad 1": True, "Tests": False, "Fill": False})
        self.assertEqual((found[schematic]["parent_id"], found[schematic]["type"], found[schematic]["used_by"]), (inner, "SCHEMATIC", None))
        self.assertEqual((found[schematic]["tree"], found[schematic]["folders"], found[folder]["folders"]), ("Workspaces", ["Pad 1", "Tests"], []))
        self.assertEqual((found[folder]["updated_by"], "content" in found[schematic], other in found), ("tester", False, False))

        self.assertEqual(self.http.post("/archive/delete", json={"ids": [folder, inner, schematic]}).status_code, 403)
        for ids in ([folder], [folder, inner], [folder, inner, schematic, other]):
            answer = self.delete(*ids)
            self.assertEqual((answer.status_code, answer.json()["detail"]), (409, "The archive has changed in the meantime. Nothing was deleted."))
        self.assertEqual(self.archived().keys() & {folder, inner, schematic}, {folder, inner, schematic})
        self.assertEqual(self.delete(schematic).status_code, 204)  # only a part of the folder
        self.assertEqual(self.delete(folder, inner).status_code, 204)
        self.assertEqual(self.query(f"SELECT name FROM node WHERE id IN ('{folder}', '{inner}', '{schematic}', '{other}')"), [("Pad 2",)])
        self.assertEqual(self.http.patch(f"/nodes/{folder}", json={"archived": False}).status_code, 404)

    def test_what_a_connected_device_uses_stays(self) -> None:
        with self.recorded("2000000201", "u_a") as device:
            device.send(json.dumps({"commands": {"u_set": {"type": "bool"}}}))
            self.wait_until(lambda: "u_set" in self.nodes_of("2000000201"))
            nodes = self.nodes_of("2000000201")
            devices = {name: nodes[name] for name in ("u_a", "u_set")} | {"device": self.query(
                "SELECT id::text FROM node WHERE type = 'DEVICE' AND content->>'key' = '2000000201'")[0][0]}
            self.archive(*devices.values())
            found = self.archived()
            for id in devices.values():
                self.assertEqual(found[id]["used_by"], "Device 2000000201")
                self.assertEqual(self.delete(id).status_code, 409)
            self.assertIn("because Device 2000000201 is connected", self.delete(devices["u_a"]).json()["detail"])
        self.wait_until(lambda: self.archived()[devices["u_a"]]["used_by"] is None)
        self.assertEqual(self.delete(*devices.values()).status_code, 204)

        # When it connects again, all of it is added again, also without a restart of the API.
        with self.recorded("2000000201", "u_a", seq=1) as device:
            device.send(json.dumps({"commands": {"u_set": {"type": "bool"}}}))
            self.wait_until(lambda: {"u_a", "u_set", "Device 2000000201"} <= self.nodes_of("2000000201").keys())
            self.assertIn({"id": 2000000201, "name": "Device 2000000201"}, self.http.get("/devices").json())
        self.assertEqual(self.count("channel = 'u_a'"), 2)  # nobody asked to delete the first one

    def test_recorded_data_is_only_deleted_when_asked(self) -> None:
        with self.recorded("2000000202", "r_a", "r_b", "r_shared"):
            pass
        nodes = self.nodes_of("2000000202")
        self.sql("INSERT INTO node SELECT gen_random_uuid(), created_at, updated_at, created_by, updated_by, name, type, content, parent_id, false "
                 "FROM node WHERE name = 'r_shared'")
        channels = [nodes[name] for name in ("r_a", "r_b", "r_shared")]
        self.archive(*channels)
        self.assertEqual(self.admin.post("/archive/recorded", json={"ids": channels}).json(), {"samples": 2})
        self.assertEqual(self.delete(nodes["r_a"]).status_code, 204)
        self.assertEqual(self.delete(nodes["r_b"], nodes["r_shared"], with_data=True).status_code, 204)
        self.wait_until(lambda: not self.query("SELECT * FROM deletion"))
        self.assertEqual({channel for (channel,) in self.query("SELECT channel FROM sample WHERE device = '2000000202'")}, {"r_a", "r_shared"})
        with self.viewer("r_a", "r_b", "r_shared") as viewer:
            message = json.loads(viewer.recv(timeout=5))
            while not message["values"]:
                message = json.loads(viewer.recv(timeout=5))
        self.assertEqual(message["values"], {"r_shared": 1})

    def test_a_removed_device_is_gone_from_commands_and_alerts(self) -> None:
        for device_id in ("2000000203", "2000000204"):
            with self.recorded(device_id, f"d_{device_id}") as device:
                device.send(json.dumps({"commands": {"d_set": {"type": "bool"}}}))
                self.wait_until(lambda: self.query(f"SELECT 1 FROM node WHERE content->'devices' ? '{device_id}'"))  # noqa: B023
        alert = "SELECT count(*) FROM event WHERE ended_at IS NULL AND device = '2000000203'"
        self.wait_until_later(lambda: self.query(alert) == [(1,)])
        node = self.query("SELECT id::text FROM node WHERE type = 'DEVICE' AND created_by = '2000000203'")[0][0]
        self.archive(node)
        self.assertEqual(self.delete(node, with_data=True).status_code, 204)
        self.wait_until_later(lambda: self.query(alert) == [(0,)])
        self.wait_until(lambda: not self.query("SELECT * FROM deletion"))
        self.assertEqual((self.count("device = '2000000203'"), self.count("device = '2000000204'")), (0, 1))
        refusal = self.http.post("/commands/d_set", json={"value": True}).json()["detail"]
        self.assertNotIn("2000000203", refusal)
        self.assertIn("2000000204", refusal)

    def wait_until_later(self, is_done) -> None:
        """For alerts, because the API waits before it raises the first one."""
        deadline = time.monotonic() + 15
        while not is_done():
            self.assertLess(time.monotonic(), deadline)
            time.sleep(0.1)

    def test_the_event_of_a_removed_channel_is_forgotten(self) -> None:
        def systems() -> list[str]:
            with self.viewer() as viewer:
                while "systems" not in (message := json.loads(viewer.recv(timeout=5))):
                    pass
                return message["systems"]

        event = {"type": "bool", "event": {"system": "Fuel tank", "level": "critical", "text": "Tank is hot"}}
        with self.device("2000000205") as device:
            device.send(json.dumps({"seq": 0, "time": START, "values": {"e_hot": True}, "channels": {"e_hot": event}}))
            self.wait_for_ack(device, 0)
            self.assertIn("Fuel tank", systems())
        node = self.nodes_of("2000000205")["e_hot"]
        self.archive(node)
        self.wait_until(lambda: "Fuel tank" not in systems())
        self.assertEqual(self.delete(node, with_data=True).status_code, 204)
        self.assertNotIn("Fuel tank", systems())
        self.wait_until(lambda: not self.query("SELECT * FROM event WHERE key = 'e_hot'"))
        with self.device("2000000205") as device:
            device.send(json.dumps({"seq": 1, "time": START + 1000, "values": {"e_hot": True}, "channels": {"e_hot": event}}))
            self.wait_for_ack(device, 1)
            self.assertIn("Fuel tank", systems())
            self.wait_until(lambda: self.query("SELECT text FROM event WHERE key = 'e_hot' AND ended_at IS NULL") == [("Tank is hot",)])


if __name__ == "__main__":
    unittest.main()
