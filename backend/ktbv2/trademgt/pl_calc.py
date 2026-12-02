"""P&L figures for a PL record, calculated the same way as the P&L screen (PL.jsx).

Purchase side expense (calculatePTotal): packing + commission + BL fees + BL collection
    + other charges + logistic cost + PF charges.
Sales side expense (calculateSTotal): commission + other charges + PF charges.
Total expense = purchase invoice + purchase expense + sales expense.
Profit = sales invoice - total expense.
"""


def _num(value):
    try:
        return float(value or 0)
    except (TypeError, ValueError):
        return 0.0


def _find_trade_product(trade_products, row):
    for tp in trade_products:
        if (str(tp.product_code) == str(row.product_code)
                and str(tp.product_name) == str(row.product_name)
                and str(tp.hs_code) == str(row.hs_code)):
            return tp
    return None


def _side(pf, sp, include_all):
    """Expense breakdown for one S&P. `include_all` False = sales side (only commission,
    other charges and PF charges count, as on the P&L screen)."""
    trade_products = list(sp.trn.trade_products.all())
    sp_products = list(sp.sp_product.all())

    commission = 0.0
    for row in sp_products:
        tp = _find_trade_product(trade_products, row)
        commission += _num(row.bl_qty) * _num(tp.commission_rate if tp else 0)

    other_charges = sum(_num(c.charge) for c in sp.sp_extra_charges.all())
    pf_charges = sum(_num(c.charge) for c in pf.pf_charges.all()) if pf else 0.0

    side = {
        'sp_id': sp.id,
        'trn': sp.trn.trn,
        'invoice_number': sp.invoice_number,
        'invoice_amount': _num(sp.invoice_amount),
        'bl_qty': sum(_num(r.bl_qty) for r in sp_products),
        'commission': commission,
        'other_charges': other_charges,
        'pf_charges': pf_charges,
        'pf_charge_items': [
            {'name': c.name, 'charge': _num(c.charge)} for c in pf.pf_charges.all()
        ] if pf else [],
        # Only counted on the purchase side; None on the sales side
        'packing': None,
        'bl_fees': None,
        'bl_collection_cost': None,
        'logistic_cost': None,
    }
    if include_all:
        side['packing'] = sum(_num(tp.total_packing_cost) for tp in trade_products)
        side['bl_fees'] = _num(sp.bl_fees)
        side['bl_collection_cost'] = _num(sp.bl_collection_cost)
        side['logistic_cost'] = _num(sp.logistic_cost)

    side['expense'] = sum(
        v for k, v in side.items()
        if k in ('commission', 'other_charges', 'pf_charges', 'packing',
                 'bl_fees', 'bl_collection_cost', 'logistic_cost') and v is not None
    )
    return side


def pl_summary(pl):
    """Return the P&L figures for one PL record."""
    sales_sp, purchase_sp = pl.sales_trn, pl.purchase_trn
    sales_pf = sales_sp.pfs.first()
    purchase_pf = purchase_sp.pfs.first()

    sales = _side(sales_pf, sales_sp, include_all=False)
    purchase = _side(purchase_pf, purchase_sp, include_all=True)

    total_expense = purchase['invoice_amount'] + purchase['expense'] + sales['expense']
    profit = sales['invoice_amount'] - total_expense
    profit_per_mt = profit / sales['bl_qty'] if sales['bl_qty'] else 0.0

    return {
        'id': pl.id,
        'remarks': pl.remarks,
        'sales': sales,
        'purchase': purchase,
        'total_expense': total_expense,
        'profit': profit,
        'profit_per_mt': profit_per_mt,
    }
