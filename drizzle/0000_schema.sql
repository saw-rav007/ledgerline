CREATE TABLE "accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	CONSTRAINT "accounts_code_unique" UNIQUE("code"),
	CONSTRAINT "accounts_type_check" CHECK ("accounts"."type" in ('asset','liability','revenue','contra_revenue','expense'))
);
--> statement-breakpoint
CREATE TABLE "journal_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seq" bigserial NOT NULL,
	"occurred_on" date NOT NULL,
	"kind" text NOT NULL,
	"source_ref" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"memo" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "journal_entries_seq_unique" UNIQUE("seq"),
	CONSTRAINT "journal_entries_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "journal_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entry_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"debit_cents" bigint DEFAULT 0 NOT NULL,
	"credit_cents" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "journal_lines_one_side_check" CHECK ("journal_lines"."debit_cents" >= 0 and "journal_lines"."credit_cents" >= 0 and (("journal_lines"."debit_cents" = 0) <> ("journal_lines"."credit_cents" = 0)))
);
--> statement-breakpoint
CREATE TABLE "audit_events" (
	"seq" bigint PRIMARY KEY NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"actor" text NOT NULL,
	"action" text NOT NULL,
	"payload" jsonb NOT NULL,
	"prev_hash" "bytea" NOT NULL,
	"hash" "bytea" NOT NULL,
	CONSTRAINT "audit_events_hash_unique" UNIQUE("hash")
);
--> statement-breakpoint
CREATE TABLE "bank_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"file_id" uuid NOT NULL,
	"line_sha256" text NOT NULL,
	"posted_on" date NOT NULL,
	"amount_cents" bigint NOT NULL,
	"trace_no" text,
	"payer_id" text,
	"bank_ref" text NOT NULL,
	"description" text NOT NULL,
	"raw" text NOT NULL,
	CONSTRAINT "bank_lines_line_sha256_unique" UNIQUE("line_sha256")
);
--> statement-breakpoint
CREATE TABLE "charges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"file_id" uuid NOT NULL,
	"line_sha256" text NOT NULL,
	"claim_id" text NOT NULL,
	"patient_token" text NOT NULL,
	"dos" date NOT NULL,
	"cpt" text NOT NULL,
	"billed_cents" bigint NOT NULL,
	"payer_id" text NOT NULL,
	CONSTRAINT "charges_line_sha256_unique" UNIQUE("line_sha256"),
	CONSTRAINT "charges_claim_id_unique" UNIQUE("claim_id")
);
--> statement-breakpoint
CREATE TABLE "import_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source" text NOT NULL,
	"file_sha256" text NOT NULL,
	"filename" text NOT NULL,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL,
	"rows_total" integer NOT NULL,
	"rows_ok" integer NOT NULL,
	"rows_quarantined" integer NOT NULL,
	CONSTRAINT "import_files_file_sha256_unique" UNIQUE("file_sha256"),
	CONSTRAINT "import_files_source_check" CHECK ("import_files"."source" in ('bank','remit','charges'))
);
--> statement-breakpoint
CREATE TABLE "quarantine" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"file_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"reason" text NOT NULL,
	"raw" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "remit_adjustments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"remit_claim_id" uuid NOT NULL,
	"group_code" text NOT NULL,
	"reason_code" text NOT NULL,
	"amount_cents" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "remit_claims" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"remit_id" uuid NOT NULL,
	"clp_index" integer NOT NULL,
	"claim_id" text NOT NULL,
	"status_code" text NOT NULL,
	"billed_cents" bigint NOT NULL,
	"paid_cents" bigint NOT NULL,
	"patient_resp_cents" bigint NOT NULL,
	"patient_token" text,
	"dos" date,
	"cpt" text,
	CONSTRAINT "remit_claims_remit_id_clp_index_unique" UNIQUE("remit_id","clp_index")
);
--> statement-breakpoint
CREATE TABLE "remit_plb" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"remit_id" uuid NOT NULL,
	"plb_index" integer NOT NULL,
	"reason" text NOT NULL,
	"amount_cents" bigint NOT NULL,
	"ref_claim_id" text,
	CONSTRAINT "remit_plb_remit_id_plb_index_unique" UNIQUE("remit_id","plb_index")
);
--> statement-breakpoint
CREATE TABLE "remits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"file_id" uuid NOT NULL,
	"trace_no" text NOT NULL,
	"payer_id" text NOT NULL,
	"paid_total_cents" bigint NOT NULL,
	"paid_on" date NOT NULL,
	CONSTRAINT "remits_trace_no_unique" UNIQUE("trace_no")
);
--> statement-breakpoint
CREATE TABLE "exceptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"type" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"amount_cents" bigint NOT NULL,
	"refs" jsonb NOT NULL,
	"suggestion" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"resolved_by_entry" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "exceptions_type_check" CHECK ("exceptions"."type" in ('UNMATCHED_DEPOSIT','UNMATCHED_REMIT','AMOUNT_MISMATCH','UNKNOWN_CLAIM','DUPLICATE_PAYMENT','RECOUPMENT','AMBIGUOUS_MATCH')),
	CONSTRAINT "exceptions_status_check" CHECK ("exceptions"."status" in ('open','resolved','ignored'))
);
--> statement-breakpoint
CREATE TABLE "matches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"left_id" uuid NOT NULL,
	"right_id" uuid NOT NULL,
	"score" integer NOT NULL,
	"method" text NOT NULL,
	"components" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "matches_kind_left_id_right_id_unique" UNIQUE("kind","left_id","right_id"),
	CONSTRAINT "matches_kind_check" CHECK ("matches"."kind" in ('deposit_remit','remit_claim_charge')),
	CONSTRAINT "matches_score_check" CHECK ("matches"."score" between 0 and 10000)
);
--> statement-breakpoint
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_entry_id_journal_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_lines" ADD CONSTRAINT "bank_lines_file_id_import_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."import_files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "charges" ADD CONSTRAINT "charges_file_id_import_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."import_files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quarantine" ADD CONSTRAINT "quarantine_file_id_import_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."import_files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "remit_adjustments" ADD CONSTRAINT "remit_adjustments_remit_claim_id_remit_claims_id_fk" FOREIGN KEY ("remit_claim_id") REFERENCES "public"."remit_claims"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "remit_claims" ADD CONSTRAINT "remit_claims_remit_id_remits_id_fk" FOREIGN KEY ("remit_id") REFERENCES "public"."remits"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "remit_plb" ADD CONSTRAINT "remit_plb_remit_id_remits_id_fk" FOREIGN KEY ("remit_id") REFERENCES "public"."remits"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "remits" ADD CONSTRAINT "remits_file_id_import_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."import_files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exceptions" ADD CONSTRAINT "exceptions_resolved_by_entry_journal_entries_id_fk" FOREIGN KEY ("resolved_by_entry") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "journal_entries_source_ref_idx" ON "journal_entries" USING btree ("source_ref");--> statement-breakpoint
CREATE INDEX "journal_entries_kind_idx" ON "journal_entries" USING btree ("kind");--> statement-breakpoint
CREATE INDEX "journal_lines_entry_idx" ON "journal_lines" USING btree ("entry_id");--> statement-breakpoint
CREATE INDEX "journal_lines_account_idx" ON "journal_lines" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "bank_lines_trace_no_idx" ON "bank_lines" USING btree ("trace_no");--> statement-breakpoint
CREATE INDEX "bank_lines_amount_cents_posted_on_idx" ON "bank_lines" USING btree ("amount_cents","posted_on");--> statement-breakpoint
CREATE INDEX "charges_patient_token_dos_cpt_idx" ON "charges" USING btree ("patient_token","dos","cpt");--> statement-breakpoint
CREATE INDEX "remit_claims_claim_id_idx" ON "remit_claims" USING btree ("claim_id");--> statement-breakpoint
CREATE INDEX "remits_payer_id_paid_on_idx" ON "remits" USING btree ("payer_id","paid_on");--> statement-breakpoint
CREATE INDEX "exceptions_status_type_idx" ON "exceptions" USING btree ("status","type");--> statement-breakpoint
CREATE INDEX "matches_kind_right_id_idx" ON "matches" USING btree ("kind","right_id");