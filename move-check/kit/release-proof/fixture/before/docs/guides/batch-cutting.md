# Batch cutting

One cut through several layers. It saves an hour for twelve sails, and it ruins twelve sails when the bottom layer slides.

## When it pays

| Layers | Cloth | Worth it |
|---|---|---|
| 2-4 | any | yes |
| 6 | light, new roll | yes, with weights |
| 8 or more | any | no: the lowest one is 3 mm smaller |

## The order of work

1. Lay the cloth with the printed side down, each layer the same way round.
2. Weights every 30 cm. Tobben's irons are heavier than the ones from the shop.
3. Cut the long edges first, while the pile still holds itself.
4. Number the layers before you lift them.

```python
def sails(cloth_cm, sail_cm, layers):
    """How many sails one lay gives, with 2 cm lost at each end."""
    return max(0, (cloth_cm - 4) // sail_cm) * layers

print(sails(310, 74, 3))   # 12
```

## Two people

One cuts, one holds. The one who holds decides when to stop. If two batches want the table, the one with the earlier day on its card goes first, and the other one hems.
