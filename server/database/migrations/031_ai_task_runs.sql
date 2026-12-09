-- Auditable AI task draft runs. The first runtime supports draft-only output; external tool calls remain disabled.
CREATE TABLE IF NOT EXISTS ai_task_runs (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE RESTRICT,
  ai_employee_id TEXT NOT NULL REFERENCES ai_employees(id) ON DELETE RESTRICT,
  policy_id TEXT NOT NULL REFERENCES ai_agent_policies(id) ON DELETE RESTRICT,
  requested_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  provider TEXT NOT NULL CHECK(provider='openai'),
  model TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('running','awaiting_human_review','failed')),
  request_json TEXT NOT NULL CHECK(json_valid(request_json)),
  output_text TEXT NOT NULL DEFAULT '',
  error_text TEXT NOT NULL DEFAULT '',
  started_at TEXT NOT NULL,
  finished_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ai_task_runs_task ON ai_task_runs(task_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_task_runs_employee ON ai_task_runs(ai_employee_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_task_runs_status ON ai_task_runs(status,started_at);

CREATE TRIGGER IF NOT EXISTS prevent_terminal_ai_task_run_update
BEFORE UPDATE ON ai_task_runs
WHEN OLD.status IN ('awaiting_human_review','failed')
BEGIN SELECT RAISE(ABORT,'Completed AI task run records are immutable.'); END;
CREATE TRIGGER IF NOT EXISTS prevent_ai_task_run_delete
BEFORE DELETE ON ai_task_runs
BEGIN SELECT RAISE(ABORT,'AI task run records cannot be deleted.'); END;
