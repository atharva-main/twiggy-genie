# Database Setup & Seed Scripts

## 1. Create the database (once)

```powershell
psql -U postgres -c "CREATE DATABASE twiggy_genie;"
```

## 2. Create tables and indexes

```powershell
$files = @(
  "scripts/sql/001_create_catalog_tables.sql",
  "scripts/sql/002_create_catalog_indexes.sql",
  "scripts/sql/003_create_users_and_auth.sql",
  "scripts/sql/004_create_carts_and_orders.sql",
  "scripts/sql/005_create_app_indexes.sql",
  "scripts/sql/006_create_chat_tables.sql",
  "scripts/sql/007_add_image_keys.sql"
)
foreach ($f in $files) { psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f $f }
```

## 3. Seed dataset and image keys

First install the Python driver:

```powershell
pip install -r scripts/requirements.txt
```

Optionally validate the dataset without touching Postgres:

```powershell
python scripts/seed_dataset.py --dry-run
```

Then import the catalog and populate `image_key` from the committed `frontend/public/images/dishes/` assets (both scripts are safe to re-run):

```powershell
$env:DATABASE_URL = "postgresql://postgres:YOUR_PASSWORD@localhost:5432/twiggy_genie"
python scripts/seed_dataset.py
python scripts/seed_image_keys.py
```

Pass `--reseed` to overwrite existing `image_key` values, `--dry-run` to preview assignments, or `--env-keys DATABASE_URL ...` to target specific variables from `.env`.
