-- Messages written in the same millisecond keep their order (chat history, support inbox).
ALTER TABLE "Message" ADD COLUMN "seq" SERIAL NOT NULL;
