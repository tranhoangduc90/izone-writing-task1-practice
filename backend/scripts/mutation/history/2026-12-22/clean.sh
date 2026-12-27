set -e
export PATH="$PWD/bin:$PATH"
npm install --prefix scripts/mutation --package-lock-only --ignore-scripts --no-audit --no-fund
npm ci --prefix scripts/mutation --ignore-scripts --no-audit --no-fund
time npm run test:mutation:butterflies
