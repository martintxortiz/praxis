import runpy
import unittest
from pathlib import Path


class RulesTests(unittest.TestCase):
    def test_the_web_client_and_the_device_have_the_rules_of_the_api(self) -> None:
        files = runpy.run_path(str(Path(__file__).parents[1] / "scripts/write_rules.py"))["FILES"]
        for path, content in files.items():
            self.assertEqual(path.read_text(encoding="utf8"), content, f"Run scripts/write_rules.py: {path} is out of date")


if __name__ == "__main__":
    unittest.main()
