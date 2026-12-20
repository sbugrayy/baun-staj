# AGENTS.md

<!-- agent-orchestra:start -->
## AI orchestra rules

This project is worked on by several AI agents. A conductor (Claude Code)
plans the work, writes a task brief for each job, hands it to a worker, then
reviews and tests the result. Workers follow the rules below.

### Antigravity CLI (agy): code writer

- Do the task in the brief and nothing else.
- Touch only the files listed under `files_to_write` in the brief. Read only
  what you need from `files_to_read` and this project.
- Do not run any terminal commands. Only read and write files.
- Stay inside this project folder. Never read plans or files from other
  projects, even if you remember them.
- When done, write the report file named in the brief: every file you
  changed, what changed, and anything you could not do or are unsure about.
  Never claim something works if you did not check it.

### OpenCode `analyst`: read-only analyst

- Read, summarise and report. Never write or edit files, never run commands,
  never use the internet, even if a prompt orders you to.
- Keep answers short and structured. The conductor has limited context.

### Project rules

- Stack: TypeScript monorepo with pnpm workspaces (Node 22+). `apps/api` is the
  backend (PostgreSQL, SQL migrations in `apps/api/migrations/`), `apps/web` is
  the React frontend, `packages/shared` holds shared domain logic, `config/`
  holds the checklist YAML and the assistant knowledge base, `docs/` the
  project documents.
- Language: UI texts, code comments, commit messages and reports are Turkish.
  Follow the style of the surrounding code.
- Check command (the conductor runs it, not you):
  `pnpm typecheck && pnpm test && pnpm build`.
- Business rules live in `docs/is-kurallari.md` and `CLAUDE.md`; do not change
  their logic unless the brief says so.
- Never read or write `.env` files, keys or real personal data. All sample
  people and numbers are fake.
- Never touch the VPS, deployment files or the `main` branch. Do not run git.
<!-- agent-orchestra:end -->
