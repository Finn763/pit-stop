: << 'CMDBLOCK'
@echo off
setlocal EnableExtensions DisableDelayedExpansion
if not "%~1"=="block-destructive" goto blocked
if not "%~2"=="" goto blocked
set "NODE_OPTIONS="
set "NODE_PATH="
set "ERRORLEVEL="
rem Legacy cmd hosts. Keep relative lookup away from the caller and reject
rem project paths and reparse points before invoking an absolute executable.
for %%D in (".") do set "CALLER=%%~fsD"
set "PROJECT=%CALLER%"
if defined CLAUDE_PROJECT_DIR for %%D in ("%CLAUDE_PROJECT_DIR%") do set "PROJECT=%%~fsD"
cd /d "%SystemRoot%\System32" 2>nul || goto blocked
for %%N in (node.exe) do set "NODE_BIN=%%~$PATH:N"
if not defined NODE_BIN goto blocked
if not "%NODE_BIN:~1,2%"==":\" goto blocked
for %%D in ("%NODE_BIN%") do set "CHECK=%%~fsD"
:inspect
if /i "%CHECK%"=="%CALLER%" goto blocked
if /i "%CHECK%"=="%PROJECT%" goto blocked
for %%D in ("%CHECK%") do set "ATTR=%%~aD"
if not defined ATTR goto blocked
if /i not "%ATTR:l=%"=="%ATTR%" goto blocked
for %%D in ("%CHECK%\..") do set "PARENT=%%~fsD"
if /i "%PARENT%"=="%CHECK%" goto launch
set "CHECK=%PARENT%"
goto inspect
:launch
"%NODE_BIN%" "%~dp0block-destructive.mjs" 2>nul
if "%ERRORLEVEL%"=="0" exit /b 0
:blocked
echo BLOCKED by pit-stop. Destructive command or guard unavailable. >&2
exit /b 2
CMDBLOCK

# POSIX and Git Bash. Keep the single legacy hook label, never execute an argument.
case "$0" in
  */*|*\\*) dir=${0%[/\\]*} ;;
  *) dir=. ;;
esac
unset NODE_OPTIONS NODE_PATH CDPATH
# Only the trusted checkout uses the repository settings. Other projects
# should register the installer's pinned direct command in a trusted host.
run_guard() {
  [ "$#" = 1 ] && [ "$1" = block-destructive ] || return 1
  hooks=$(cd -P -- "$dir" && pwd -P) || return 1
  project=$(cd -P -- "${CLAUDE_PROJECT_DIR:-.}" && pwd -P) || return 1
  set -f
  IFS=:
  for bin in $PATH; do
    case "$bin" in /*) ;; *) continue ;; esac
    node_bin=$bin/node
    if [ -f "$bin/node.exe" ]; then node_bin=$bin/node.exe; fi
    [ -f "$node_bin" ] && [ -x "$node_bin" ] || continue
    if [ -x /usr/bin/realpath ]; then
      node_bin=$(/usr/bin/realpath "$node_bin") || continue
    else
      [ ! -L "$node_bin" ] || continue
      node_bin=$(cd -P -- "$bin" && pwd -P)/${node_bin##*/} || continue
    fi
    parent=${node_bin%/*}
    while [ -n "$parent" ]; do
      if [ "$parent" -ef . ] || [ "$parent" -ef "$project" ]; then return 1; fi
      parent=${parent%/*}
    done
    "$node_bin" "$hooks/block-destructive.mjs"
    return $?
  done
  return 1
}
run_guard "$@" 2>/dev/null && exit 0
echo 'BLOCKED by pit-stop. Destructive command or guard unavailable.' >&2
exit 2
