# Offline checks

These scripts load the real `Ksgdhvsjh.html` in jsdom with a small in-memory
Supabase stand-in, and run the migrations against a throw-away PostgreSQL
cluster. Nothing here is deployed and nothing touches the live project.

```sh
cd tests
npm install               # jsdom
node test-registration.js  # registration gate, both pages, review, admin, .xlsx
node test-pre-test.js      # eligibility, interrupted attempts, completion, admin reset
node test-certificate.js   # certificate request -> approval/rejection -> download
pip install openpyxl "psycopg[binary]" pgserver pglast
python3 verify_xlsx.py     # opens out.xlsx (written by test-registration.js)
python3 dbtest.py          # every migration on real PostgreSQL + RLS as real roles
```

`run-all.sh` runs all of them in order.
