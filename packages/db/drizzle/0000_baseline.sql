DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'vector') THEN
    CREATE EXTENSION IF NOT EXISTS vector;
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'vector extension not installed: %', SQLERRM;
END $$;
--> statement-breakpoint
CREATE TABLE "accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"provider_id" text NOT NULL,
	"account_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"password" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "accounts_provider_account_unique" UNIQUE("provider_id","account_id")
);
--> statement-breakpoint
CREATE TABLE "agent_chat_groups" (
	"agent_id" uuid NOT NULL,
	"group_id" uuid NOT NULL,
	CONSTRAINT "agent_chat_groups_agent_id_group_id_pk" PRIMARY KEY("agent_id","group_id")
);
--> statement-breakpoint
CREATE TABLE "agent_criteria" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agent_id" uuid NOT NULL,
	"question" text NOT NULL,
	"pass_description" text,
	"fail_description" text,
	"applies_when" text,
	"fail_below" real DEFAULT 0.2 NOT NULL,
	"pass_above" real DEFAULT 0.8 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"source_fix_draft_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_criteria_thresholds_check" CHECK (0 <= "agent_criteria"."fail_below" and "agent_criteria"."fail_below" <= "agent_criteria"."pass_above" and "agent_criteria"."pass_above" <= 1)
);
--> statement-breakpoint
CREATE TABLE "agent_drafts" (
	"agent_id" uuid PRIMARY KEY NOT NULL,
	"config" jsonb NOT NULL,
	"base" jsonb NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agent_failures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agent_id" uuid NOT NULL,
	"criterion_id" uuid,
	"name" text,
	"fixed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_failures_criterion_id_unique" UNIQUE("criterion_id"),
	CONSTRAINT "agent_failures_name_check" CHECK (num_nonnulls("agent_failures"."criterion_id", "agent_failures"."name") = 1)
);
--> statement-breakpoint
CREATE TABLE "agent_knowledge" (
	"agent_id" uuid NOT NULL,
	"collection_id" uuid NOT NULL,
	"mode" text DEFAULT 'search' NOT NULL,
	CONSTRAINT "agent_knowledge_agent_id_collection_id_pk" PRIMARY KEY("agent_id","collection_id"),
	CONSTRAINT "agent_knowledge_mode_check" CHECK ("agent_knowledge"."mode" in ('search','always'))
);
--> statement-breakpoint
CREATE TABLE "agent_mcp_tools" (
	"agent_id" uuid NOT NULL,
	"server_id" uuid NOT NULL,
	"tool_name" text NOT NULL,
	"needs_approval" boolean DEFAULT false NOT NULL,
	CONSTRAINT "agent_mcp_tools_agent_id_server_id_tool_name_pk" PRIMARY KEY("agent_id","server_id","tool_name")
);
--> statement-breakpoint
CREATE TABLE "agent_publications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agent_id" uuid NOT NULL,
	"build" jsonb NOT NULL,
	"names" jsonb NOT NULL,
	"published_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agent_run_calls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"duration_ms" integer,
	"status" text DEFAULT 'ok' NOT NULL,
	CONSTRAINT "agent_run_calls_kind_check" CHECK ("agent_run_calls"."kind" in ('tool','mcp','sub_agent','skill','memory','knowledge')),
	CONSTRAINT "agent_run_calls_status_check" CHECK ("agent_run_calls"."status" in ('ok','error','denied','interrupted'))
);
--> statement-breakpoint
CREATE TABLE "agent_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agent_id" uuid NOT NULL,
	"agent_version_id" uuid,
	"schedule_id" uuid,
	"user_id" uuid,
	"api_key_id" uuid,
	"replay_of_run_id" uuid,
	"source" text NOT NULL,
	"thread_id" text,
	"subject_id" text,
	"status" text DEFAULT 'ok' NOT NULL,
	"model" text,
	"duration_ms" integer NOT NULL,
	"steps" integer DEFAULT 0 NOT NULL,
	"tool_calls" integer DEFAULT 0 NOT NULL,
	"input_tokens" integer,
	"cached_input_tokens" integer,
	"output_tokens" integer,
	"cost_usd" double precision,
	"approvals_requested" integer DEFAULT 0 NOT NULL,
	"approvals_granted" integer DEFAULT 0 NOT NULL,
	"mcp_failures" jsonb,
	"warnings" jsonb,
	"memory_seen" jsonb,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_runs_source_check" CHECK ("agent_runs"."source" in ('dashboard','v1','mcp','schedule','chat','draft')),
	CONSTRAINT "agent_runs_status_check" CHECK ("agent_runs"."status" in ('ok','error','interrupted'))
);
--> statement-breakpoint
CREATE TABLE "agent_skills" (
	"agent_id" uuid NOT NULL,
	"skill_id" uuid NOT NULL,
	CONSTRAINT "agent_skills_agent_id_skill_id_pk" PRIMARY KEY("agent_id","skill_id")
);
--> statement-breakpoint
CREATE TABLE "agent_sub_agents" (
	"parent_id" uuid NOT NULL,
	"child_id" uuid NOT NULL,
	CONSTRAINT "agent_sub_agents_parent_id_child_id_pk" PRIMARY KEY("parent_id","child_id"),
	CONSTRAINT "agent_sub_agents_parent_child_check" CHECK ("agent_sub_agents"."parent_id" <> "agent_sub_agents"."child_id")
);
--> statement-breakpoint
CREATE TABLE "agent_tools" (
	"agent_id" uuid NOT NULL,
	"tool_id" uuid NOT NULL,
	CONSTRAINT "agent_tools_agent_id_tool_id_pk" PRIMARY KEY("agent_id","tool_id")
);
--> statement-breakpoint
CREATE TABLE "agent_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agent_id" uuid NOT NULL,
	"hash" text NOT NULL,
	"snapshot" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_versions_agent_id_hash_unique" UNIQUE("agent_id","hash")
);
--> statement-breakpoint
CREATE TABLE "agents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"description" text,
	"model" text NOT NULL,
	"system_prompt" text,
	"max_steps" integer DEFAULT 20 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"record_traffic" boolean DEFAULT false NOT NULL,
	"auto_evaluate" boolean DEFAULT true NOT NULL,
	"chat_access" text DEFAULT 'none' NOT NULL,
	"show_reasoning" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agents_name_unique" UNIQUE("name"),
	CONSTRAINT "agents_slug_unique" UNIQUE("slug"),
	CONSTRAINT "agents_chat_access_check" CHECK ("agents"."chat_access" in ('none','everyone','groups'))
);
--> statement-breakpoint
CREATE TABLE "api_key_agents" (
	"api_key_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	CONSTRAINT "api_key_agents_api_key_id_agent_id_pk" PRIMARY KEY("api_key_id","agent_id")
);
--> statement-breakpoint
CREATE TABLE "api_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"owner_user_id" uuid,
	"created_by_user_id" uuid,
	"token_hash" text NOT NULL,
	"token_prefix" text NOT NULL,
	"all_agents" boolean DEFAULT false NOT NULL,
	"monthly_limit_usd" double precision,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "api_keys_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "api_keys_kind_check" CHECK ("api_keys"."kind" in ('personal','service')),
	CONSTRAINT "api_keys_owner_check" CHECK (("api_keys"."kind" = 'personal') = ("api_keys"."owner_user_id" is not null)),
	CONSTRAINT "api_keys_service_scope_check" CHECK ("api_keys"."kind" = 'personal' or not "api_keys"."all_agents"),
	CONSTRAINT "api_keys_monthly_limit_check" CHECK ("api_keys"."monthly_limit_usd" is null or ("api_keys"."kind" = 'service' and "api_keys"."monthly_limit_usd" >= 0))
);
--> statement-breakpoint
CREATE TABLE "attachment_blobs" (
	"sha256" text PRIMARY KEY NOT NULL,
	"media_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"bytes" "bytea",
	"storage_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attachment_blobs_stored_check" CHECK (("attachment_blobs"."bytes" is null) <> ("attachment_blobs"."storage_key" is null))
);
--> statement-breakpoint
CREATE TABLE "chat_attachments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"chat_id" uuid NOT NULL,
	"sha256" text NOT NULL,
	"filename" text NOT NULL,
	"media_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chat_folders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chat_messages" (
	"chat_id" uuid NOT NULL,
	"id" text NOT NULL,
	"seq" bigserial NOT NULL,
	"role" text NOT NULL,
	"parts" jsonb NOT NULL,
	"run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_messages_chat_id_id_pk" PRIMARY KEY("chat_id","id"),
	CONSTRAINT "chat_messages_role_check" CHECK ("chat_messages"."role" in ('user','assistant','system'))
);
--> statement-breakpoint
CREATE TABLE "chats" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"agent_id" uuid,
	"folder_id" uuid,
	"title" text DEFAULT 'New chat' NOT NULL,
	"pinned" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fix_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"message_id" text NOT NULL,
	"anchor" jsonb NOT NULL,
	"category" text NOT NULL,
	"rationale" text NOT NULL,
	"proposed_value" text,
	"status" text DEFAULT 'open' NOT NULL,
	"failure_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fix_drafts_category_check" CHECK ("fix_drafts"."category" in ('prompt','tool_definition','tool_policy','missing_tool','model','other')),
	CONSTRAINT "fix_drafts_status_check" CHECK ("fix_drafts"."status" in ('open','dismissed','applied'))
);
--> statement-breakpoint
CREATE TABLE "knowledge_chunks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"page" integer,
	"content" text NOT NULL,
	"embedding" real[] NOT NULL,
	"embedding_model" text NOT NULL,
	CONSTRAINT "knowledge_chunks_document_id_position_unique" UNIQUE("document_id","position")
);
--> statement-breakpoint
CREATE TABLE "knowledge_collections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "knowledge_collections_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "knowledge_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"collection_id" uuid NOT NULL,
	"filename" text NOT NULL,
	"media_type" text NOT NULL,
	"size" integer NOT NULL,
	"text" text,
	"pages" integer,
	"chars" integer,
	"status" text DEFAULT 'pending' NOT NULL,
	"error" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"claimed_at" timestamp with time zone,
	"claim_id" uuid,
	"embedding_model" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "knowledge_documents_media_type_check" CHECK ("knowledge_documents"."media_type" in ('application/pdf','text/markdown','text/plain')),
	CONSTRAINT "knowledge_documents_status_check" CHECK ("knowledge_documents"."status" in ('pending','processing','ready','failed'))
);
--> statement-breakpoint
CREATE TABLE "knowledge_files" (
	"document_id" uuid PRIMARY KEY NOT NULL,
	"bytes" "bytea" NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mcp_servers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"server_url" text NOT NULL,
	"auth_config" jsonb,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mcp_tool_marks" (
	"server_id" uuid NOT NULL,
	"tool_name" text NOT NULL,
	"read_only" boolean,
	"description" text,
	CONSTRAINT "mcp_tool_marks_server_id_tool_name_pk" PRIMARY KEY("server_id","tool_name"),
	CONSTRAINT "mcp_tool_marks_value_check" CHECK ("mcp_tool_marks"."read_only" is not null or "mcp_tool_marks"."description" is not null)
);
--> statement-breakpoint
CREATE TABLE "memory_compactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"partition_key" text NOT NULL,
	"from_revision" integer NOT NULL,
	"to_revision" integer,
	"model" text NOT NULL,
	"input_tokens" integer,
	"output_tokens" integer,
	"operations" jsonb,
	"status" text NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "memory_compactions_status_check" CHECK ("memory_compactions"."status" in ('running','applied','failed'))
);
--> statement-breakpoint
CREATE TABLE "memory_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"partition_key" text NOT NULL,
	"short_id" text NOT NULL,
	"pinned" boolean DEFAULT false NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "memory_entries_store_id_partition_key_short_id_unique" UNIQUE("store_id","partition_key","short_id")
);
--> statement-breakpoint
CREATE TABLE "memory_entry_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entry_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"op" text NOT NULL,
	"content" text,
	"run_id" uuid,
	"author" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "memory_entry_versions_op_check" CHECK ("memory_entry_versions"."op" in ('add','update','delete','compaction','restore')),
	CONSTRAINT "memory_entry_versions_author_check" CHECK ("memory_entry_versions"."author" in ('agent','human','compaction'))
);
--> statement-breakpoint
CREATE TABLE "memory_partitions" (
	"store_id" uuid NOT NULL,
	"partition_key" text NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"chars" integer DEFAULT 0 NOT NULL,
	"next_entry_number" integer DEFAULT 1 NOT NULL,
	"compacted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "memory_partitions_store_id_partition_key_pk" PRIMARY KEY("store_id","partition_key")
);
--> statement-breakpoint
CREATE TABLE "memory_proposals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"partition_key" text NOT NULL,
	"op" text NOT NULL,
	"entry_id" uuid,
	"content" text,
	"base_revision" integer NOT NULL,
	"run_id" uuid,
	"status" text DEFAULT 'pending' NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "memory_proposals_op_check" CHECK ("memory_proposals"."op" in ('add','update','delete')),
	CONSTRAINT "memory_proposals_status_check" CHECK ("memory_proposals"."status" in ('pending','approved','rejected'))
);
--> statement-breakpoint
CREATE TABLE "memory_stores" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"scope" text NOT NULL,
	"owner_agent_id" uuid NOT NULL,
	"memory_key" text,
	"purpose" text NOT NULL,
	"char_limit" integer DEFAULT 8000 NOT NULL,
	"require_approval" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "memory_stores_owner_agent_id_scope_unique" UNIQUE("owner_agent_id","scope"),
	CONSTRAINT "memory_stores_scope_check" CHECK ("memory_stores"."scope" in ('agent','agent_subject','custom')),
	CONSTRAINT "memory_stores_memory_key_check" CHECK (("memory_stores"."scope" = 'custom') = ("memory_stores"."memory_key" is not null)),
	CONSTRAINT "memory_stores_char_limit_check" CHECK ("memory_stores"."char_limit" between 1 and 20000)
);
--> statement-breakpoint
CREATE TABLE "monthly_spending" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"month" date NOT NULL,
	"user_id" uuid,
	"api_key_id" uuid,
	"cost_usd" double precision DEFAULT 0 NOT NULL,
	"unpriced_runs" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "monthly_spending_user_id_month_unique" UNIQUE("user_id","month"),
	CONSTRAINT "monthly_spending_api_key_id_month_unique" UNIQUE("api_key_id","month"),
	CONSTRAINT "monthly_spending_payer_check" CHECK (("monthly_spending"."user_id" is null) <> ("monthly_spending"."api_key_id" is null))
);
--> statement-breakpoint
CREATE TABLE "run_attachments" (
	"run_id" uuid NOT NULL,
	"sha256" text NOT NULL,
	CONSTRAINT "run_attachments_run_id_sha256_pk" PRIMARY KEY("run_id","sha256")
);
--> statement-breakpoint
CREATE TABLE "run_evaluations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"criterion_id" uuid NOT NULL,
	"question_snapshot" text NOT NULL,
	"p_pass" real,
	"p_applies" real,
	"status" text NOT NULL,
	"skip_reason" text,
	"error" text,
	"judge_model" text,
	"reviewed_verdict" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "run_evaluations_run_id_criterion_id_unique" UNIQUE("run_id","criterion_id"),
	CONSTRAINT "run_evaluations_status_check" CHECK ("run_evaluations"."status" in ('pass','fail','needs_review','not_applicable','skipped','error')),
	CONSTRAINT "run_evaluations_skip_reason_check" CHECK ("run_evaluations"."skip_reason" in ('too_long','awaiting_approval')),
	CONSTRAINT "run_evaluations_reviewed_verdict_check" CHECK ("run_evaluations"."reviewed_verdict" in ('pass','fail'))
);
--> statement-breakpoint
CREATE TABLE "run_feedback" (
	"run_id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"rating" text NOT NULL,
	"comment" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_at" timestamp with time zone,
	"reviewed_by_user_id" uuid,
	"failure_id" uuid,
	CONSTRAINT "run_feedback_rating_check" CHECK ("run_feedback"."rating" in ('up','down'))
);
--> statement-breakpoint
CREATE TABLE "run_transcripts" (
	"run_id" uuid PRIMARY KEY NOT NULL,
	"input" jsonb NOT NULL,
	"output" jsonb NOT NULL,
	"sub_agents" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "schedule_occurrences" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"schedule_id" uuid NOT NULL,
	"nominal_at" timestamp with time zone NOT NULL,
	"status" text NOT NULL,
	"reason" text,
	"run_id" uuid,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"heartbeat_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "schedule_occurrences_schedule_id_nominal_at_unique" UNIQUE("schedule_id","nominal_at"),
	CONSTRAINT "schedule_occurrences_status_check" CHECK ("schedule_occurrences"."status" in ('running','succeeded','failed','skipped_overlap','skipped_missed','blocked_preflight','interrupted'))
);
--> statement-breakpoint
CREATE TABLE "schedules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agent_id" uuid NOT NULL,
	"name" text NOT NULL,
	"frequency" text NOT NULL,
	"time_of_day" text NOT NULL,
	"weekday" integer,
	"start_date" date,
	"timezone" text NOT NULL,
	"input" text NOT NULL,
	"subject_id" text,
	"memory_key" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"next_run_at" timestamp with time zone,
	"consecutive_failures" integer DEFAULT 0 NOT NULL,
	"failing_since" timestamp with time zone,
	"paused_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "schedules_frequency_check" CHECK ("schedules"."frequency" in ('hourly','daily','weekdays','weekly','monthly')),
	CONSTRAINT "schedules_time_of_day_check" CHECK ("schedules"."time_of_day" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
	CONSTRAINT "schedules_weekday_check" CHECK (("schedules"."frequency" = 'weekly') = ("schedules"."weekday" is not null) and ("schedules"."weekday" is null or "schedules"."weekday" between 0 and 6)),
	CONSTRAINT "schedules_start_date_check" CHECK ("schedules"."frequency" <> 'monthly' or "schedules"."start_date" is not null),
	CONSTRAINT "schedules_consecutive_failures_check" CHECK ("schedules"."consecutive_failures" >= 0)
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sessions_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"id" text PRIMARY KEY DEFAULT 'singleton' NOT NULL,
	"track_dashboard_runs" boolean DEFAULT true NOT NULL,
	"track_v1_runs" boolean DEFAULT false NOT NULL,
	"track_mcp_runs" boolean DEFAULT false NOT NULL,
	"track_schedule_runs" boolean DEFAULT true NOT NULL,
	"track_chat_runs" boolean DEFAULT true NOT NULL,
	"scheduler_heartbeat_at" timestamp with time zone,
	"agent_run_ttl_days" integer DEFAULT 180 NOT NULL,
	"transcript_ttl_days" integer DEFAULT 180 NOT NULL,
	"judge_model" text DEFAULT 'typesafe/jev-1.16' NOT NULL,
	"builder_model" text,
	"admit_new_users" boolean DEFAULT false NOT NULL,
	"monthly_limit_usd" double precision,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "settings_ttl_check" CHECK ("settings"."agent_run_ttl_days" >= 0),
	CONSTRAINT "settings_transcript_ttl_check" CHECK ("settings"."transcript_ttl_days" >= 0),
	CONSTRAINT "settings_monthly_limit_check" CHECK ("settings"."monthly_limit_usd" >= 0)
);
--> statement-breakpoint
CREATE TABLE "skills" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text NOT NULL,
	"content" text NOT NULL,
	"script" text,
	"input_schema" jsonb,
	"needs_approval" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "test_case_attachments" (
	"test_case_id" uuid NOT NULL,
	"sha256" text NOT NULL,
	CONSTRAINT "test_case_attachments_test_case_id_sha256_pk" PRIMARY KEY("test_case_id","sha256")
);
--> statement-breakpoint
CREATE TABLE "test_cases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agent_id" uuid NOT NULL,
	"source_run_id" uuid,
	"failure_id" uuid,
	"subject_id" text,
	"kind" text NOT NULL,
	"question" text,
	"pass_description" text,
	"fail_description" text,
	"applies_when" text,
	"fail_below" real,
	"pass_above" real,
	"message" text NOT NULL,
	"input" jsonb NOT NULL,
	"output" jsonb,
	"memory" jsonb NOT NULL,
	"saved_calls" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "test_cases_kind_check" CHECK ("test_cases"."kind" in ('failure','good','written')),
	CONSTRAINT "test_cases_question_check" CHECK (("test_cases"."kind" = 'good') = ("test_cases"."question" is null)),
	CONSTRAINT "test_cases_output_check" CHECK (("test_cases"."kind" = 'written') = ("test_cases"."output" is null))
);
--> statement-breakpoint
CREATE TABLE "test_results" (
	"test_case_id" uuid NOT NULL,
	"agent_version_id" uuid NOT NULL,
	"status" text NOT NULL,
	"p_pass" real,
	"reviewed_verdict" text,
	"output" jsonb NOT NULL,
	"calls" jsonb NOT NULL,
	"error" text,
	"duration_ms" integer NOT NULL,
	"input_tokens" integer,
	"output_tokens" integer,
	"cost_usd" double precision,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "test_results_test_case_id_agent_version_id_pk" PRIMARY KEY("test_case_id","agent_version_id"),
	CONSTRAINT "test_results_status_check" CHECK ("test_results"."status" in ('pass','fail','needs_review','unchecked','error')),
	CONSTRAINT "test_results_reviewed_verdict_check" CHECK ("test_results"."reviewed_verdict" in ('pass','fail'))
);
--> statement-breakpoint
CREATE TABLE "test_runs" (
	"agent_id" uuid PRIMARY KEY NOT NULL,
	"claim_id" uuid,
	"published_version_id" uuid NOT NULL,
	"draft_version_id" uuid,
	"total" integer NOT NULL,
	"done" integer DEFAULT 0 NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"heartbeat_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "tools" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text NOT NULL,
	"endpoint" text NOT NULL,
	"input_schema" jsonb NOT NULL,
	"needs_approval" boolean DEFAULT false NOT NULL,
	"read_only" boolean,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_group_members" (
	"group_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	CONSTRAINT "user_group_members_group_id_user_id_pk" PRIMARY KEY("group_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "user_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"monthly_limit_usd" double precision,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_groups_name_unique" UNIQUE("name"),
	CONSTRAINT "user_groups_monthly_limit_check" CHECK ("user_groups"."monthly_limit_usd" >= 0)
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"role" text DEFAULT 'pending' NOT NULL,
	"disabled" boolean DEFAULT false NOT NULL,
	"monthly_limit_usd" double precision,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email"),
	CONSTRAINT "users_role_check" CHECK ("users"."role" in ('admin','editor','user','pending')),
	CONSTRAINT "users_monthly_limit_check" CHECK ("users"."monthly_limit_usd" >= 0)
);
--> statement-breakpoint
CREATE TABLE "verifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_chat_groups" ADD CONSTRAINT "agent_chat_groups_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_chat_groups" ADD CONSTRAINT "agent_chat_groups_group_id_user_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."user_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_criteria" ADD CONSTRAINT "agent_criteria_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_criteria" ADD CONSTRAINT "agent_criteria_source_fix_draft_id_fix_drafts_id_fk" FOREIGN KEY ("source_fix_draft_id") REFERENCES "public"."fix_drafts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_drafts" ADD CONSTRAINT "agent_drafts_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_drafts" ADD CONSTRAINT "agent_drafts_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_failures" ADD CONSTRAINT "agent_failures_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_failures" ADD CONSTRAINT "agent_failures_criterion_id_agent_criteria_id_fk" FOREIGN KEY ("criterion_id") REFERENCES "public"."agent_criteria"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_knowledge" ADD CONSTRAINT "agent_knowledge_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_knowledge" ADD CONSTRAINT "agent_knowledge_collection_id_knowledge_collections_id_fk" FOREIGN KEY ("collection_id") REFERENCES "public"."knowledge_collections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_mcp_tools" ADD CONSTRAINT "agent_mcp_tools_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_mcp_tools" ADD CONSTRAINT "agent_mcp_tools_server_id_mcp_servers_id_fk" FOREIGN KEY ("server_id") REFERENCES "public"."mcp_servers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_publications" ADD CONSTRAINT "agent_publications_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_publications" ADD CONSTRAINT "agent_publications_published_by_users_id_fk" FOREIGN KEY ("published_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_run_calls" ADD CONSTRAINT "agent_run_calls_run_id_agent_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."agent_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_agent_version_id_agent_versions_id_fk" FOREIGN KEY ("agent_version_id") REFERENCES "public"."agent_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_schedule_id_schedules_id_fk" FOREIGN KEY ("schedule_id") REFERENCES "public"."schedules"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_api_key_id_api_keys_id_fk" FOREIGN KEY ("api_key_id") REFERENCES "public"."api_keys"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_replay_of_run_id_agent_runs_id_fk" FOREIGN KEY ("replay_of_run_id") REFERENCES "public"."agent_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_skills" ADD CONSTRAINT "agent_skills_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_skills" ADD CONSTRAINT "agent_skills_skill_id_skills_id_fk" FOREIGN KEY ("skill_id") REFERENCES "public"."skills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_sub_agents" ADD CONSTRAINT "agent_sub_agents_parent_id_agents_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_sub_agents" ADD CONSTRAINT "agent_sub_agents_child_id_agents_id_fk" FOREIGN KEY ("child_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_tools" ADD CONSTRAINT "agent_tools_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_tools" ADD CONSTRAINT "agent_tools_tool_id_tools_id_fk" FOREIGN KEY ("tool_id") REFERENCES "public"."tools"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_versions" ADD CONSTRAINT "agent_versions_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_key_agents" ADD CONSTRAINT "api_key_agents_api_key_id_api_keys_id_fk" FOREIGN KEY ("api_key_id") REFERENCES "public"."api_keys"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_key_agents" ADD CONSTRAINT "api_key_agents_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_attachments" ADD CONSTRAINT "chat_attachments_chat_id_chats_id_fk" FOREIGN KEY ("chat_id") REFERENCES "public"."chats"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_attachments" ADD CONSTRAINT "chat_attachments_sha256_attachment_blobs_sha256_fk" FOREIGN KEY ("sha256") REFERENCES "public"."attachment_blobs"("sha256") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_folders" ADD CONSTRAINT "chat_folders_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_chat_id_chats_id_fk" FOREIGN KEY ("chat_id") REFERENCES "public"."chats"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_run_id_agent_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."agent_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chats" ADD CONSTRAINT "chats_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chats" ADD CONSTRAINT "chats_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chats" ADD CONSTRAINT "chats_folder_id_chat_folders_id_fk" FOREIGN KEY ("folder_id") REFERENCES "public"."chat_folders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fix_drafts" ADD CONSTRAINT "fix_drafts_run_id_agent_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."agent_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fix_drafts" ADD CONSTRAINT "fix_drafts_failure_id_agent_failures_id_fk" FOREIGN KEY ("failure_id") REFERENCES "public"."agent_failures"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_chunks" ADD CONSTRAINT "knowledge_chunks_document_id_knowledge_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."knowledge_documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_documents" ADD CONSTRAINT "knowledge_documents_collection_id_knowledge_collections_id_fk" FOREIGN KEY ("collection_id") REFERENCES "public"."knowledge_collections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_files" ADD CONSTRAINT "knowledge_files_document_id_knowledge_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."knowledge_documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_tool_marks" ADD CONSTRAINT "mcp_tool_marks_server_id_mcp_servers_id_fk" FOREIGN KEY ("server_id") REFERENCES "public"."mcp_servers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memory_compactions" ADD CONSTRAINT "memory_compactions_partition_fk" FOREIGN KEY ("store_id","partition_key") REFERENCES "public"."memory_partitions"("store_id","partition_key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memory_entries" ADD CONSTRAINT "memory_entries_partition_fk" FOREIGN KEY ("store_id","partition_key") REFERENCES "public"."memory_partitions"("store_id","partition_key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memory_entry_versions" ADD CONSTRAINT "memory_entry_versions_entry_id_memory_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."memory_entries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memory_entry_versions" ADD CONSTRAINT "memory_entry_versions_run_id_agent_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."agent_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memory_partitions" ADD CONSTRAINT "memory_partitions_store_id_memory_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."memory_stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memory_proposals" ADD CONSTRAINT "memory_proposals_entry_id_memory_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."memory_entries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memory_proposals" ADD CONSTRAINT "memory_proposals_run_id_agent_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."agent_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memory_proposals" ADD CONSTRAINT "memory_proposals_partition_fk" FOREIGN KEY ("store_id","partition_key") REFERENCES "public"."memory_partitions"("store_id","partition_key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memory_stores" ADD CONSTRAINT "memory_stores_owner_agent_id_agents_id_fk" FOREIGN KEY ("owner_agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monthly_spending" ADD CONSTRAINT "monthly_spending_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monthly_spending" ADD CONSTRAINT "monthly_spending_api_key_id_api_keys_id_fk" FOREIGN KEY ("api_key_id") REFERENCES "public"."api_keys"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_attachments" ADD CONSTRAINT "run_attachments_run_id_run_transcripts_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."run_transcripts"("run_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_attachments" ADD CONSTRAINT "run_attachments_sha256_attachment_blobs_sha256_fk" FOREIGN KEY ("sha256") REFERENCES "public"."attachment_blobs"("sha256") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_evaluations" ADD CONSTRAINT "run_evaluations_run_id_agent_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."agent_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_evaluations" ADD CONSTRAINT "run_evaluations_criterion_id_agent_criteria_id_fk" FOREIGN KEY ("criterion_id") REFERENCES "public"."agent_criteria"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_feedback" ADD CONSTRAINT "run_feedback_run_id_agent_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."agent_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_feedback" ADD CONSTRAINT "run_feedback_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_feedback" ADD CONSTRAINT "run_feedback_reviewed_by_user_id_users_id_fk" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_feedback" ADD CONSTRAINT "run_feedback_failure_id_agent_failures_id_fk" FOREIGN KEY ("failure_id") REFERENCES "public"."agent_failures"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_transcripts" ADD CONSTRAINT "run_transcripts_run_id_agent_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."agent_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_occurrences" ADD CONSTRAINT "schedule_occurrences_schedule_id_schedules_id_fk" FOREIGN KEY ("schedule_id") REFERENCES "public"."schedules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_occurrences" ADD CONSTRAINT "schedule_occurrences_run_id_agent_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."agent_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "test_case_attachments" ADD CONSTRAINT "test_case_attachments_test_case_id_test_cases_id_fk" FOREIGN KEY ("test_case_id") REFERENCES "public"."test_cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "test_case_attachments" ADD CONSTRAINT "test_case_attachments_sha256_attachment_blobs_sha256_fk" FOREIGN KEY ("sha256") REFERENCES "public"."attachment_blobs"("sha256") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "test_cases" ADD CONSTRAINT "test_cases_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "test_cases" ADD CONSTRAINT "test_cases_source_run_id_agent_runs_id_fk" FOREIGN KEY ("source_run_id") REFERENCES "public"."agent_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "test_results" ADD CONSTRAINT "test_results_test_case_id_test_cases_id_fk" FOREIGN KEY ("test_case_id") REFERENCES "public"."test_cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "test_results" ADD CONSTRAINT "test_results_agent_version_id_agent_versions_id_fk" FOREIGN KEY ("agent_version_id") REFERENCES "public"."agent_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "test_runs" ADD CONSTRAINT "test_runs_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "test_runs" ADD CONSTRAINT "test_runs_published_version_id_agent_versions_id_fk" FOREIGN KEY ("published_version_id") REFERENCES "public"."agent_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "test_runs" ADD CONSTRAINT "test_runs_draft_version_id_agent_versions_id_fk" FOREIGN KEY ("draft_version_id") REFERENCES "public"."agent_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_group_members" ADD CONSTRAINT "user_group_members_group_id_user_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."user_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_group_members" ADD CONSTRAINT "user_group_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "accounts_user_id_idx" ON "accounts" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "agent_chat_groups_group_id_idx" ON "agent_chat_groups" USING btree ("group_id");--> statement-breakpoint
CREATE INDEX "agent_criteria_agent_id_idx" ON "agent_criteria" USING btree ("agent_id");--> statement-breakpoint
CREATE INDEX "agent_failures_agent_id_idx" ON "agent_failures" USING btree ("agent_id");--> statement-breakpoint
CREATE INDEX "agent_knowledge_collection_id_idx" ON "agent_knowledge" USING btree ("collection_id");--> statement-breakpoint
CREATE INDEX "agent_mcp_tools_server_id_idx" ON "agent_mcp_tools" USING btree ("server_id");--> statement-breakpoint
CREATE INDEX "agent_publications_agent_id_created_at_idx" ON "agent_publications" USING btree ("agent_id","created_at");--> statement-breakpoint
CREATE INDEX "agent_run_calls_run_id_idx" ON "agent_run_calls" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "agent_run_calls_name_idx" ON "agent_run_calls" USING btree ("name");--> statement-breakpoint
CREATE INDEX "agent_runs_agent_id_idx" ON "agent_runs" USING btree ("agent_id");--> statement-breakpoint
CREATE INDEX "agent_runs_created_at_idx" ON "agent_runs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "agent_runs_source_idx" ON "agent_runs" USING btree ("source");--> statement-breakpoint
CREATE INDEX "agent_runs_thread_id_idx" ON "agent_runs" USING btree ("thread_id");--> statement-breakpoint
CREATE INDEX "agent_runs_subject_id_idx" ON "agent_runs" USING btree ("subject_id");--> statement-breakpoint
CREATE INDEX "agent_runs_agent_version_id_idx" ON "agent_runs" USING btree ("agent_version_id");--> statement-breakpoint
CREATE INDEX "agent_runs_schedule_id_idx" ON "agent_runs" USING btree ("schedule_id");--> statement-breakpoint
CREATE INDEX "agent_runs_user_id_idx" ON "agent_runs" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "agent_runs_api_key_id_idx" ON "agent_runs" USING btree ("api_key_id");--> statement-breakpoint
CREATE INDEX "agent_runs_replay_of_run_id_idx" ON "agent_runs" USING btree ("replay_of_run_id");--> statement-breakpoint
CREATE INDEX "agent_skills_skill_id_idx" ON "agent_skills" USING btree ("skill_id");--> statement-breakpoint
CREATE INDEX "agent_sub_agents_child_id_idx" ON "agent_sub_agents" USING btree ("child_id");--> statement-breakpoint
CREATE INDEX "agent_tools_tool_id_idx" ON "agent_tools" USING btree ("tool_id");--> statement-breakpoint
CREATE INDEX "api_key_agents_agent_id_idx" ON "api_key_agents" USING btree ("agent_id");--> statement-breakpoint
CREATE INDEX "api_keys_owner_user_id_idx" ON "api_keys" USING btree ("owner_user_id");--> statement-breakpoint
CREATE INDEX "attachment_blobs_last_used_at_idx" ON "attachment_blobs" USING btree ("last_used_at");--> statement-breakpoint
CREATE INDEX "chat_attachments_chat_id_idx" ON "chat_attachments" USING btree ("chat_id");--> statement-breakpoint
CREATE INDEX "chat_attachments_sha256_idx" ON "chat_attachments" USING btree ("sha256");--> statement-breakpoint
CREATE INDEX "chat_folders_user_id_idx" ON "chat_folders" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "chat_messages_chat_id_seq_idx" ON "chat_messages" USING btree ("chat_id","seq");--> statement-breakpoint
CREATE INDEX "chat_messages_run_id_idx" ON "chat_messages" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "chats_user_id_updated_at_idx" ON "chats" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE INDEX "chats_agent_id_idx" ON "chats" USING btree ("agent_id");--> statement-breakpoint
CREATE INDEX "chats_folder_id_idx" ON "chats" USING btree ("folder_id");--> statement-breakpoint
CREATE INDEX "fix_drafts_run_id_idx" ON "fix_drafts" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "fix_drafts_failure_id_idx" ON "fix_drafts" USING btree ("failure_id");--> statement-breakpoint
CREATE INDEX "fix_drafts_status_idx" ON "fix_drafts" USING btree ("status");--> statement-breakpoint
CREATE INDEX "knowledge_documents_collection_id_idx" ON "knowledge_documents" USING btree ("collection_id");--> statement-breakpoint
CREATE INDEX "knowledge_documents_waiting_idx" ON "knowledge_documents" USING btree ("created_at") WHERE "knowledge_documents"."status" in ('pending','processing');--> statement-breakpoint
CREATE INDEX "memory_entry_versions_entry_id_revision_idx" ON "memory_entry_versions" USING btree ("entry_id","revision");--> statement-breakpoint
CREATE INDEX "memory_entry_versions_run_id_idx" ON "memory_entry_versions" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "memory_proposals_run_id_idx" ON "memory_proposals" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "run_attachments_sha256_idx" ON "run_attachments" USING btree ("sha256");--> statement-breakpoint
CREATE INDEX "run_evaluations_criterion_id_idx" ON "run_evaluations" USING btree ("criterion_id");--> statement-breakpoint
CREATE INDEX "run_feedback_user_id_idx" ON "run_feedback" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "run_feedback_failure_id_idx" ON "run_feedback" USING btree ("failure_id");--> statement-breakpoint
CREATE INDEX "run_transcripts_created_at_idx" ON "run_transcripts" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "schedule_occurrences_run_id_idx" ON "schedule_occurrences" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "schedules_agent_id_idx" ON "schedules" USING btree ("agent_id");--> statement-breakpoint
CREATE INDEX "schedules_next_run_at_idx" ON "schedules" USING btree ("next_run_at") WHERE "schedules"."is_active";--> statement-breakpoint
CREATE INDEX "sessions_user_id_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "test_case_attachments_sha256_idx" ON "test_case_attachments" USING btree ("sha256");--> statement-breakpoint
CREATE INDEX "test_cases_agent_id_idx" ON "test_cases" USING btree ("agent_id");--> statement-breakpoint
CREATE INDEX "test_cases_subject_id_idx" ON "test_cases" USING btree ("subject_id");--> statement-breakpoint
CREATE UNIQUE INDEX "test_cases_source_run_id_failure_id_idx" ON "test_cases" USING btree ("source_run_id","failure_id");--> statement-breakpoint
CREATE UNIQUE INDEX "test_cases_good_source_run_id_idx" ON "test_cases" USING btree ("source_run_id") WHERE "test_cases"."failure_id" is null;--> statement-breakpoint
CREATE INDEX "test_results_agent_version_id_idx" ON "test_results" USING btree ("agent_version_id");--> statement-breakpoint
CREATE INDEX "user_group_members_user_id_idx" ON "user_group_members" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "verifications_identifier_idx" ON "verifications" USING btree ("identifier");