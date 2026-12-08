-- Parallel triage toggle and @mention interruptions (docs/message-interruption.md#parallel-triage).
ALTER TABLE "Agent" ADD COLUMN "parallelTriage" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Message" ADD COLUMN "interruptedWhile" TEXT;
