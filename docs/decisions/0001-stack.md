# 0001. Technology stack

Status: Accepted (2026-11-30, project owner)

## Context

The product needs live public results, an offline-capable timing console on a phone, role-based access, and a results engine that gives the same answer on the console and the public page ([product.md](../../product.md#quality-requirements)). The team is small and builds with the agent pipeline, so low operations work matters. Phase 2 adds a computer vision service.

## Options considered

### Option A: Next.js + Supabase + Vercel, with a separate Python CV service

- **Benefits:** one TypeScript codebase for console, admin and public pages; installable as a web app (PWA) on a timer's phone. Supabase gives Postgres, auth, realtime and row-level security, so live results need no self-run websocket server and roles are enforced in the database. Low operations work on Vercel and Supabase.
- **Costs and risks:** hosting costs grow with traffic; moving off later takes work. Offline sync must be built on the client.

### Option B: Self-hosted server with its own websocket layer

- **Benefits:** full control over hosting and costs.
- **Costs and risks:** more operations work and more code to write before the first live result.

## Decision

Option A, as the [spec](../product-spec.md#architecture-and-stack) recommends:

| Layer | Choice |
|---|---|
| Frontend | Next.js + TypeScript, installable web app (PWA) |
| Offline | IndexedDB queue with client-generated crossing IDs |
| Backend and database | Supabase (Postgres, Auth, Realtime, row-level security) |
| Results engine | Pure TypeScript functions shared by client and server |
| Hosting | Vercel + Supabase |
| CV service (Phase 2) | Python (FastAPI), OpenCV, a YOLO-class detector, PaddleOCR; GPU worker on demand |
| Media (Phase 2) | Object storage (Supabase Storage or S3), 30-day retention |

## Consequences

- Roles are enforced with row-level security policies, which need their own tests.
- The offline queue and idempotent sync are client work in Phase 1.
- The CV service only ever writes proposed crossings ([ADR 0002](0002-results-from-crossings.md)).
- Move hosting later if costs demand it; that needs a new ADR.
- The browser talks to Supabase through the official `@supabase/supabase-js` client, pinned to an exact version. Approved by the project owner on 2026-12-04.
