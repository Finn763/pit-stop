# Stockroom

Run `node stockroom.mjs` for a JSON Lines stream of independent warehouse batches.
Run `node check.mjs` for smoke checks.

`{"stock":{"A":3},"operations":[{"op":"reserve","id":"p","lines":[{"sku":"A","units":2}]},{"op":"ship","id":"p"}]}`
returns `{"label":"North desk","events":["held","shipped"],"available":{"A":1},"low":[]}`.

## Batch rules

- Stock is a map from uppercase alphanumeric codes starting with a letter to nonnegative quantities. Counts and sums are safe integers. New codes start at zero.
- Process each operation in order and return one event per operation. All quantities in operations must be positive.
- `{"op":"restock","sku":"B","units":5}` adds available units and returns `added`.
- A reserve needs a nonempty order ID string and one or more lines. Combine quantities for the same code.
- Reserve all lines together. Return `short` with no state change if any quantity is unavailable. Otherwise deduct the stock and return `held`.
- A successful reservation owns its ID for the entire batch. Any later reservation with that ID returns `duplicate`.
- `ship` and `cancel` take an ID. Shipping closes the order and returns `shipped`. Cancellation restores every held unit, closes the order and returns `released`. Both return `unknown` for missing or closed orders.
- Report final available stock including depleted items. List codes with at most `limit` available in ascending order under `low`. The optional nonnegative limit defaults to zero.
- Invalid requests return `{"error":"invalid request"}` and processing continues.
