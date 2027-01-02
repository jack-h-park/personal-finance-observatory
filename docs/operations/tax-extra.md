# Extra tax view (`/taxes/extra`)

Shows amounts the owner copied from their returns: the extra tax a fuller filing costs, split into PFIC funds, ISA and the children's returns. Corrections found in review are listed apart and are not part of the total. The screen only reads the file. No estimate or plan uses it.

The file is `tax-extra.json` in the finance state directory (override: `STOCK_TAX_EXTRA_PATH` or `FINANCE_TAX_EXTRA_PATH`). It holds private figures and is never committed. Start from [the synthetic example](../../examples/tax-extra.synthetic.json).

| Field | Meaning |
|---|---|
| `asOf` | The date the figures were copied. |
| `ownerShare` | Per year, the part of the total the owner pays after an employer settlement (0 to 1). A year without it shows as unknown. |
| `items[].group` | `pfic`, `isa`, `children`, or `correction`. |
| `items[].federalUsd`, `stateUsd` | Extra tax. A negative amount reduces the total. `stateUsd: null` means not worked out. |
| `items[].status` | `filed`, `pending` (an amendment is expected) or `estimate`. |
| `items[].source` | The document the amount comes from. |
| `items[].laterReductionUsd` | Optional estimate of tax a later sale may save. |
| `items[].ownerShare` | Optional. Overrides the year's share, for tax no employer settles. |

A missing file shows an empty screen. An unreadable or invalid file shows an error and no figures.
