import unittest
from items import list_items

class TestItems(unittest.TestCase):
    def test_list_items(self):
        data = [{"id": 1, "name": "Pen", "price": 2.5}]
        self.assertEqual(list_items(data), data)

if __name__ == "__main__":
    unittest.main()
