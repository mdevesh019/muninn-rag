-- Custom migration: drizzle-kit can't express extensions. Must run before the tables (vector column, HNSW index).
CREATE EXTENSION IF NOT EXISTS vector;
