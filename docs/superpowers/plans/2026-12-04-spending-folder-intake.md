# Spending folder intake implementation plan

Mac Studio owns the private folder, workbook archive, review runner, and atomic
publisher. The folder is available independently of Codex and the owner's laptop.

- [x] Trace the existing workbook adapter and review-token publication gate.
- [x] Scan a dedicated inbox for stable files, retain originals by hash, and
  identify supported Samsung and BankSalad workbooks by their content.
- [x] Pair overlapping arrivals, replay exact matches safely, publish supported
  issuer rows, and preserve exceptions for review.
- [ ] Verify missing companions, repeated drops, overlap, and publication on
  Studio without rebooting.
- [ ] Expose intake state and durable owner decisions in Data Ops. Expand source
  contracts for other issuer formats after representative samples are verified.
- [ ] Extend independent auto review to the existing US feed using separate,
  issuer-backed transaction rules and the same exception workflow.
