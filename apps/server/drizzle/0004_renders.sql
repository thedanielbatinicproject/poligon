CREATE TYPE "public"."render_state" AS ENUM('queued', 'running', 'succeeded', 'failed');--> statement-breakpoint
CREATE TYPE "public"."tex_engine" AS ENUM('pdflatex', 'xelatex', 'lualatex');--> statement-breakpoint
CREATE TABLE "document_renders" (
	"document_id" integer PRIMARY KEY NOT NULL,
	"state" "render_state" NOT NULL,
	"engine" "tex_engine" DEFAULT 'pdflatex' NOT NULL,
	"requested_by" integer,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"duration_ms" integer,
	"error" text,
	"diagnostics" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"log" text,
	"pdf_storage_key" text,
	"pdf_source_hash" text,
	"pdf_rendered_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "document_renders" ADD CONSTRAINT "document_renders_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_renders" ADD CONSTRAINT "document_renders_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;