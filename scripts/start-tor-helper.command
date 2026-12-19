#!/bin/bash
# CHEESECrypt Tor helper - macOS launcher. Open and connect Tor yourself.
finish() {
  printf '\nPress Return to close this window.\n'
  read -r _
  exit "$1"
}
if ! cd -- "$(dirname -- "$0")"; then
  printf "Unable to open the launcher's folder. Move both files to a local folder.\n"
  finish 1
fi
# Finder's Terminal session may not include Homebrew in PATH.
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null 2>&1; then
  printf 'Node.js was not found. Install Node.js 18 or newer from https://nodejs.org\nThen close this window and double-click this launcher again.\n'
  finish 1
fi
if ! node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 18 ? 0 : 1)" >/dev/null 2>&1; then
  printf 'Node.js 18 or newer is required. Update Node.js from https://nodejs.org\n'
  finish 1
fi
if [ ! -f 'cheesecrypt-tor-proxy-v1.9.mjs' ]; then
  printf 'The helper file cheesecrypt-tor-proxy-v1.9.mjs was not found.\nDownload the helper and save it in the same folder as this launcher.\n'
  finish 1
fi
printf '\nOpen Tor Browser yourself, press Connect, and leave it open.\nThis launcher does not start, install or stop Tor.\nA running helper alone does not prove Tor is connected.\n\nPress Return once Tor is connected to start the helper.\n'
read -r _
printf '\nLeave this window open. Press Ctrl+C to stop the helper.\nUse the address printed by the helper in CHEESECrypt.\n\n'
node 'cheesecrypt-tor-proxy-v1.9.mjs'
status=$?
if [ "$status" -ne 0 ]; then
  printf '\nThe helper stopped with an error. Read the message above.\nIf its port is already in use, check whether another helper is running.\nThis launcher does not retry or close other programs.\n'
else
  printf '\nThe helper has stopped.\n'
fi
finish "$status"