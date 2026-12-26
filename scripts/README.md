# Database Setup & Seed Scripts

## 1. Create the database (once)

```powershell
psql -U postgres -c "CREATE DATABASE twiggy_genie;"
```

## 2. Create tables and indexes

```powershell
psql -U postgres -d twiggy_genie -f scripts/sql/001_create_catalog_tables.sql
psql -U postgres -d twiggy_genie -f scripts/sql/002_create_catalog_indexes.sql
```

## 3. Seed the dataset

First install the Python driver:

```powershell
pip install -r scripts/requirements.txt
```

Optionally validate the dataset without touching Postgres:

```powershell
python scripts/seed_dataset.py --dry-run
```

Then import into PostgreSQL (safe to re-run — uses `ON CONFLICT DO UPDATE`):

```powershell
$env:DATABASE_URL = "postgresql://postgres:YOUR_PASSWORD@localhost:5432/twiggy_genie"
python scripts/seed_dataset.py
```
