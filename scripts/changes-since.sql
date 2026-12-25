-- Lists what was changed after a certain entry of the history. Changes nothing.
-- "Restore a backup" in docs/operations.md explains how to use it.
SELECT h.seq, h.at, h.action, a.email AS changed_by, s.email AS account, m.name AS model, v.label AS version,
  CASE
    WHEN h.action IN ('create_user', 'update_user', 'change_settings', 'add_finding') THEN h.snapshot
    -- What each answer is about, the answer, and the reason. Decisions only have the first and perhaps the last.
    WHEN h.action IN ('answer_findings', 'confirm_answers', 'refuse_answers') THEN jsonb_path_query_array(h.snapshot,
      '$.events[*].keyvalue() ? (@.key == "about" || @.key == "answer" || @.key == "reason").value ? (@ != null)')
  END AS details
FROM history_entries h
LEFT JOIN users a ON a.id = h.actor_id
LEFT JOIN users s ON s.id = h.subject_user_id
LEFT JOIN models m ON m.id = h.model_id
LEFT JOIN model_versions v ON v.id = h.version_id
WHERE h.seq > :since
ORDER BY h.seq;
