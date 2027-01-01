# Accounts outside the app's data

Some accounts exist but the app collects no balances or records for them. List them under `unmanagedAccounts` in the account map (`data/accounts.local.json`; synthetic example in `data/accounts.local.example.json`) so that a filing list built from the app does not miss them.

Each entry has `institution`, `name`, `country` (two capital letters), `kind` (`cash`, `brokerage`, `crypto`, `pension` or `other`) and, optionally, `openedOn` and `closedOn` (`YYYY-MM-DD`). There are no balances.

`/accounts` names every entry and the filing that may need it, by country: an account in the United States may belong in the Korean foreign financial account report, one in Korea in the FBAR and Form 8938, one elsewhere in both. `/fbar` names the ones the FBAR may need and says its totals leave them out. `pnpm fbar:table` and the MCP `fbar_table` tool name them too, with no amounts. None of these decides that a filing is required.

`/fbar` and the table show the entries held during the selected year. `/accounts` leaves out an entry closed before 1 January of the previous year. An entry that cannot be read is counted in the warning, and so is a map that cannot be read. Adding the key changes the account map, so the inventory review reads as changed until the next ingest.
