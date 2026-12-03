#!/usr/bin/env bash
# One-click start for macOS and Linux. (Start-Mac.command runs this file.)
cd "$(dirname "$0")" || exit 1

# Finder / desktop launchers may not load your shell setup, so look in the usual places.
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.volta/bin:$PATH"
if ! command -v node >/dev/null 2>&1 && [ -s "$HOME/.nvm/nvm.sh" ]; then
  . "$HOME/.nvm/nvm.sh" >/dev/null 2>&1
fi
if ! command -v node >/dev/null 2>&1 && command -v fnm >/dev/null 2>&1; then
  eval "$(fnm env)"
fi

if ! command -v node >/dev/null 2>&1; then
  echo ""
  echo "  Node.js is not installed. Install the LTS version from https://nodejs.org and run this again."
  echo ""
  (command -v open >/dev/null && open "https://nodejs.org/en/download") ||
    (command -v xdg-open >/dev/null && xdg-open "https://nodejs.org/en/download") >/dev/null 2>&1
  read -r -p "Press Enter to close..." _
  exit 1
fi

if [ ! -f "node_modules/@microsoft/copilot-sdk/package.json" ]; then
  echo ""
  echo "  Installing dependencies (first run only, takes a minute or two)..."
  echo ""
  if ! npm install --no-fund --no-audit; then
    echo ""
    echo "  npm install failed. Check your internet connection or company proxy, then try again."
    read -r -p "Press Enter to close..." _
    exit 1
  fi
fi

node scripts/launch.mjs
