# Tests

Python test suites for the Twiggy backend.

## Structure

- `api/` — Functional, contract, and guardrail tests (e.g. `pytest` + `httpx`)
- `load/` — Load and performance tests (e.g. `locust` or async scripts)
- `evals/` — End-to-end MCP / Genie evaluation scripts (later phase)

## Setup

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```
