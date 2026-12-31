# Model answer replay

These tests exercise model callers with hand-written success and failure fixtures. The units job
runs them without credentials, network calls, or a Claude Code process. Provider reply text and
Claude Code result envelopes are replayed at their respective boundaries.

Each fixture is tied to a digest of the request it answers. The provider tests also check
that every reply in each sequence was consumed, including before a caller catches an error. When a
request changes, review the affected case and pair the updated request with an appropriate reply.
Use synthetic inputs and keep personal information, credentials, and session metadata out of the
fixtures.
