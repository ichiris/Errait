#!/usr/bin/env sh
set -eu

source_file="${1:-}"
install_directory="${ERRAIT_INSTALL_DIR:-$HOME/.local/bin}"
executable="$install_directory/errait"
download_url="https://github.com/ichiris/errait/releases/latest/download/errait-linux-x64"
temporary_file=""

cleanup() {
  if [ -n "$temporary_file" ] && [ -f "$temporary_file" ]; then
    rm -f "$temporary_file"
  fi
}
trap cleanup EXIT INT TERM

mkdir -p "$install_directory"
if [ -n "$source_file" ]; then
  install -m 755 "$source_file" "$executable"
else
  temporary_file="$(mktemp)"
  printf '%s\n' "Downloading Errait..."
  curl -fL "$download_url" -o "$temporary_file"
  install -m 755 "$temporary_file" "$executable"
fi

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

printf '%s\n' "Errait installed at $executable"
printf '%s\n' "Reopen the terminal (or source ~/.profile) and run: errait"
