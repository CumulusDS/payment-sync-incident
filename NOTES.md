# Incident Response Notes

*(Please keep this concise—roughly 1 page max. We will use this as the starting point for our 30-minute live debrief.)*

## 1. Root Causes
- What caused the double-charges, dropped retries, ignored refund adjustments, and out-of-order failures?

## 2. Design Decisions & Trade-Offs
- What concurrency, idempotency, and out-of-order handling strategy did you choose?
- What key assumptions or behavioral changes did you make, and what alternatives did you reject?
- How does your solution behave under 200 webhooks/sec bursts today (SQLite) and when scaled to 3 stateless replicas next quarter? What breaks first at 10x load?

## 3. Production Readiness & Rollout
- What metrics, logs, or alerts would you add to catch regressions early?
- How would you roll out any schema or state-machine changes safely without downtime or breaking `src/reconciler.ts`?
