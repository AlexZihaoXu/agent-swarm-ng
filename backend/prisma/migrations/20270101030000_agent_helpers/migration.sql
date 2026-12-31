-- Helpers for side tasks (docs/agent-helpers.md): on for existing and new agents, the owner's switch.
ALTER TABLE "Agent" ADD COLUMN "helpersEnabled" BOOLEAN NOT NULL DEFAULT true;
