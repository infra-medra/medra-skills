def paginate(items, page=1, per_page=10):
    # Bug: page=1 skips the first item
    start = page * per_page if page == 1 else (page - 1) * per_page
    return items[start:start + per_page]
