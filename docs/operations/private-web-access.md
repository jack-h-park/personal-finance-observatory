# Private web access: intentional deployment constraint

The owner-operated private deployment sits behind a gateway that asks Tailscale who is connecting. Two kinds of account get in, and everyone else receives HTTP 403:

- **Owner:** no limits.
- **Trusted:** accounts the owner has marked as trusted. They read the **entire finance website**, including assets, tax history and evidence downloads. They may change the spending budget, set the category of a purchase and review held spending entries one at a time, and nothing else.

Normal browser access is supported; an SSH tunnel is not required for everyday use. This restriction is an intended operating policy, not an application outage. Joining the tailnet does not grant finance access.

## Enforcement boundary

- The gateway decides from the connection's own source address, looked up in Tailscale. User-supplied forwarding headers do not establish authorization.
- For a trusted account the gateway passes GET and HEAD, plus POST to `/spending/budget`, `/spending/transactions` and `/api/spending-review`, and refuses everything else. A GET handler must therefore never change anything.
- The gateway cannot tell one server action from another: any action can be posted to any page's path. So the application decides too. Every server action starts with `assertMayChange()`, and the review route checks the level itself. Only what `TRUSTED_CHANGES` in `lib/viewer-role.ts` names is open to a trusted account; approving a whole statement batch is not. `tests/viewer-role.test.ts` fails when an action has no check. A new trusted change needs that list and the gateway's path list.
- `/mcp` is the owner's alone, for every method.
- The gateway sends the level in `X-Studio-Role` and replaces any value a client sent. A request without the header came from the host itself, because the application listens on loopback only, and counts as the operator. An unknown value may change nothing.
- The application remains bound to loopback. Trusted same-host administration and health checks remain possible; this network policy does not isolate local administrators or processes sharing the service account.
- `FINANCE_MODE=private` selects private storage; it does **not** authenticate users or enforce this network policy. Public sample installations must not claim that this deployment restriction protects them automatically.
- Keep account identities, exact addresses, credentials and deployment manifests outside this public repository.

## Operator verification and changes

Persist the site rule in the gateway's startup configuration and verify the effective running rule. A runtime-only change is incomplete because a restart or reload from an older file can replace it. Preserve the previous site configuration for rollback and protect concurrent configuration updates.

After a change, verify: the owner can read and save; a trusted account can read, can save the budget and a purchase's category, and gets 403 on any other save; any other account gets 403 on every page; the application is still bound to loopback. Distinguish policy checks from an actual request made on another person's physical device. Do not restart or deploy the application merely to change the gateway access rule.

The website includes an optional English/Korean notice in its common page layout. After verifying the gateway restriction, set `FINANCE_ACCESS_NOTICE=owner-devices` on the private deployment to display it throughout the site (the value keeps its original name). It is hidden in sample mode, when unset, and for unrecognized values. This setting labels an already enforced policy; it never creates a gateway rule, authenticates a user or enables writes. Do not enable the label on a deployment without the restriction.

Access approval does not enable tax-history writes, import financial records or prove settlement evidence complete. Those remain separate gates in the [tax-history workflow](tax-history.md) and [backup/recovery procedure](finance-state-backup-and-restore.md).
