-- A27: indices para as consultas por frente (trechos e equipamentos)
CREATE INDEX IF NOT EXISTS idx_radar_front_segments_front ON radar_front_segments(front_id,sequence_order);
CREATE INDEX IF NOT EXISTS idx_radar_front_equipment_front ON radar_front_equipment(front_id);
