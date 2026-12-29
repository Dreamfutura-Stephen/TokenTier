#!/usr/bin/env bash
set -euo pipefail
umask 077

fail() { printf '::error::%s\n' "$1" >&2; exit 1; }
[[ ${CI:-} == true && ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == macOS &&
   ${RUNNER_ENVIRONMENT:-} == github-hosted && ${GITHUB_REPOSITORY:-} == Dreamfutura-Stephen/TokenTier &&
   ${GITHUB_REF:-} == refs/heads/codex/verify-macos-162-164 &&
   ${GITHUB_EVENT_NAME:-} == push && -n ${RUNNER_TEMP:-} ]] || fail 'Only runs in the dedicated hosted macOS job.'
app="$HOME/Applications/TokenTier.app"
[[ ! -e "$app" && ! -L "$app" && ! -e /Applications/TokenTier.app &&
   ! -e /tmp/tokentier-desktop.sock && ! -e /tmp/tokennet-island.sock ]] || fail 'Runner is not clean.'
if pgrep -x tokentier >/dev/null || pgrep -x TokenNetIsland >/dev/null; then fail 'Existing client detected.'; fi
work=$(mktemp -d "$RUNNER_TEMP/token-ui.XXXXXXXX")
swiftc "$(dirname "$0")/probe.swift" -o "$work/probe"
cd "$work"

fetch() {
  curl --proto '=https' --proto-redir '=https' --fail --silent --show-error --location --retry 2 \
    --connect-timeout 15 --max-time 120 -o "$2" "$1"
}
repo=https://github.com/Dreamfutura-Stephen/TokenTier
fetch "$repo/releases/download/v1.6.2/TokenTier-1.6.2-macOS-Universal.dmg" original.dmg
printf '%s  original.dmg\n' d4002959b37d3196ceb624462f3eedf276dd20b4186bc80a68f5d531c3100402 | shasum -a 256 -c -

requirement='anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = RCSCZR4NRW'
verify() {
  codesign --verify --deep --strict "-R=$requirement and identifier \"$2\"" "$1"
}
check_app() {
  [[ $(plutil -extract CFBundleShortVersionString raw -o - "$app/Contents/Info.plist") == "$1" ]] || fail "Expected version $1."
  verify "$app" com.tokentier.desktop
  verify "$app/Contents/Resources/target/island/TokenNetIsland" TokenNetIsland
  spctl --assess --type execute "$app"
  printf 'Verified v%s app, helper, Developer ID and Gatekeeper assessment.\n' "$1"
}
verify original.dmg TokenTier
spctl --assess --type open --context context:primary-signature original.dmg
mkdir -p "$HOME/Applications" "$work/mnt"
hdiutil attach -quiet -readonly -nobrowse -noautoopen -mountpoint "$work/mnt" original.dmg
trap 'hdiutil detach -quiet "$work/mnt" || true' EXIT
ditto "$work/mnt/TokenTier.app" "$app"
hdiutil detach -quiet "$work/mnt"
trap - EXIT
check_app 1.6.2

# The old binary independently repeats this exact public endpoint check on startup and on click.
fetch https://api.github.com/repos/Dreamfutura-Stephen/TokenTier/releases/latest latest.json
jq -e --arg url "$repo/releases/download/v1.6.4/TokenTier-1.6.4-macOS-Universal.dmg" '
  .tag_name == "v1.6.4" and .draft == false and .prerelease == false and
  any(.assets[]; .browser_download_url == $url and .state == "uploaded" and
      .size > 0 and .size <= 268435456 and (.digest | test("^sha256:[0-9A-Fa-f]{64}$")))
' latest.json >/dev/null || fail 'Latest public GitHub release is not installable v1.6.4.'
echo 'Public releases/latest offers v1.6.4. Starting unmodified v1.6.2 without credentials.'
env -i HOME="$HOME" USER="$USER" LOGNAME="$USER" TMPDIR="$TMPDIR" PATH=/usr/bin:/bin:/usr/sbin:/sbin \
  LANG=en_US.UTF-8 "$app/Contents/MacOS/tokentier" </dev/null >/dev/null 2>&1 &
old=$!
"$work/probe" "$old" "$work/new.pid"
wait "$old" || fail 'Old client did not exit cleanly.'
read -r current < "$work/new.pid"
[[ $current =~ ^[0-9]+$ && $current != "$old" ]] || fail 'No new PID.'
check_app 1.6.4
kill -0 "$current" || fail 'The relaunch exited prematurely.'
helper=$(pgrep -P "$current" -x TokenNetIsland) || fail 'No new helper.'
lsof -n -a -p "$current" -U | grep -F '/tmp/tokentier-desktop.sock' >/dev/null || fail 'No new desktop socket.'
lsof -n -a -p "$helper" -U | grep -F '/tmp/tokennet-island.sock' >/dev/null || fail 'No new helper socket.'
printf 'PASS: v1.6.2 PID %s -> v1.6.4 PID %s. Both IPC endpoints are owned by the new processes.\n' "$old" "$current"
