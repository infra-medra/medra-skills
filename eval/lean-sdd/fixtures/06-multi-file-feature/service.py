from models import Order
from storage import OrderStore


class OrderService:
    def __init__(self, store: OrderStore):
        self.store = store
        self.refunds: list[tuple[str, int]] = []

    def create_order(self, order_id: str, tenant_id: str, amount_cents: int) -> Order:
        if amount_cents <= 0:
            raise ValueError("amount_cents must be positive")
        order = Order(order_id=order_id, tenant_id=tenant_id, amount_cents=amount_cents)
        order.events.append("created")
        self.store.save(order)
        return order

    def ship_order(self, order_id: str, tenant_id: str) -> Order:
        order = self.store.get(order_id)
        if order is None or order.tenant_id != tenant_id:
            raise KeyError("order not found")
        if order.status == "cancelled":
            raise ValueError("cannot ship cancelled order")
        order.status = "shipped"
        order.events.append("shipped")
        self.store.save(order)
        return order
