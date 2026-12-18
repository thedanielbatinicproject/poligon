ALTER TABLE "documents" ADD COLUMN "share_token" text;--> statement-breakpoint
CREATE UNIQUE INDEX "documents_share_token_idx" ON "documents" USING btree ("share_token");