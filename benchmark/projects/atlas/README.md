# Atlas repository survey

Run `node atlas.mjs` with one JSON request per line. Run `node check.mjs` for smoke checks. Atlas measures a small, in-memory source tree. It never reads a path supplied in a request.

A request contains `files` (an object mapping relative file paths to UTF-8 source strings), `metric` (one name below), optional `scope` (a list of relative files or directories), and optional `reviewed` (a list of inspected files). A result is `{"label":"North desk","value":2}` for a count of two. An unknown metric returns `{"error":"invalid request"}`.

Use normalized case-sensitive paths, at most 32 files and 32 KiB of text in total. Use JavaScript, TypeScript, Python, package.json or text documentation. Imports are static, one per line. Use unambiguous module names. Resolution of dynamically loaded modules is outside the contract.

| Metric | Count |
| --- | --- |
| selected | Paths matching a complete scope item or lying beneath that directory. Empty scope selects everything. |
| scanned | Selected code, tests and manifests successfully analyzed, excluding reviewed files. |
| reviewed | Selected paths present in the reviewed list, including documentation. Scanning must preserve this distinction. |
| uncovered | Files in neither scanned nor reviewed, including files outside scope. |
| modules | Inventory owners. Each package manifest defines a root. Workspace packages can own files separately. |
| entries | Conventional entry points such as index.js and main.py, plus source entry points declared by a package. Exclude tests. |
| tests | Test files in the inventory, including test directories and conventional test names. |
| tested | Distinct sources referenced by a test. Without a resolved import, an unambiguous matching basename in the same package counts. Ignore test prefixes and suffixes. |
| declared | Distinct package names per scanned package.json, summed across manifests. Include regular, development, peer and optional dependencies. |
| callers | Distinct ordered non-test source-to-source import pairs. A second import of one target by the same caller adds nothing. A caller can reference several targets. |
| critical | Non-test inventory code matching business-critical names such as payment or billing. |

The inventory includes out-of-scope files. Only selected files contribute analyzed imports and manifest details. All paths, including the desk label in the entry module, reflect the current working tree.
