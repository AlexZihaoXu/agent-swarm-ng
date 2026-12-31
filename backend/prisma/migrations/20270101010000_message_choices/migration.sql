-- Questions with buttons (docs/message-replies.md#questions-with-buttons): the 2 to 4 labels an agent offered with its
-- message in the private chat (JSON array). Null: an ordinary message.
ALTER TABLE "Message" ADD COLUMN "choices" TEXT;
