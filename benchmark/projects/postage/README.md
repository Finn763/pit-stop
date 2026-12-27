# Parcel desk

Run `node postage.mjs` with one JSON request per line. Run `node check.mjs` for the smoke checks.
For example, `{"parcels":[{"zone":"local","grams":250}]}` returns
`{"label":"North desk","items":[400],"total":400}`.

- A shipment has at least one parcel. Weights are whole grams from 1 through 30000.
- The first 500 grams cost 400 cents locally, 650 for regional and 900 for remote delivery. Use the zone names `local`, `regional`, and `remote`.
- Each additional started block of 500 grams costs 120 cents.
- Optional boolean `express` adds 250 cents to each parcel.
- Return item prices in input order. Subtract 100 cents once from the total for shipments of at least three parcels.
- An invalid request returns `{"error":"invalid request"}` and processing continues.
