from dataclasses import dataclass, field


VALID_STATUSES = ("pending", "paid", "shipped", "cancelled")


@dataclass
class Order:
    order_id: str
    tenant_id: str
    amount_cents: int
    status: str = "pending"
    events: list[str] = field(default_factory=list)
