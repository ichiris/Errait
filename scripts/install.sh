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
is_update=false
if [ -f "$executable" ]; then
  is_update=true
  printf '%s\n' "Updating Errait..."
else
  printf '%s\n' "Installing Errait..."
fi
temporary_file="$(mktemp "$install_directory/.errait.XXXXXX")"
if [ -n "$source_file" ]; then
  cp "$source_file" "$temporary_file"
else
  curl -fL "$download_url" -o "$temporary_file"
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
