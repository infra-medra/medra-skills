def list_items(items):
    return [{"id": i["id"], "name": i["name"], "price": i["price"]} for i in items]
