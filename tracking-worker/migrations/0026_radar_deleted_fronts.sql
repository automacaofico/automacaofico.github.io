-- Registro (tombstone) de frentes excluidas por administrador FICO: quem, quando e o conteudo completo.
CREATE TABLE IF NOT EXISTS radar_deleted_fronts (
  id TEXT PRIMARY KEY,
  permanent_code TEXT,
  activity_name TEXT,
  company_id TEXT,
  deleted_by_user TEXT NOT NULL,
  deleted_at TEXT NOT NULL,
  snapshot_json TEXT NOT NULL
);
