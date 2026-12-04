# Payment Sync Service — Incident Response Exercise

Welcome! This repository contains a small TypeScript/Node.js service that ingests payment webhooks from a third-party payment processor, updates payment state, and writes accounting entries to a SQLite ledger.

Following a recent flash sale, our on-call team opened an incident ticket describing double-charges, missing retries, and accounting reconciliation drift. **Start by reading [INCIDENT_TICKET.md](./INCIDENT_TICKET.md).**

---

## Quick Start

Requires **Node.js 20+**.

```bash
npm install
npm test            # Run the existing unit/integration test suite
npm run replay      # Replay a realistic slice of the flash-sale incident traffic
npm run build       # Type-check with TypeScript
```

---

## Your Task (Time Budget: 2–3 Hours)

Please do **not** spend more than 2–3 hours on this exercise. We value clear diagnosis, targeted fixes, and honest trade-off analysis far more than polishing unrelated files or rewriting the entire service.

1. **Diagnose and fix** the root causes described in `INCIDENT_TICKET.md`.
2. **Verify your changes** with both `npm run replay` and new regression tests covering the incident failure modes.
3. **Complete [NOTES.md](./NOTES.md)** (1 page max) explaining your root-cause findings, design trade-offs, any legacy tests you changed, and how you would monitor and ship this safely to production.

---

## Important Guidelines

- **Source of Truth:** Treat `INCIDENT_TICKET.md` and downstream jobs like `src/reconciler.ts` as the source of truth for current business behavior. Some legacy unit tests in `tests/` may reflect outdated assumptions or temporary hotfixes—if you modify or remove an existing test, explain why in `NOTES.md`.
- **Keep Changes Targeted:** Avoid rewriting unrelated modules or changing external API payload formats unless required by the incident.
- **AI Tool Policy:** You are welcome to use AI coding assistants (such as Copilot, Cursor, Claude, or ChatGPT)—just as our engineers do in their daily work. You are fully responsible for the correctness, edge cases, and architectural trade-offs of your submission. We will walk through your code and extend it together during a **30-minute live debrief**.
