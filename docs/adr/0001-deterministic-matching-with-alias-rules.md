---
status: accepted
---

# Deterministic offer matching with persisted Alias Rules

We match raw circular offers to canonical **Products** and **Categories** using a deterministic text/unit-price parser, fuzzy matching, and user-confirmed **Alias Rules** persisted in SQLite, rather than calling an LLM during ingestion. This avoids API keys, recurring inference costs, and external service dependencies during local validation while keeping a clean seam to add cached LLM enrichment later if manual cleanup becomes burdensome.
