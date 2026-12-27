set -e
export PATH="$PWD/bin:$PATH"
npm ci --ignore-scripts --no-audit --no-fund
node --test test/reading67-butterflies.test.js test/reading67-validation.test.js
time npm run test:mutation:butterflies
