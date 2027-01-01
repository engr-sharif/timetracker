# Workbench

Local-first consulting workspace: Vite, React 19, TypeScript, Tailwind v4, Zustand, IndexedDB. See README.md for the feature map.

## Commands
- `npm run dev`, `npm run build` (typecheck and build), `npm test` (vitest)
- Merging to `main` deploys the live site. Work on a branch and open a pull request.

## This repository is public
Never commit real project names, clients, references, addresses, PDFs or exported backups, and that includes tests, samples and commit messages. Use invented names ("Exampleville").

## Conventions
- No semicolons, single quotes, 2 spaces. UI copy is sentence case, plain and short.
- Date keys are `yyyy-MM-dd` strings handled through `src/lib/dates.ts`. Never `new Date('yyyy-MM-dd')`, which shifts a day in US time zones.
- New record types: add to `Collections` and `COLLECTIONS` in `src/store/types.ts`. Persistence, sync and Cloud pick them up.
- Reuse the kit in `src/components/ui`.

## Experience (`src/features/experience`)
- `model.ts`: dates, months, credit. `checks.ts`: Board rules and wording prompts. Both pure, both tested. Cite a source in `SOURCES` when a rule changes.
- `privacy.ts`: strips experience data from the gist. Anything new that copies an evidence file name or experience text into another collection must be stripped there too, with a test.
- `ExpLog.date` is when the work happened; `createdAt` is when it was typed.
- Months round down, and overlapping time counts once.
- AI drafting (`drafting.ts`) uses only the person's entries, never invents facts, and sends nothing until they press Send.
