import unittest
from handlers import create_event, reschedule_event, delete_event

class TestHandlers(unittest.TestCase):
    def test_create_event(self):
        self.assertEqual(create_event({"name": "Sync", "date": "2026-01-10"}), {"event": "Sync", "date": "2026-01-10"})

    def test_reschedule_event(self):
        self.assertEqual(reschedule_event({"name": "Sync", "new_date": "2026-01-12"}), {"event": "Sync", "new_date": "2026-01-12"})

    def test_invalid_date(self):
        with self.assertRaisesRegex(ValueError, "Invalid ISO date: bad"):
            create_event({"name": "Sync", "date": "bad"})
        with self.assertRaisesRegex(ValueError, "Invalid ISO date: nope"):
            reschedule_event({"name": "Sync", "new_date": "nope"})

    def test_delete_event(self):
        self.assertEqual(delete_event({"id": 42}), {"deleted": 42})

if __name__ == "__main__":
    unittest.main()
