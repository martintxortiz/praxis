import unittest
from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlalchemy.pool import StaticPool
from sqlmodel import Session, SQLModel, create_engine

from praxis_api.db.engine import get_session
from praxis_api.main import app
from praxis_api.nodes.models import create_roots


class NodesApiTests(unittest.TestCase):
    def setUp(self) -> None:
        self.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )

        @event.listens_for(self.engine, "connect")
        def _enable_foreign_keys(dbapi_conn, _connection_record):
            cursor = dbapi_conn.cursor()
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.close()

        SQLModel.metadata.create_all(self.engine)
        with Session(self.engine) as session:
            create_roots(session)

        def override_session():
            with Session(self.engine) as session:
                yield session

        app.dependency_overrides[get_session] = override_session
        self.client = TestClient(app)

        roots = {
            n["name"]: n
            for n in self.client.get("/api/v1/nodes").json()
            if n["type"] == "ROOT"
        }
        self.workspaces_root = roots["Workspaces"]
        self.channels_root = roots["Channels"]
        self.devices_root = roots["Devices"]

    def tearDown(self) -> None:
        app.dependency_overrides.clear()
        self.engine.dispose()

    def test_roots_created_for_workspaces_and_channels(self) -> None:
        resp = self.client.get("/api/v1/nodes")
        self.assertEqual(resp.status_code, 200)
        nodes = resp.json()
        names = {n["name"] for n in nodes}
        self.assertEqual(names, {"Workspaces", "Channels", "Devices"})
        for node in nodes:
            self.assertEqual(node["type"], "ROOT")
            self.assertIsNone(node["parent_id"])
            self.assertIsNone(node["created_by"])
            self.assertIsNone(node["updated_by"])
            self.assertFalse(node["archived"])

    def test_channels_tree_types_and_restrictions(self) -> None:
        group = self.client.post(
            "/api/v1/nodes",
            json={"name": "Propulsion", "type": "GROUP", "parent_id": self.channels_root["id"]},
        )
        self.assertEqual(group.status_code, 201)
        group_id = group.json()["id"]

        for name, node_type in [
            ("lox_tank_pressure", "DATA"),
            ("lox_main_valve_cmd", "COMMAND"),
            ("mixture_ratio", "VIRTUAL"),
        ]:
            resp = self.client.post(
                "/api/v1/nodes",
                json={"name": name, "type": node_type, "parent_id": group_id, "content": {"type": "float"}},
            )
            self.assertEqual(resp.status_code, 201)
            self.assertEqual(resp.json()["type"], node_type)

        # Workspace types are rejected in Channels.
        bad_in_channels = self.client.post(
            "/api/v1/nodes",
            json={"name": "Bad", "type": "SCHEMATIC", "parent_id": group_id},
        )
        self.assertEqual(bad_in_channels.status_code, 422)

        # Channel types are rejected in Workspaces.
        bad_in_workspaces = self.client.post(
            "/api/v1/nodes",
            json={"name": "Bad", "type": "DATA", "parent_id": self.workspaces_root["id"], "content": {"type": "float"}},
        )
        self.assertEqual(bad_in_workspaces.status_code, 422)

        # Filtering by tree=Channels returns only the Channels subtree.
        channels = self.client.get("/api/v1/nodes", params={"tree": "Channels"}).json()
        self.assertEqual(
            {n["name"] for n in channels},
            {"Channels", "Propulsion", "lox_tank_pressure", "lox_main_valve_cmd", "mixture_ratio"},
        )

        # Combining tree and type filters works.
        data_only = self.client.get("/api/v1/nodes", params={"tree": "Channels", "type": ["DATA"]}).json()
        self.assertEqual([n["name"] for n in data_only], ["lox_tank_pressure"])

    def test_created_by_and_updated_by(self) -> None:
        # Omitted created_by defaults to null (UI renders "Unknown").
        anon = self.client.post(
            "/api/v1/nodes",
            json={"name": "bus_a_voltage", "type": "DATA", "parent_id": self.channels_root["id"], "content": {"type": "float"}},
        ).json()
        self.assertIsNone(anon["created_by"])
        self.assertIsNone(anon["updated_by"])

        # Provided created_by initializes both created_by and updated_by.
        authored = self.client.post(
            "/api/v1/nodes",
            json={
                "name": "altitude_agl",
                "type": "DATA",
                "content": {"type": "float"},
                "parent_id": self.channels_root["id"],
                "created_by": "alice",
            },
        ).json()
        self.assertEqual(authored["created_by"], "alice")
        self.assertEqual(authored["updated_by"], "alice")

        # PATCH with updated_by preserves created_by and updates updated_by.
        patched = self.client.patch(
            f"/api/v1/nodes/{authored['id']}",
            json={"name": "altitude_msl", "updated_by": "bob"},
        ).json()
        self.assertEqual(patched["name"], "altitude_msl")
        self.assertEqual(patched["created_by"], "alice")
        self.assertEqual(patched["updated_by"], "bob")

        # PATCH omitting updated_by keeps existing updated_by.
        archived = self.client.patch(
            f"/api/v1/nodes/{authored['id']}",
            json={"archived": True},
        ).json()
        self.assertEqual(archived["updated_by"], "bob")
        self.assertTrue(archived["archived"])

        # PATCH with explicit null clears updated_by back to null.
        cleared = self.client.patch(
            f"/api/v1/nodes/{authored['id']}",
            json={"updated_by": None},
        ).json()
        self.assertIsNone(cleared["updated_by"])

    def test_archive_toggle_and_filtering_with_groups(self) -> None:
        group = self.client.post(
            "/api/v1/nodes",
            json={"name": "Propulsion", "type": "GROUP", "parent_id": self.channels_root["id"]},
        ).json()
        active_child = self.client.post(
            "/api/v1/nodes",
            json={"name": "lox_tank_pressure", "type": "DATA", "parent_id": group["id"], "content": {"type": "float"}},
        ).json()
        archived_child = self.client.post(
            "/api/v1/nodes",
            json={"name": "old_sensor", "type": "DATA", "parent_id": group["id"], "content": {"type": "float"}},
        ).json()
        ws_item = self.client.post(
            "/api/v1/nodes",
            json={"name": "Overview", "type": "GRID", "parent_id": self.workspaces_root["id"]},
        ).json()

        # Archive one leaf child and one workspace item.
        self.assertEqual(
            self.client.patch(f"/api/v1/nodes/{archived_child['id']}", json={"archived": True}).status_code,
            200,
        )
        self.assertEqual(
            self.client.patch(f"/api/v1/nodes/{ws_item['id']}", json={"archived": True}).status_code,
            200,
        )

        # Default list filters archived=false.
        active_channels = self.client.get("/api/v1/nodes", params={"tree": "Channels"}).json()
        self.assertEqual({n["name"] for n in active_channels}, {"Channels", "Propulsion", "lox_tank_pressure"})

        # archived=true returns only archived nodes (scoped by tree if provided).
        archived_channels = self.client.get("/api/v1/nodes", params={"tree": "Channels", "archived": True}).json()
        self.assertEqual([n["name"] for n in archived_channels], ["old_sensor"])

        all_archived = self.client.get("/api/v1/nodes", params={"archived": True}).json()
        self.assertEqual({n["name"] for n in all_archived}, {"old_sensor", "Overview"})

        # Direct GET by ID still returns archived node.
        direct = self.client.get(f"/api/v1/nodes/{archived_child['id']}")
        self.assertEqual(direct.status_code, 200)
        self.assertTrue(direct.json()["archived"])

        # Archiving the parent group hides both the group and its non-archived children from default list.
        self.assertEqual(
            self.client.patch(f"/api/v1/nodes/{group['id']}", json={"archived": True}).status_code,
            200,
        )
        self.assertEqual(
            [n["name"] for n in self.client.get("/api/v1/nodes", params={"tree": "Channels"}).json()],
            ["Channels"],
        )
        self.assertEqual(
            [n["name"] for n in self.client.get("/api/v1/nodes", params={"tree": "Channels", "type": ["DATA"]}).json()],
            [],
        )
        self.assertEqual(
            {n["name"] for n in self.client.get("/api/v1/nodes").json()},
            {"Workspaces", "Channels", "Devices"},
        )
        # archived=true still surfaces explicitly archived nodes in the tree.
        self.assertEqual(
            {n["name"] for n in self.client.get("/api/v1/nodes", params={"tree": "Channels", "archived": True}).json()},
            {"Propulsion", "old_sensor"},
        )

        # Unarchiving the group restores the group and its non-archived child while keeping old_sensor archived.
        unarchived = self.client.patch(f"/api/v1/nodes/{group['id']}", json={"archived": False})
        self.assertEqual(unarchived.status_code, 200)
        self.assertFalse(unarchived.json()["archived"])
        self.assertEqual(
            {n["name"] for n in self.client.get("/api/v1/nodes", params={"tree": "Channels"}).json()},
            {"Channels", "Propulsion", "lox_tank_pressure"},
        )
        self.assertEqual(
            [n["name"] for n in self.client.get("/api/v1/nodes", params={"tree": "Channels", "archived": True}).json()],
            ["old_sensor"],
        )
        # Unarchiving the leaf child brings it back too.
        self.assertEqual(
            self.client.patch(f"/api/v1/nodes/{archived_child['id']}", json={"archived": False}).status_code,
            200,
        )
        self.assertEqual(
            {n["name"] for n in self.client.get("/api/v1/nodes", params={"tree": "Channels"}).json()},
            {"Channels", "Propulsion", "lox_tank_pressure", "old_sensor"},
        )
        self.assertEqual(active_child["id"], next(n["id"] for n in active_channels if n["name"] == "lox_tank_pressure"))

    def test_patch_validation_and_reparenting(self) -> None:
        # 404 on unknown node.
        self.assertEqual(self.client.patch(f"/api/v1/nodes/{uuid4()}", json={"archived": True}).status_code, 404)

        # 422 on modifying ROOT.
        self.assertEqual(
            self.client.patch(f"/api/v1/nodes/{self.channels_root['id']}", json={"archived": True}).status_code,
            422,
        )

        g1 = self.client.post(
            "/api/v1/nodes",
            json={"name": "G1", "type": "GROUP", "parent_id": self.channels_root["id"]},
        ).json()
        g2 = self.client.post(
            "/api/v1/nodes",
            json={"name": "G2", "type": "GROUP", "parent_id": g1["id"]},
        ).json()
        ch = self.client.post(
            "/api/v1/nodes",
            json={"name": "ch1", "type": "DATA", "parent_id": g1["id"], "content": {"type": "float"}},
        ).json()

        # Null on non-nullable fields rejected with 422.
        for field in ("name", "parent_id", "content", "archived"):
            resp = self.client.patch(f"/api/v1/nodes/{ch['id']}", json={field: None})
            self.assertEqual(resp.status_code, 422, f"Expected 422 for {field}=null")

        # Self-parenting and cycle rejected.
        self.assertEqual(self.client.patch(f"/api/v1/nodes/{g1['id']}", json={"parent_id": g1["id"]}).status_code, 422)
        self.assertEqual(self.client.patch(f"/api/v1/nodes/{g1['id']}", json={"parent_id": g2["id"]}).status_code, 422)

        # Moving across trees rejected.
        self.assertEqual(
            self.client.patch(f"/api/v1/nodes/{g2['id']}", json={"parent_id": self.workspaces_root["id"]}).status_code,
            422,
        )

        # Moving within the same tree succeeds.
        moved = self.client.patch(f"/api/v1/nodes/{ch['id']}", json={"parent_id": g2["id"]})
        self.assertEqual(moved.status_code, 200)
        self.assertEqual(moved.json()["parent_id"], g2["id"])

    def test_several_changes_are_all_made_or_none(self) -> None:
        def create(name: str, parent_id: str) -> str:
            body = {"name": name, "type": "GROUP", "parent_id": parent_id}
            return self.client.post("/api/v1/nodes", json=body).json()["id"]

        def read(id: str) -> tuple:
            node = self.client.get(f"/api/v1/nodes/{id}").json()
            return node["parent_id"], node["archived"]

        root = self.channels_root["id"]
        outer = create("Outer", root)
        inner = create("Inner", outer)
        changes = [{"id": inner, "parent_id": root}, {"id": outer, "archived": True}]
        for wrong, status in [({"id": str(uuid4()), "archived": True}, 404), ({"id": root, "archived": True}, 422), ({"id": root, "name": None}, 422)]:
            self.assertEqual(self.client.patch("/api/v1/nodes", json=[*changes, wrong]).status_code, status)
        self.assertEqual((read(inner), read(outer)), ((outer, False), (root, False)))
        self.assertEqual(self.client.patch("/api/v1/nodes", json=changes).status_code, 204)
        self.assertEqual((read(inner), read(outer)), ((root, False), (root, True)))
        # Each change sees the ones before it.
        circle = [{"id": outer, "parent_id": inner}, {"id": inner, "parent_id": outer}]
        self.assertEqual(self.client.patch("/api/v1/nodes", json=circle).status_code, 422)

    def test_channels_have_a_data_type_that_stays(self) -> None:
        def create(**content) -> dict:
            body = {"name": "c", "type": "COMMAND", "parent_id": self.channels_root["id"], "content": content}
            return self.client.post("/api/v1/nodes", json=body)

        for wrong in ({}, {"type": None}, {"type": "int32"}, {"type": ["bool"]}, {"type": "bool", "priority": "urgent"}):
            self.assertEqual(create(**wrong).status_code, 422, wrong)
        url = f"/api/v1/nodes/{create(type='bool').json()['id']}"
        for wrong in ({}, {"type": "float"}, {"type": "bool", "priority": None}):
            self.assertEqual(self.client.patch(url, json={"content": wrong}).status_code, 422, wrong)
        changed = self.client.patch(url, json={"content": {"type": "bool", "priority": "critical"}})
        self.assertEqual(changed.json()["content"], {"type": "bool", "priority": "critical"})

    def test_content_that_would_break_the_recorder_is_refused(self) -> None:
        def create(**content) -> dict:
            body = {"name": "c", "type": "COMMAND", "parent_id": self.channels_root["id"], "content": {"type": "bool", **content}}
            return self.client.post("/api/v1/nodes", json=body)

        for key in (["c"], {}, 1, "", "a b", "a\n", "x" * 129):
            self.assertEqual(create(key=key).status_code, 422, key)
        node = create(key="c", devices=None).json()
        self.assertEqual(node["content"], {"type": "bool", "key": "c"})
        url = f"/api/v1/nodes/{node['id']}"
        self.assertEqual(self.client.patch(url, json={"content": {"type": "bool", "key": ["c"]}}).status_code, 422)
        self.assertEqual(self.client.patch(url, json={"content": {"type": "bool", "key": "c"}}).status_code, 200)

    def test_requests_that_are_too_big_are_refused(self) -> None:
        body = {"name": "s", "type": "SCHEMATIC", "parent_id": self.workspaces_root["id"], "content": {"text": "x" * 10_000_000}}
        self.assertEqual(self.client.post("/api/v1/nodes", json=body).status_code, 413)

    def test_devices_get_an_id_that_stays(self) -> None:
        def create() -> dict:
            body = {"name": "d", "type": "DEVICE", "parent_id": self.devices_root["id"], "content": {"key": "1"}}
            return self.client.post("/api/v1/nodes", json=body).json()

        first, second = create(), create()
        self.assertRegex(first["content"]["key"], r"^[2-9][0-9]{9}$")
        self.assertNotEqual(first["content"], second["content"])
        url = f"/api/v1/nodes/{first['id']}"
        for wrong in ({}, second["content"]):
            self.assertEqual(self.client.patch(url, json={"content": wrong}).status_code, 422)
        described = first["content"] | {"description": "On the pad"}
        self.assertEqual(self.client.patch(url, json={"name": "Pad", "content": described}).json()["content"], described)
        body = {"name": "d", "type": "DEVICE", "parent_id": self.channels_root["id"]}
        self.assertEqual(self.client.post("/api/v1/nodes", json=body).status_code, 422)


if __name__ == "__main__":
    unittest.main()
