-- Quiet checks at set times (docs/agent-time.md#quiet-checks): reminders at a clock time, and quiet ones, for agents granted them. Additive only.
ALTER TABLE "Agent" ADD COLUMN "quietChecks" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "AgentTimer" ADD COLUMN "at" TEXT NOT NULL DEFAULT '';
ALTER TABLE "AgentTimer" ADD COLUMN "days" TEXT NOT NULL DEFAULT '';
ALTER TABLE "AgentTimer" ADD COLUMN "quiet" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "AgentTimer" ADD COLUMN "lastNote" TEXT NOT NULL DEFAULT '';
ALTER TABLE "AgentTimer" ADD COLUMN "outcomes" TEXT NOT NULL DEFAULT '[]';
ALTER TABLE "PendingTimerEvent" ADD COLUMN "timerId" TEXT;
