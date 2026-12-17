ALTER TABLE "tasks" ADD COLUMN "closed_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "tasks_created_by_idx" ON "tasks" USING btree ("created_by");--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_due_after_start" CHECK ("tasks"."due_at" is null or "tasks"."due_at" >= "tasks"."starts_at");