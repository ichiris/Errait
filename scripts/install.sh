#!/usr/bin/env sh
set -eu

assume_yes="${ERRAIT_INSTALL_YES:-0}"
if [ "${1:-}" = '--yes' ]; then
  assume_yes=1
  shift
fi
source_file="${1:-}"
install_directory="${ERRAIT_INSTALL_DIR:-$HOME/.local/bin}"
executable="$install_directory/errait"
release_url="https://github.com/ichiris/errait/releases"
temporary_file=""

show_banner() {
  # Catppuccin Mocha lavender, with a neutral fallback for older terminals.
  case "${TERM:-}:${COLORTERM:-}:${WT_SESSION:-}" in
    dumb:*) banner_color='' ;;
    *:truecolor:*|*:24bit:*|*:*:?*) banner_color='\033[38;2;180;190;254m' ;;
    *) banner_color='\033[37m' ;;
  esac
  printf '\n'
  for row in \
    '██████                  ██   ██' \
    '██     ████ ████ ████      ██████' \
    '████   ██   ██   ██  ██ ██   ██' \
    '██████ ██   ██   ██████ ██   ████'
  do
    if [ -n "$banner_color" ]; then
      printf '%b%s\033[0m\n' "$banner_color" "$row"
    else
      printf '%s\n' "$row"
    fi
    sleep 0.055
  done
  printf '\n'
}

confirm_install() {
  printf '%s Errait? [y/N] ' "$action"
  read -r answer || return 1
  case "$answer" in
    [yY]|[yY][eE][sS]) return 0 ;;
    *) return 1 ;;
  esac
}

cleanup() {
  if [ -n "$temporary_file" ] && [ -f "$temporary_file" ]; then
    rm -f "$temporary_file"
  fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

if [ -f "$executable" ]; then
  is_update=true
  action=Update
  activity=Updating
else
  is_update=false
  action=Install
  activity=Installing
fi

# With curl | sh, stdin contains the script. Read the answer from the terminal.
confirm=false
if [ "$assume_yes" != 1 ] && [ -t 1 ] && { : < /dev/tty; } 2>/dev/null; then
  confirm=true
  show_banner
fi

if [ -n "$source_file" ]; then
  printf '%s\n' "$activity Errait from a local file"
else
  effective_url="$(curl -fsSLI --connect-timeout 15 --max-time 30 -o /dev/null -w '%{url_effective}' "$release_url/latest")"
  # Accept either capitalization of the canonical GitHub repository name.
  case "$effective_url" in
    https://github.com/ichiris/[Ee]rrait/releases/tag/*) tag="${effective_url##*/}" ;;
    *) tag='' ;;
  esac
  case "$tag" in
    *[!a-zA-Z0-9._-]*|'') printf '%s\n' 'Could not determine the latest Errait release.' >&2; exit 1 ;;
    v[0-9]*|[0-9]*) ;;
    *) printf '%s\n' 'Could not determine the latest Errait release.' >&2; exit 1 ;;
  esac
  printf '%s\n' "$activity Errait version ${tag#v}"
fi

if [ "$confirm" = true ] && ! confirm_install < /dev/tty; then
  printf '%s\n' 'Installation cancelled.'
  exit 0
fi

mkdir -p "$install_directory"
temporary_file="$(mktemp "$install_directory/.errait.XXXXXX")"
if [ -n "$source_file" ]; then
  cp "$source_file" "$temporary_file"
else
  meter='--silent'
  if [ -t 2 ]; then meter='--progress-bar'; fi
  curl -fSL "$meter" --connect-timeout 15 --max-time 600 "$release_url/download/$tag/errait-linux-x64" -o "$temporary_file"
  if [ ! -s "$temporary_file" ]; then
    printf '%s\n' 'Errait download was empty.' >&2
    exit 1
  fi
fi
chmod 755 "$temporary_file"
mv -f "$temporary_file" "$executable"
temporary_file=""

case ":$PATH:" in
  *":$install_directory:"*) ;;
  *)
    profile="$HOME/.profile"
    path_line='export PATH="$HOME/.local/bin:$PATH"'
    if [ "$install_directory" = "$HOME/.local/bin" ]; then
      if [ ! -f "$profile" ] || ! grep -Fq "$path_line" "$profile"; then
        printf '\n%s\n' "$path_line" >> "$profile"
      fi
    else
      printf '%s\n' "Add $install_directory to PATH to run Errait from any directory."
    fi
    ;;
esac

if [ "$is_update" = true ]; then
  printf '%s\n' "Errait updated at $executable"
else
  printf '%s\n' "Errait installed at $executable"
fi
printf '%s\n' "Reopen the terminal (or source ~/.profile) and run: errait"
