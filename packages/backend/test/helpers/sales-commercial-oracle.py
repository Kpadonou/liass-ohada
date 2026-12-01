"""Independent verification of the approved D03 commercial policy for XOF.
This reproduces commercial HALF_UP steps, not a DGI calculation or legal rule.
"""
from decimal import Decimal, localcontext, ROUND_HALF_UP
import json
import sys

result = []
with localcontext() as context:
    context.prec = 100
    for line in json.load(sys.stdin):
        net = (Decimal(line['quantity']) * Decimal(line['unitPrice'])).quantize(Decimal(1), rounding=ROUND_HALF_UP)
        tax = (net * Decimal(line['taxRate']) / Decimal(100)).quantize(Decimal(1), rounding=ROUND_HALF_UP)
        result.append({'netMinor': str(net), 'taxMinor': str(tax), 'totalMinor': str(net + tax)})
json.dump(result, sys.stdout)
