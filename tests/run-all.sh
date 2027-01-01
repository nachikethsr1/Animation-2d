#!/bin/sh
set -e
cd "$(dirname "$0")"
node test-registration.js
node test-pre-test.js
node test-feedback.js
node test-certificate.js
node test-admin-dashboard.js
node test-question-papers.js
python3 verify_xlsx.py
python3 verify_admin_xlsx.py
python3 dbtest.py
echo "all checks passed"
