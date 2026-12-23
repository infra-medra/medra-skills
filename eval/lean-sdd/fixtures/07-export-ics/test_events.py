import unittest
from events import list_events

class TestEvents(unittest.TestCase):
    def test_list_events(self):
        data = [{"id": 1, "title": "Lunch", "start": "2026-01-15T12:00:00", "location": "Room 1"}]
        self.assertEqual(list_events(data), data)

if __name__ == "__main__":
    unittest.main()
