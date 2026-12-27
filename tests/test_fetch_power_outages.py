"""Запуск: python3 -m unittest discover tests"""
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import fetch_power_outages as fpo

MENU = {
    "type": "photo-grafic",
    "menuItems": [{
        "name": "Today",
        "rawHtml": "<p>Графік погодинних відключень на 22.12.2026</p>"
                   "<p>Інформація станом на 16:00 22.12.2026</p>"
                   "<p>Група 1.1. Електроенергії немає з 08:00 до 12:00.</p>",
    }],
}


class MainTest(unittest.TestCase):
    def run_main(self, payload):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "power-outages.json"
            with mock.patch.object(fpo, "OUT", out), mock.patch.object(fpo, "fetch", return_value=payload):
                self.assertEqual(fpo.main(), 0)
            return json.loads(out.read_text(encoding="utf-8")) if out.exists() else None

    def test_hydra_object_and_plain_list_give_same_result(self):
        from_object = self.run_main({"hydra:member": [MENU]})
        self.assertEqual(from_object["days"]["2026-12-22"]["groups"]["1.1"]["intervals"], [["08:00", "12:00"]])
        self.assertEqual(self.run_main([MENU]), from_object)

    def test_unexpected_payload_does_not_crash_or_write(self):
        for payload in ([], {}, None, "error", [None], [{"menuItems": None}], [{"menuItems": [None]}]):
            with self.subTest(payload=payload):
                self.assertIsNone(self.run_main(payload))


if __name__ == "__main__":
    unittest.main()
