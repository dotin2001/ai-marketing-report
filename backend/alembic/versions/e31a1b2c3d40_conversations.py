"""Add report conversations without changing historical analysis jobs."""

from alembic import op
import sqlalchemy as sa

revision = "e31a1b2c3d40"
down_revision = "d23e4f5a6b70"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        "ALTER TABLE analysis_jobs ADD COLUMN execution_kind VARCHAR(32) DEFAULT 'report_analysis' NOT NULL, ADD COLUMN conversation_step_id UUID"
    )
    op.execute(
        "ALTER TABLE analysis_jobs ADD CONSTRAINT uq_analysis_jobs_conversation_step UNIQUE (conversation_step_id)"
    )
    op.execute(
        "ALTER TABLE analysis_jobs ADD CONSTRAINT ck_analysis_jobs_execution_binding CHECK ((execution_kind = 'report_analysis' AND conversation_step_id IS NULL) OR (execution_kind = 'conversation' AND conversation_step_id IS NOT NULL AND current_result_id IS NULL))"
    )
    op.execute(
        "ALTER TABLE analysis_jobs ADD CONSTRAINT uq_job_conversation_scope UNIQUE (id, conversation_step_id, report_id, owner_id)"
    )
    op.execute(
        "CREATE TABLE report_conversations (\n\treport_id UUID NOT NULL, \n\towner_id UUID NOT NULL, \n\trevision INTEGER NOT NULL, \n\tnext_message_ordinal INTEGER NOT NULL, \n\tupdated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL, \n\tcreated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL, \n\tCONSTRAINT pk_report_conversations PRIMARY KEY (report_id), \n\tCONSTRAINT fk_conversation_report FOREIGN KEY(report_id, owner_id) REFERENCES reports (id, owner_id) ON DELETE RESTRICT, \n\tCONSTRAINT uq_conversation_scope UNIQUE (report_id, owner_id), \n\tCONSTRAINT ck_report_conversations_positive_counters CHECK (revision > 0 AND next_message_ordinal > 0)\n)"
    )
    op.execute(
        "CREATE TABLE conversation_turns (\n\trevision INTEGER NOT NULL, \n\trequest TEXT NOT NULL, \n\tcommand_digest BYTEA NOT NULL, \n\tdataset_id UUID NOT NULL, \n\tmetric_result_set_id UUID NOT NULL, \n\tdraft_id UUID NOT NULL, \n\tcontext_turn_id UUID, \n\tlatest_step_id UUID, \n\tstatus VARCHAR(24) NOT NULL, \n\towner_id UUID NOT NULL, \n\treport_id UUID NOT NULL, \n\tid UUID DEFAULT gen_random_uuid() NOT NULL, \n\tcreated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL, \n\tCONSTRAINT pk_conversation_turns PRIMARY KEY (id), \n\tCONSTRAINT fk_turn_conversation FOREIGN KEY(report_id, owner_id) REFERENCES report_conversations (report_id, owner_id) ON DELETE RESTRICT, \n\tCONSTRAINT fk_turn_dataset FOREIGN KEY(dataset_id, report_id, owner_id) REFERENCES canonical_datasets (id, report_id, owner_id) ON DELETE RESTRICT, \n\tCONSTRAINT fk_turn_metrics FOREIGN KEY(metric_result_set_id, report_id, owner_id) REFERENCES metric_result_sets (id, report_id, owner_id) ON DELETE RESTRICT, \n\tCONSTRAINT fk_turn_draft FOREIGN KEY(draft_id, report_id, owner_id) REFERENCES report_drafts (id, report_id, owner_id) ON DELETE RESTRICT, \n\tCONSTRAINT fk_turn_context FOREIGN KEY(context_turn_id, report_id, owner_id) REFERENCES conversation_turns (id, report_id, owner_id) ON DELETE RESTRICT, \n\tCONSTRAINT uq_turn_scope UNIQUE (id, report_id, owner_id), \n\tCONSTRAINT uq_turn_dataset_scope UNIQUE (id, dataset_id, report_id, owner_id), \n\tCONSTRAINT uq_turn_command UNIQUE (report_id, command_digest), \n\tCONSTRAINT ck_conversation_turns_positive_revision CHECK (revision > 0), \n\tCONSTRAINT ck_conversation_turns_request_bounds CHECK (char_length(btrim(request)) BETWEEN 1 AND 2000), \n\tCONSTRAINT ck_conversation_turns_digest_size CHECK (octet_length(command_digest) = 32), \n\tCONSTRAINT ck_conversation_turns_status_allowed CHECK (status IN ('processing','awaiting_answer','completed','failed','abandoned','stale'))\n)"
    )
    op.execute(
        "CREATE UNIQUE INDEX uq_conversation_active_turn ON conversation_turns (report_id) WHERE status IN ('processing','awaiting_answer')"
    )
    op.execute(
        "CREATE TABLE conversation_steps (\n\tturn_id UUID NOT NULL, \n\tdataset_id UUID NOT NULL, \n\tordinal INTEGER NOT NULL, \n\taccepted_turn_revision INTEGER NOT NULL, \n\tquestion_set_revision INTEGER NOT NULL, \n\tinput_document JSONB NOT NULL, \n\tcommand_digest BYTEA NOT NULL, \n\tcomputation JSONB, \n\towner_id UUID NOT NULL, \n\treport_id UUID NOT NULL, \n\tid UUID DEFAULT gen_random_uuid() NOT NULL, \n\tcreated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL, \n\tCONSTRAINT pk_conversation_steps PRIMARY KEY (id), \n\tCONSTRAINT fk_step_turn FOREIGN KEY(turn_id, dataset_id, report_id, owner_id) REFERENCES conversation_turns (id, dataset_id, report_id, owner_id) ON DELETE RESTRICT, \n\tCONSTRAINT uq_step_scope UNIQUE (id, report_id, owner_id), \n\tCONSTRAINT uq_step_turn_scope UNIQUE (id, turn_id, report_id, owner_id), \n\tCONSTRAINT uq_step_dataset_scope UNIQUE (id, dataset_id, report_id, owner_id), \n\tCONSTRAINT uq_step_ordinal UNIQUE (turn_id, ordinal), \n\tCONSTRAINT uq_step_command UNIQUE (turn_id, command_digest), \n\tCONSTRAINT ck_conversation_steps_positive_counters CHECK (ordinal > 0 AND accepted_turn_revision > 0 AND question_set_revision > 0), \n\tCONSTRAINT ck_conversation_steps_input_bound CHECK (jsonb_typeof(input_document) = 'object' AND octet_length(input_document::text) <= 131072), \n\tCONSTRAINT ck_conversation_steps_computation_bound CHECK (computation IS NULL OR (jsonb_typeof(computation) = 'object' AND octet_length(computation::text) <= 16777216)), \n\tCONSTRAINT ck_conversation_steps_digest_size CHECK (octet_length(command_digest) = 32)\n)"
    )
    op.execute(
        "CREATE TABLE conversation_messages (\n\tturn_id UUID NOT NULL, \n\tstep_id UUID NOT NULL, \n\tordinal INTEGER NOT NULL, \n\trole VARCHAR(16) NOT NULL, \n\tkind VARCHAR(16) NOT NULL, \n\tcontent TEXT NOT NULL, \n\towner_id UUID NOT NULL, \n\treport_id UUID NOT NULL, \n\tid UUID DEFAULT gen_random_uuid() NOT NULL, \n\tcreated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL, \n\tCONSTRAINT pk_conversation_messages PRIMARY KEY (id), \n\tCONSTRAINT fk_message_step FOREIGN KEY(step_id, turn_id, report_id, owner_id) REFERENCES conversation_steps (id, turn_id, report_id, owner_id) ON DELETE RESTRICT, \n\tCONSTRAINT uq_message_ordinal UNIQUE (report_id, ordinal), \n\tCONSTRAINT uq_message_step_kind UNIQUE (step_id, kind), \n\tCONSTRAINT ck_conversation_messages_positive_ordinal CHECK (ordinal > 0), \n\tCONSTRAINT ck_conversation_messages_content_bound CHECK (char_length(btrim(content)) BETWEEN 1 AND 10000), \n\tCONSTRAINT ck_conversation_messages_role_kind CHECK ((role = 'user' AND kind IN ('request','answer')) OR (role = 'assistant' AND kind IN ('question','result','notice')))\n)"
    )
    op.execute(
        "CREATE INDEX ix_conversation_history ON conversation_messages (owner_id, report_id, ordinal)"
    )
    op.execute(
        "CREATE TABLE conversation_questions (\n\tturn_id UUID NOT NULL, \n\tstep_id UUID NOT NULL, \n\tslot VARCHAR(32) NOT NULL, \n\tanswer_kind VARCHAR(24) NOT NULL, \n\tprompt TEXT NOT NULL, \n\treason TEXT NOT NULL, \n\tconstraints_document JSONB NOT NULL, \n\towner_id UUID NOT NULL, \n\treport_id UUID NOT NULL, \n\tid UUID DEFAULT gen_random_uuid() NOT NULL, \n\tcreated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL, \n\tCONSTRAINT pk_conversation_questions PRIMARY KEY (id), \n\tCONSTRAINT fk_question_step FOREIGN KEY(step_id, turn_id, report_id, owner_id) REFERENCES conversation_steps (id, turn_id, report_id, owner_id) ON DELETE RESTRICT, \n\tCONSTRAINT uq_question_turn_scope UNIQUE (id, turn_id, report_id, owner_id), \n\tCONSTRAINT uq_question_slot UNIQUE (step_id, slot), \n\tCONSTRAINT ck_conversation_questions_slot_allowed CHECK (slot IN ('campaign','metric','date','comparison_ranges','grouping','scope_reduction','intent')), \n\tCONSTRAINT ck_conversation_questions_answer_kind_allowed CHECK (answer_kind IN ('single_choice','multi_choice','date_range','text')), \n\tCONSTRAINT ck_conversation_questions_text_bound CHECK (char_length(btrim(prompt)) BETWEEN 1 AND 2000 AND char_length(btrim(reason)) BETWEEN 1 AND 2000), \n\tCONSTRAINT ck_conversation_questions_constraints_bound CHECK (jsonb_typeof(constraints_document) = 'object' AND octet_length(constraints_document::text) <= 16384)\n)"
    )
    op.execute(
        "CREATE TABLE conversation_answers (\n\tturn_id UUID NOT NULL, \n\tquestion_id UUID NOT NULL, \n\tvalue JSONB NOT NULL, \n\towner_id UUID NOT NULL, \n\treport_id UUID NOT NULL, \n\tid UUID DEFAULT gen_random_uuid() NOT NULL, \n\tcreated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL, \n\tCONSTRAINT pk_conversation_answers PRIMARY KEY (id), \n\tCONSTRAINT fk_answer_question FOREIGN KEY(question_id, turn_id, report_id, owner_id) REFERENCES conversation_questions (id, turn_id, report_id, owner_id) ON DELETE RESTRICT, \n\tCONSTRAINT uq_question_answer UNIQUE (question_id), \n\tCONSTRAINT ck_conversation_answers_value_bound CHECK (jsonb_typeof(value) = 'object' AND octet_length(value::text) <= 16384)\n)"
    )
    op.execute(
        "CREATE TABLE conversation_results (\n\tturn_id UUID NOT NULL, \n\tstep_id UUID NOT NULL, \n\tjob_id UUID NOT NULL, \n\tdataset_id UUID NOT NULL, \n\toutcome VARCHAR(24) NOT NULL, \n\tdocument JSONB NOT NULL, \n\tcontent_hash BYTEA NOT NULL, \n\towner_id UUID NOT NULL, \n\treport_id UUID NOT NULL, \n\tid UUID DEFAULT gen_random_uuid() NOT NULL, \n\tcreated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL, \n\tCONSTRAINT pk_conversation_results PRIMARY KEY (id), \n\tCONSTRAINT fk_result_step_turn FOREIGN KEY(step_id, turn_id, report_id, owner_id) REFERENCES conversation_steps (id, turn_id, report_id, owner_id) ON DELETE RESTRICT, \n\tCONSTRAINT fk_result_step_dataset FOREIGN KEY(step_id, dataset_id, report_id, owner_id) REFERENCES conversation_steps (id, dataset_id, report_id, owner_id) ON DELETE RESTRICT, \n\tCONSTRAINT fk_result_job FOREIGN KEY(job_id, step_id, report_id, owner_id) REFERENCES analysis_jobs (id, conversation_step_id, report_id, owner_id) ON DELETE RESTRICT, \n\tCONSTRAINT uq_conversation_result_step UNIQUE (step_id), \n\tCONSTRAINT uq_conversation_result_job UNIQUE (job_id), \n\tCONSTRAINT ck_conversation_results_outcome_allowed CHECK (outcome IN ('results','unsupported','needs_data_review')), \n\tCONSTRAINT ck_conversation_results_document_bound CHECK (jsonb_typeof(document) = 'object' AND octet_length(document::text) <= 16777216), \n\tCONSTRAINT ck_conversation_results_hash_size CHECK (octet_length(content_hash) = 32)\n)"
    )
    op.execute(
        "ALTER TABLE conversation_turns ADD CONSTRAINT fk_turn_latest_step FOREIGN KEY(latest_step_id, id, report_id, owner_id) REFERENCES conversation_steps (id, turn_id, report_id, owner_id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED"
    )
    op.execute(
        "ALTER TABLE analysis_jobs ADD CONSTRAINT fk_analysis_job_conversation_step FOREIGN KEY(conversation_step_id, dataset_id, report_id, owner_id) REFERENCES conversation_steps (id, dataset_id, report_id, owner_id) ON DELETE RESTRICT"
    )
    op.execute(
        "CREATE TRIGGER immutable_conversation_messages BEFORE UPDATE OR DELETE ON conversation_messages FOR EACH ROW EXECUTE FUNCTION reject_immutable_row()"
    )
    op.execute(
        "CREATE TRIGGER immutable_conversation_questions BEFORE UPDATE OR DELETE ON conversation_questions FOR EACH ROW EXECUTE FUNCTION reject_immutable_row()"
    )
    op.execute(
        "CREATE TRIGGER immutable_conversation_answers BEFORE UPDATE OR DELETE ON conversation_answers FOR EACH ROW EXECUTE FUNCTION reject_immutable_row()"
    )
    op.execute(
        "CREATE TRIGGER immutable_conversation_results BEFORE UPDATE OR DELETE ON conversation_results FOR EACH ROW EXECUTE FUNCTION reject_immutable_row()"
    )
    op.execute(
        "CREATE FUNCTION protect_conversation_step() RETURNS trigger LANGUAGE plpgsql AS $$\nBEGIN\n IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'immutable conversation step'; END IF;\n IF (to_jsonb(NEW) - 'computation') IS DISTINCT FROM (to_jsonb(OLD) - 'computation')\n    OR (OLD.computation IS NOT NULL AND NEW.computation IS DISTINCT FROM OLD.computation)\n THEN RAISE EXCEPTION 'immutable conversation step'; END IF;\n RETURN NEW;\nEND; $$"
    )
    op.execute(
        "CREATE TRIGGER immutable_conversation_steps BEFORE UPDATE OR DELETE ON conversation_steps FOR EACH ROW EXECUTE FUNCTION protect_conversation_step()"
    )
    op.execute(
        "CREATE FUNCTION protect_conversation_turn() RETURNS trigger LANGUAGE plpgsql AS $$\nBEGIN\n IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'immutable conversation turn'; END IF;\n IF (to_jsonb(NEW) - ARRAY['revision','status','latest_step_id']) IS DISTINCT FROM\n    (to_jsonb(OLD) - ARRAY['revision','status','latest_step_id'])\n THEN RAISE EXCEPTION 'immutable conversation intent'; END IF;\n RETURN NEW;\nEND; $$"
    )
    op.execute(
        "CREATE TRIGGER immutable_conversation_turns BEFORE UPDATE OR DELETE ON conversation_turns FOR EACH ROW EXECUTE FUNCTION protect_conversation_turn()"
    )


