DROP INDEX "files_document_idx";--> statement-breakpoint
ALTER TABLE "document_versions" ADD COLUMN "label" text;--> statement-breakpoint
CREATE UNIQUE INDEX "files_document_name_idx" ON "files" USING btree ("document_id","original_name");