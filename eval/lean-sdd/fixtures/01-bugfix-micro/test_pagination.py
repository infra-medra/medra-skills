import unittest
from pagination import paginate

class TestPagination(unittest.TestCase):
    def test_first_page(self):
        items = list(range(1, 21))
        self.assertEqual(paginate(items, page=1, per_page=5), [1, 2, 3, 4, 5])

    def test_second_page(self):
        items = list(range(1, 21))
        self.assertEqual(paginate(items, page=2, per_page=5), [6, 7, 8, 9, 10])

if __name__ == "__main__":
    unittest.main()
