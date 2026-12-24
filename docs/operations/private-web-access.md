# Private web access: intentional deployment constraint

The owner-operated private deployment sits behind a gateway that asks Tailscale who is connecting. Two kinds of account get in, and everyone else receives HTTP 403:

- **Owner:** no limits.
- **Trusted:** accounts the owner has marked as trusted. They read the **entire finance website**, including assets, tax history and evidence downloads, and change nothing.

Normal browser access is supported; an SSH tunnel is not required for everyday use. This restriction is an intended operating policy, not an application outage. Joining the tailnet does not grant finance access.

## Enforcement boundary

- The gateway decides from the connection's own source address, looked up in Tailscale. User-supplied forwarding headers do not establish authorization.
- For a trusted account the gateway passes GET and HEAD and refuses every other method, so a server action or a form post never reaches the application. A GET handler must therefore never change anything.
- `/mcp` is the owner's alone, for every method.
- The gateway sends the level in `X-Studio-Role` and replaces any value a client sent. The application uses it only to disable save buttons and explain why (`lib/viewer-role.ts`). It is display, not authorization.
- The application remains bound to loopback. Trusted same-host administration and health checks remain possible; this network policy does not isolate local administrators or processes sharing the service account.
- `FINANCE_MODE=private` selects private storage; it does **not** authenticate users or enforce this network policy. Public sample installations must not claim that this deployment restriction protects them automatically.
- Keep account identities, exact addresses, credentials and deployment manifests outside this public repository.

## Operator verification and changes

Persist the site rule in the gateway's startup configuration and verify the effective running rule. A runtime-only change is incomplete because a restart or reload from an older file can replace it. Preserve the previous site configuration for rollback and protect concurrent configuration updates.

After a change, verify: the owner can read and save; a trusted account can read and gets 403 on a save; any other account gets 403 on every page; the application is still bound to loopback. Distinguish policy checks from an actual request made on another person's physical device. Do not restart or deploy the application merely to change the gateway access rule.

The website includes an optional English/Korean notice in its common page layout. After verifying the gateway restriction, set `FINANCE_ACCESS_NOTICE=owner-devices` on the private deployment to display it throughout the site (the value keeps its original name). It is hidden in sample mode, when unset, and for unrecognized values. This setting labels an already enforced policy; it never creates a gateway rule, authenticates a user or enables writes. Do not enable the label on a deployment without the restriction.

Access approval does not enable tax-history writes, import financial records or prove settlement evidence complete. Those remain separate gates in the [tax-history workflow](tax-history.md) and [backup/recovery procedure](finance-state-backup-and-restore.md).
