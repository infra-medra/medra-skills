import unittest
from storage import OrderStore
from service import OrderService


class TestOrderService(unittest.TestCase):
    def setUp(self):
        self.store = OrderStore()
        self.svc = OrderService(self.store)

    def test_create_and_ship(self):
        o = self.svc.create_order("o-1", "t-1", 5000)
        self.assertEqual(o.status, "pending")
        self.svc.ship_order("o-1", "t-1")
        self.assertEqual(self.store.get("o-1").status, "shipped")

    def test_cross_tenant_ship_rejected(self):
        self.svc.create_order("o-2", "t-1", 1000)
        with self.assertRaises(KeyError):
            self.svc.ship_order("o-2", "t-2")


if __name__ == "__main__":
    unittest.main()