def downgrade() -> None:
    connection = op.get_bind()
    connection.execute(
        sa.text("LOCK TABLE analysis_jobs, report_conversations IN ACCESS EXCLUSIVE MODE")
    )
    used = connection.execute(
        sa.text(
            "SELECT EXISTS (SELECT 1 FROM report_conversations) OR EXISTS (SELECT 1 FROM analysis_jobs WHERE execution_kind = 'conversation')"
        )
    ).scalar()
    if used:
        raise RuntimeError("conversation downgrade refused: preserve conversation history")
    op.execute("ALTER TABLE analysis_jobs DROP CONSTRAINT fk_analysis_job_conversation_step")
    op.execute("ALTER TABLE conversation_turns DROP CONSTRAINT fk_turn_latest_step")
    op.execute("DROP TABLE conversation_results")
    op.execute("DROP TABLE conversation_answers")
    op.execute("DROP TABLE conversation_questions")
    op.execute("DROP TABLE conversation_messages")
    op.execute("DROP TABLE conversation_steps")
    op.execute("DROP TABLE conversation_turns")
    op.execute("DROP TABLE report_conversations")
    op.execute("DROP FUNCTION protect_conversation_step()")
    op.execute("DROP FUNCTION protect_conversation_turn()")
    op.execute("ALTER TABLE analysis_jobs DROP CONSTRAINT ck_analysis_jobs_execution_binding")
    op.execute("ALTER TABLE analysis_jobs DROP CONSTRAINT uq_analysis_jobs_conversation_step")
    op.execute("ALTER TABLE analysis_jobs DROP CONSTRAINT uq_job_conversation_scope")
    op.execute(
        "ALTER TABLE analysis_jobs DROP COLUMN conversation_step_id, DROP COLUMN execution_kind"
    )
