#!/bin/sh
set -e
cd "$(dirname "$0")"
node test-registration.js
node test-pre-test.js
node test-feedback.js
node test-certificate.js
python3 verify_xlsx.py
python3 dbtest.py
echo "all checks passed"
